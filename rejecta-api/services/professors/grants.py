"""Research projects and grants for a professor profile, from public funder records.

Three kinds, kept apart because they say different things:

* ``investigator``: OpenAlex awards (gathered from funder databases such as NIH, NSF, UKRI, JSPS/KAKEN, NSERC, SNSF,
  ANR, ARC) that name the professor as lead or co-investigator, linked to their OpenAlex author id. The role is stated.
* ``acknowledged``: awards acknowledged in the professor's own papers. This is how DFG (GEPRIS), EU (CORDIS) and
  Indian (SERB, DST) grants appear: those records name institutions, not people, so the professor's role is NOT
  known and is never claimed.
* ``self_reported``: fundings the researcher listed on their ORCID record.

A grant found in more than one way is shown once, with the strongest kind. Amounts are shown only when the funder
published one, in the funder's currency; nothing is converted or estimated.

GEPRIS itself is not read: its robots.txt allows search engines only. Its projects come through OpenAlex.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections import Counter
from datetime import date
from typing import Any, Literal

import httpx
from pydantic import BaseModel

from services.authors import OPENALEX_BASE_URL, _get_json, _int, _openalex_params, _short_id

logger = logging.getLogger("rejecta.professors.grants")

MAX_INVESTIGATOR_AWARDS = 50
MAX_ACKNOWLEDGED_AWARDS = 40
AWARDS_PER_REQUEST = 40  # ids in one ``id:a|b|c`` filter
WORKS_WITH_AWARDS = 200
MAX_DESCRIPTION = 700
MAX_COLLEAGUES = 8

AWARD_FIELDS = (
    "id,display_name,description,funder_award_id,funder,funder_scheme,funding_type,amount,currency,start_date,"
    "end_date,start_year,end_year,landing_page_url,provenance,lead_investigator,co_lead_investigator,investigators,"
    "funded_outputs_count,primary_topic"
)

GrantKind = Literal["investigator", "acknowledged", "self_reported"]
GrantRole = Literal["lead", "co_lead", "investigator", "not_stated"]
GrantStatus = Literal["active", "completed", "upcoming", "unknown"]


class Grant(BaseModel):
    id: str  # OpenAlex award id (G…), or "orcid:<put-code>"
    title: str | None = None
    summary: str | None = None
    funder: str | None = None
    scheme: str | None = None  # the funder's programme, e.g. "Sonderforschungsbereiche"
    funding_type: str | None = None  # research, fellowship, ...
    award_number: str | None = None
    kind: GrantKind
    role: GrantRole
    status: GrantStatus
    start_year: int | None = None
    end_year: int | None = None
    start_date: str | None = None  # ISO date when the funder gives one
    amount: float | None = None  # total award, as published by the funder; only on grants that name the researcher
    currency: str | None = None
    project_url: str | None = None
    lead_institution: str | None = None
    colleagues: list[str] = []  # other named investigators (investigator grants only)
    own_papers: int = 0  # the professor's papers that acknowledge this grant
    funded_outputs: int | None = None  # all outputs linked to the grant
    topic: str | None = None


class FunderCount(BaseModel):
    funder: str
    grants: int


class Grants(BaseModel):
    items: list[Grant] = []
    active: int = 0
    completed: int = 0
    as_lead: int = 0
    funders: list[FunderCount] = []
    note: str = (
        "Grants that name the researcher show their role. Grants acknowledged in their papers (for example DFG, "
        "EU and many national funders) do not say who held them, so no role is shown for those."
    )


# --- helpers ---------------------------------------------------------------------------------------------------------


def _text(value: Any, limit: int = 300) -> str | None:
    if not isinstance(value, str):
        return None
    text = re.sub(r"\s+", " ", value).strip()
    return text[:limit] or None


def _https(value: Any) -> str | None:
    text = _text(value, 500)
    return text if text and text.startswith(("https://", "http://")) else None


def _dicts(value: Any) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _iso(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


def status_of(start: date | None, end: date | None, start_year: int | None, end_year: int | None, today: date) -> GrantStatus:
    start = start or (date(start_year, 1, 1) if start_year else None)
    end = end or (date(end_year, 12, 31) if end_year else None)
    if start and start > today:
        return "upcoming"
    if end:
        return "completed" if end < today else "active"
    return "unknown"


def _author_id(person: Any) -> str | None:
    author = person.get("author") if isinstance(person, dict) else None
    return _short_id(author.get("id")) if isinstance(author, dict) else None


def _person_name(person: dict[str, Any]) -> str | None:
    author = person.get("author") if isinstance(person.get("author"), dict) else {}
    named = " ".join(p for p in (_text(person.get("given_name"), 80), _text(person.get("family_name"), 80)) if p)
    return named or _text(author.get("display_name"), 160)


def _people(value: Any) -> list[dict[str, Any]]:
    """``co_lead_investigator`` is an object or a list, depending on the funder."""
    return _dicts(value) if isinstance(value, list) else ([value] if isinstance(value, dict) else [])


def _role(award: dict[str, Any], author_id: str) -> GrantRole | None:
    if _author_id(award.get("lead_investigator")) == author_id:
        return "lead"
    if any(_author_id(p) == author_id for p in _people(award.get("co_lead_investigator"))):
        return "co_lead"
    if any(_author_id(p) == author_id for p in _dicts(award.get("investigators"))):
        return "investigator"
    return None


def _lead_institution(award: dict[str, Any]) -> str | None:
    lead = award.get("lead_investigator") if isinstance(award.get("lead_investigator"), dict) else {}
    for inst in _dicts(lead.get("institutions")):
        if inst.get("display_name"):
            return _text(inst["display_name"])
    affiliation = lead.get("affiliation") if isinstance(lead.get("affiliation"), dict) else {}
    return _text(affiliation.get("name"))


def parse_award(
    award: dict[str, Any], *, author_id: str, kind: GrantKind, own_papers: int, today: date
) -> Grant | None:
    award_id = _short_id(award.get("id"))
    if not award_id:
        return None
    funder = award.get("funder") if isinstance(award.get("funder"), dict) else {}
    role: GrantRole = (_role(award, author_id) or "investigator") if kind == "investigator" else "not_stated"
    colleagues: list[str] = []
    if kind == "investigator":
        people = [award.get("lead_investigator"), *_people(award.get("co_lead_investigator")), *_dicts(award.get("investigators"))]
        for person in people:
            if not isinstance(person, dict) or _author_id(person) == author_id:
                continue
            name = _person_name(person)
            if name and name not in colleagues:
                colleagues.append(name)
    # The amount is the whole award, often shared by a consortium. It is shown only where the researcher is named on
    # the grant; for an acknowledged grant it would wrongly read as their own funding.
    amount = award.get("amount") if kind == "investigator" else None
    currency = _text(award.get("currency"), 8)
    topic = award.get("primary_topic") if isinstance(award.get("primary_topic"), dict) else {}
    start_year = award.get("start_year") if isinstance(award.get("start_year"), int) else None
    end_year = award.get("end_year") if isinstance(award.get("end_year"), int) else None
    title = _text(award.get("display_name"), 400)
    number = _text(award.get("funder_award_id"), 80)
    if not title and not number:
        return None  # nothing to show
    return Grant(
        id=award_id,
        title=title,
        summary=_text(award.get("description"), MAX_DESCRIPTION),
        funder=_text(funder.get("display_name")),
        scheme=_text(award.get("funder_scheme")),
        funding_type=_text(award.get("funding_type"), 40),
        award_number=number,
        kind=kind,
        role=role,
        status=status_of(_iso(award.get("start_date")), _iso(award.get("end_date")), start_year, end_year, today),
        start_year=start_year,
        end_year=end_year,
        start_date=str(start) if (start := _iso(award.get("start_date"))) else None,
        amount=float(amount) if isinstance(amount, (int, float)) and not isinstance(amount, bool) and amount > 0 and currency else None,
        currency=currency if isinstance(amount, (int, float)) and amount and currency else None,
        project_url=_https(award.get("landing_page_url")),
        lead_institution=_lead_institution(award),
        colleagues=colleagues[:MAX_COLLEAGUES],
        own_papers=own_papers,
        funded_outputs=_int(award.get("funded_outputs_count")) or None,
        topic=_text(topic.get("display_name")),
    )


def _norm_number(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", (value or "").lower())


def _norm_title(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (value or "").lower()).strip()


def orcid_grants(fundings: list[dict[str, Any]], today: date) -> list[Grant]:
    """Grants from ORCID ``activities-summary.fundings`` (self-reported)."""
    out: list[Grant] = []
    for group in fundings:
        for item in _dicts(group.get("funding-summary"))[:1]:
            title_node = item.get("title") if isinstance(item.get("title"), dict) else {}
            title = _text((title_node.get("title") or {}).get("value") if isinstance(title_node.get("title"), dict) else None, 400)
            if not title:
                continue
            number = None
            for ext in _dicts((item.get("external-ids") or {}).get("external-id")):
                if ext.get("external-id-type") == "grant_number":
                    number = _text(ext.get("external-id-value"), 80)
                    break
            org = item.get("organization") if isinstance(item.get("organization"), dict) else {}

            def year(node: Any) -> int | None:
                raw = ((node or {}).get("year") or {}).get("value") if isinstance(node, dict) else None
                return int(raw) if isinstance(raw, str) and raw.isdigit() else None

            start_year, end_year = year(item.get("start-date")), year(item.get("end-date"))
            url_node = item.get("url") if isinstance(item.get("url"), dict) else {}
            out.append(Grant(
                id=f"orcid:{item.get('put-code') or len(out)}",
                title=title,
                funder=_text(org.get("name")),
                funding_type=_text(item.get("type"), 40),
                award_number=number,
                kind="self_reported",
                role="not_stated",
                status=status_of(None, None, start_year, end_year, today),
                start_year=start_year,
                end_year=end_year,
                project_url=_https(url_node.get("value")),
            ))
    return out


def merge(investigator: list[Grant], acknowledged: list[Grant], self_reported: list[Grant]) -> Grants:
    """One entry per grant, strongest kind first; then counts for the summary.

    Index records are matched by their award id only: two different grants can share a shortened number (SERB's
    "EMR/2016"). An ORCID entry is matched to an index record by award number or by title.
    """
    items: list[Grant] = []
    by_id: dict[str, Grant] = {}
    for grant in [*investigator, *acknowledged]:
        existing = by_id.get(grant.id)
        if existing is not None:
            existing.own_papers = max(existing.own_papers, grant.own_papers)
            continue
        by_id[grant.id] = grant
        items.append(grant)

    numbers = {_norm_number(g.award_number): g for g in items if len(_norm_number(g.award_number)) >= 5}
    titles = {_norm_title(g.title): g for g in items if len(_norm_title(g.title)) >= 20}
    for grant in self_reported:
        number, title = _norm_number(grant.award_number), _norm_title(grant.title)
        if (len(number) >= 5 and number in numbers) or (len(title) >= 20 and title in titles):
            continue  # the researcher listed a grant the index already has
        items.append(grant)

    order = {"investigator": 0, "self_reported": 1, "acknowledged": 2}
    status_order = {"active": 0, "upcoming": 1, "completed": 2, "unknown": 3}
    items.sort(key=lambda g: (order[g.kind], status_order[g.status], -(g.start_year or 0), -g.own_papers))
    funders = Counter(g.funder for g in items if g.funder)
    return Grants(
        items=items,
        active=sum(1 for g in items if g.status == "active"),
        completed=sum(1 for g in items if g.status == "completed"),
        as_lead=sum(1 for g in items if g.role == "lead"),
        funders=[FunderCount(funder=f, grants=n) for f, n in funders.most_common(8)],
    )


# --- fetching ----------------------------------------------------------------------------------------------------------


async def _awards_by_id(client: httpx.AsyncClient, ids: list[str]) -> list[dict[str, Any]]:
    batches = [ids[i : i + AWARDS_PER_REQUEST] for i in range(0, len(ids), AWARDS_PER_REQUEST)]
    answers = await asyncio.gather(*(
        _get_json(client, f"{OPENALEX_BASE_URL}/awards", params=_openalex_params({
            "filter": "id:" + "|".join(batch), "per-page": len(batch), "select": AWARD_FIELDS,
        }))
        for batch in batches
    ))
    return [item for _, data in answers for item in _dicts((data or {}).get("results"))]


async def fetch(client: httpx.AsyncClient, author_id: str, orcid_fundings: list[dict[str, Any]], today: date) -> Grants:
    """Investigator awards and acknowledged awards from OpenAlex, merged with the ORCID fundings."""
    (_, named), (_, works) = await asyncio.gather(
        _get_json(client, f"{OPENALEX_BASE_URL}/awards", params=_openalex_params({
            "filter": f"investigators.author.id:{author_id}", "per-page": MAX_INVESTIGATOR_AWARDS, "select": AWARD_FIELDS,
        })),
        _get_json(client, f"{OPENALEX_BASE_URL}/works", params=_openalex_params({
            "filter": f"author.id:{author_id},awards.id:!null", "per-page": WORKS_WITH_AWARDS,
            "sort": "publication_date:desc", "select": "id,awards",
        })),
    )
    acknowledged_count: Counter[str] = Counter()
    for work in _dicts((works or {}).get("results")):
        for award_id in {aid for aid in (_short_id(a.get("id")) for a in _dicts(work.get("awards"))) if aid}:
            acknowledged_count[award_id] += 1

    investigator = [
        g for g in (
            parse_award(a, author_id=author_id, kind="investigator", own_papers=acknowledged_count.get(_short_id(a.get("id")) or "", 0), today=today)
            for a in _dicts((named or {}).get("results"))
        ) if g
    ]
    named_ids = {g.id for g in investigator}
    wanted = [aid for aid, _ in acknowledged_count.most_common() if aid not in named_ids][:MAX_ACKNOWLEDGED_AWARDS]
    acknowledged = [
        g for g in (
            parse_award(a, author_id=author_id, kind="acknowledged", own_papers=acknowledged_count[_short_id(a.get("id")) or ""], today=today)
            for a in (await _awards_by_id(client, wanted) if wanted else [])
        ) if g
    ]
    return merge(investigator, acknowledged, orcid_grants(orcid_fundings, today))
