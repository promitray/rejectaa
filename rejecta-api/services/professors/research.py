"""Research intelligence for a professor profile, beyond the publication counts.

Built from free public sources, refreshed with the profile:

* ORCID public record (self-reported by the researcher): biography, keywords, websites, employment, education,
  qualifications, distinctions, memberships, services, invited positions, peer reviews, fundings.
* OpenAlex (indexed): the most recent works (topics, co-authors, institutions, countries, open access, FWCI), the
  most cited works, and citations per year.
* Google Scholar (already stored on the profile): research interests and the number of listed articles.

Rules this module keeps (the dashboard depends on them):

* Every section carries its sources (name, URL, retrieval time, kind, confidence), shown behind an "i".
* Nothing is invented: a missing value stays missing. No biography is written for anyone.
* The current affiliation comes from ORCID employment without an end date. OpenAlex's last known institution is only
  "last seen in publications", never called the current employer.
* Co-authors are co-authors, not "partners" or "collaborators on a project".
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections import Counter, defaultdict
from datetime import datetime, timezone
from typing import Any, Literal

import httpx
from pydantic import BaseModel

from services.authors import (
    OPENALEX_BASE_URL,
    ORCID_BASE_URL,
    AuthorLookupError,
    _get_json,
    _int,
    _openalex_params,
    _short_id,
)
from services.professors import grants as grants_module
from services.professors import outputs as outputs_module
from services.professors.grants import Grants
from services.scholar import ScholarProfile

logger = logging.getLogger("rejecta.professors.research")

RECENT_WORKS = 200  # works analysed for interests and collaborations (newest first)
TOP_PAPERS = 10
TOP_TOPICS = 6
EVOLUTION_YEARS = 6
EVOLUTION_TOPICS = 4
TOP_COAUTHORS = 15
TOP_INSTITUTIONS = 10
MAX_TEXT = 2000

SourceName = Literal["ORCID", "OpenAlex", "Google Scholar", "DataCite", "ClinicalTrials.gov"]


# --- models --------------------------------------------------------------------------------------------------


class SourceRef(BaseModel):
    name: SourceName
    url: str | None = None
    retrieved_at: datetime
    kind: Literal["self_reported", "indexed", "derived"]  # who says it: the researcher, an index, or our calculation
    confidence: Literal["high", "medium", "low"]
    note: str | None = None


class Affiliation(BaseModel):
    organization: str
    department: str | None = None
    role: str | None = None
    city: str | None = None
    country: str | None = None
    start_year: int | None = None
    end_year: int | None = None
    current: bool = False
    url: str | None = None


class Website(BaseModel):
    name: str
    url: str


class About(BaseModel):
    biography: str | None = None  # the researcher's own words from ORCID, never generated
    current_positions: list[Affiliation] = []
    previous_positions: list[Affiliation] = []
    education: list[Affiliation] = []
    qualifications: list[Affiliation] = []
    websites: list[Website] = []
    last_seen_institution: str | None = None  # OpenAlex: the institution on the latest papers, not the employer
    sources: list[SourceRef] = []


class TopicShare(BaseModel):
    name: str
    field: str | None = None
    works: int
    share: float  # of the analysed works


class TopicSeries(BaseModel):
    name: str
    counts: list[int]  # one per year in Interests.years


class Interests(BaseModel):
    topics: list[TopicShare] = []  # primary topics of the analysed works
    fields: list[TopicShare] = []  # broader fields
    emerging: list[str] = []  # topics clearly more frequent in the last two years than before
    years: list[int] = []
    evolution: list[TopicSeries] = []  # works per year for the leading topics, plus "Other"
    keywords: list[str] = []  # ORCID, self-reported
    scholar_interests: list[str] = []  # Google Scholar, self-reported
    works_analysed: int = 0
    sources: list[SourceRef] = []


class Coauthor(BaseModel):
    name: str
    openalex_id: str | None = None
    orcid: str | None = None
    institution: str | None = None
    country: str | None = None
    joint_works: int
    last_year: int | None = None


class PartnerInstitution(BaseModel):
    name: str
    ror: str | None = None
    country: str | None = None
    joint_works: int


class CountryCount(BaseModel):
    country: str  # ISO 3166-1 alpha-2
    joint_works: int


class Collaborations(BaseModel):
    coauthors: list[Coauthor] = []
    institutions: list[PartnerInstitution] = []
    countries: list[CountryCount] = []
    home_country: str | None = None
    international_share: float | None = None  # analysed works with a co-author abroad
    works_analysed: int = 0
    sources: list[SourceRef] = []


class Paper(BaseModel):
    title: str
    year: int | None = None
    venue: str | None = None
    citations: int = 0
    doi: str | None = None
    url: str | None = None
    open_access: bool = False
    fwci: float | None = None


class YearCount(BaseModel):
    year: int
    count: int


class TopicImpact(BaseModel):
    name: str
    works: int
    citations: int


class Impact(BaseModel):
    citations_per_year: list[YearCount] = []
    recent_3y_citations: int | None = None
    previous_3y_citations: int | None = None
    growth: float | None = None  # recent 3 years against the 3 before, e.g. 0.25 = +25 %
    top_papers: list[Paper] = []
    open_access_share: float | None = None
    mean_fwci: float | None = None  # field-weighted citation impact; 1.0 = world average for the field
    topic_impact: list[TopicImpact] = []
    works_analysed: int = 0
    sources: list[SourceRef] = []


class Activity(BaseModel):
    kind: Literal["distinction", "membership", "service", "invited_position", "funding"]
    title: str
    organization: str | None = None
    role: str | None = None
    start_year: int | None = None
    end_year: int | None = None
    url: str | None = None


class Achievements(BaseModel):
    distinctions: list[Activity] = []
    memberships: list[Activity] = []
    services: list[Activity] = []  # editorial boards, committees, ...
    invited_positions: list[Activity] = []
    fundings: list[Activity] = []  # as listed on ORCID; amounts are never shown
    peer_reviews: int = 0  # review activities recorded on ORCID
    sources: list[SourceRef] = []


class SourceCoverage(BaseModel):
    source: SourceName
    records: int | None  # None: not connected to this profile
    note: str


class Coverage(BaseModel):
    sources: list[SourceCoverage] = []
    note: str = "Counts are source-specific and may differ: each source covers and matches authors differently."


class GrantsSection(Grants):
    sources: list[SourceRef] = []


UPDATE_WINDOW_DAYS = 365
# Notices about other papers, not research of their own.
_NOTICE_TYPES = {"erratum", "retraction", "paratext"}
_NOTICE_TITLE = re.compile(r"^\s*((author|publisher)('s)?\s+)?(correction|erratum|retraction|expression of concern)\b", re.I)
MAX_UPDATES = 40


class Update(BaseModel):
    """One dated development. The event date (when it happened) and first_seen (when Rejecta first saw it) are kept
    apart, so an old event that only now appears in a record is never shown as new."""

    id: str  # stable across refreshes: "work:W1", "grant:G1", "orcid:distinction:...", ...
    kind: Literal["paper", "grant", "award", "position"]
    title: str
    detail: str | None = None  # venue, funder, organisation
    event_date: str  # ISO date, or "YYYY" when only the year is known
    date_precision: Literal["day", "year"]
    first_seen: datetime
    url: str | None = None
    related: list[str] = []  # research topics it belongs to
    source: SourceName


class Updates(BaseModel):
    items: list[Update] = []
    window_days: int = UPDATE_WINDOW_DAYS
    sources: list[SourceRef] = []


def _event_sort_key(update: Update) -> str:
    # A year-only date sorts as the start of that year, below exact dates of the same year.
    return update.event_date if update.date_precision == "day" else f"{update.event_date}-01-01"


def recent_updates(
    recent_works: list[dict[str, Any]],
    grants: list[Any],
    about: About,
    achievements: Achievements,
    now: datetime,
) -> list[Update]:
    """Papers, grants, awards and positions dated within the last year (year-only dates: this year or last)."""
    today = now.date()
    cutoff = today.replace(year=today.year - 1)
    out: list[Update] = []

    def recent_day(value: Any) -> str | None:
        text = str(value)[:10] if value else ""
        try:
            day = datetime.fromisoformat(text).date()
        except ValueError:
            return None
        return text if cutoff <= day <= today else None

    def recent_year(year: int | None) -> bool:
        return bool(year) and today.year - 1 <= year <= today.year  # type: ignore[operator]

    for item in recent_works:
        day = recent_day(item.get("publication_date"))
        paper = _paper(item)
        work_id = _short_id(item.get("id"))
        if not day or not paper or not work_id:
            continue
        if str(item.get("type") or "") in _NOTICE_TYPES or _NOTICE_TITLE.match(paper.title):
            continue
        topic = _topic(item)
        out.append(Update(
            id=f"work:{work_id}", kind="paper", title=paper.title, detail=paper.venue, event_date=day,
            date_precision="day", first_seen=now, url=paper.url, related=[topic[0]] if topic else [], source="OpenAlex",
        ))

    for grant in grants:
        day = recent_day(grant.start_date) if grant.start_date else None
        if not day and not (grant.start_date is None and recent_year(grant.start_year)):
            continue
        if grant.kind == "acknowledged":
            continue  # their role is unknown: "new grant" would overstate it
        out.append(Update(
            id=f"grant:{grant.id}", kind="grant", title=grant.title or f"Grant {grant.award_number}",
            detail=" · ".join(p for p in (grant.funder, {"lead": "Lead investigator", "co_lead": "Co-lead investigator",
                                                         "investigator": "Co-investigator"}.get(grant.role)) if p) or None,
            event_date=day or str(grant.start_year), date_precision="day" if day else "year", first_seen=now,
            url=grant.project_url, related=[grant.topic] if grant.topic else [],
            source="ORCID" if grant.kind == "self_reported" else "OpenAlex",
        ))

    for activity in achievements.distinctions:
        if recent_year(activity.start_year):
            out.append(Update(
                id=f"orcid:distinction:{activity.title}:{activity.start_year}", kind="award", title=activity.title,
                detail=activity.organization if activity.organization != activity.title else None,
                event_date=str(activity.start_year), date_precision="year", first_seen=now, url=activity.url, source="ORCID",
            ))
    for position in about.current_positions:
        if recent_year(position.start_year):
            title = ", ".join(p for p in (position.role, position.department) if p) or position.organization
            out.append(Update(
                id=f"orcid:position:{position.organization}:{position.start_year}", kind="position", title=title,
                detail=position.organization if title != position.organization else None,
                event_date=str(position.start_year), date_precision="year", first_seen=now, url=position.url, source="ORCID",
            ))

    out.sort(key=_event_sort_key, reverse=True)
    return out[:MAX_UPDATES]


def carry_first_seen(new: "ResearchInsights", previous: dict[str, Any] | None) -> None:
    """Keep the first time each update was seen, across refreshes."""
    if not previous:
        return
    seen: dict[str, str] = {}
    for item in ((previous.get("updates") or {}).get("items") or []):
        if isinstance(item, dict) and item.get("id") and item.get("first_seen"):
            seen[str(item["id"])] = str(item["first_seen"])
    for update in new.updates.items:
        if update.id in seen:
            try:
                update.first_seen = datetime.fromisoformat(seen[update.id].replace("Z", "+00:00"))
            except ValueError:
                pass


class OutputsSection(outputs_module.Outputs):
    sources: list[SourceRef] = []


class ResearchInsights(BaseModel):
    outputs: OutputsSection = OutputsSection()
    updates: Updates = Updates()
    grants: GrantsSection = GrantsSection()
    about: About = About()
    interests: Interests = Interests()
    collaborations: Collaborations = Collaborations()
    impact: Impact = Impact()
    achievements: Achievements = Achievements()
    coverage: Coverage = Coverage()
    retrieved_at: datetime
    warnings: list[str] = []  # a main source failed: the caller keeps the earlier sections
    notices: list[str] = []  # a minor part failed: shown, but the new sections are still stored


# --- small helpers -------------------------------------------------------------------------------------------


def _value(node: Any) -> Any:
    return node.get("value") if isinstance(node, dict) else None


def _text(value: Any, limit: int = 300) -> str | None:
    if not isinstance(value, str):
        return None
    text = re.sub(r"\s+", " ", value).strip()
    return text[:limit] or None


def _year(date: Any) -> int | None:
    raw = _value(date.get("year")) if isinstance(date, dict) and isinstance(date.get("year"), dict) else None
    return int(raw) if isinstance(raw, str) and raw.isdigit() else None


def _https(url: Any) -> str | None:
    text = _text(url, 500)
    return text if text and text.startswith(("https://", "http://")) else None


def _dicts(value: Any) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


# --- ORCID ---------------------------------------------------------------------------------------------------


def _affiliation_summaries(section: Any, key: str) -> list[dict[str, Any]]:
    """ORCID groups each affiliation section: ``{"affiliation-group": [{"summaries": [{"<key>": {...}}]}]}``."""
    found = []
    for group in _dicts((section or {}).get("affiliation-group")):
        for summary in _dicts(group.get("summaries")):
            if isinstance(summary.get(key), dict):
                found.append(summary[key])
    return found


def _affiliation(summary: dict[str, Any]) -> Affiliation | None:
    org = summary.get("organization") if isinstance(summary.get("organization"), dict) else {}
    name = _text(org.get("name"))
    if not name:
        return None
    address = org.get("address") if isinstance(org.get("address"), dict) else {}
    end = _year(summary.get("end-date"))
    return Affiliation(
        organization=name,
        department=_text(summary.get("department-name")),
        role=_text(summary.get("role-title")),
        city=_text(address.get("city")),
        country=_text(address.get("country")),
        start_year=_year(summary.get("start-date")),
        end_year=end,
        current=summary.get("end-date") is None,
        url=_https(_value(summary.get("url"))),
    )


def _by_recency(items: list[Affiliation]) -> list[Affiliation]:
    return sorted(items, key=lambda a: (not a.current, -(a.end_year or 9999), -(a.start_year or 0)))


def _activities(section: Any, key: str, kind: str) -> list[Activity]:
    out = []
    for summary in _affiliation_summaries(section, key):
        aff = _affiliation(summary)
        if aff is None:
            continue
        out.append(Activity(
            kind=kind,  # type: ignore[arg-type]
            title=aff.role or aff.department or aff.organization,
            organization=aff.organization,
            role=aff.role,
            start_year=aff.start_year,
            end_year=aff.end_year,
            url=aff.url,
        ))
    return sorted(out, key=lambda a: -(a.start_year or 0))


def _fundings(section: Any) -> list[Activity]:
    out = []
    for group in _dicts((section or {}).get("group")):
        for item in _dicts(group.get("funding-summary"))[:1]:  # one summary per grant
            title = _text(_value((item.get("title") or {}).get("title")))
            if not title:
                continue
            org = item.get("organization") if isinstance(item.get("organization"), dict) else {}
            out.append(Activity(
                kind="funding",
                title=title,
                organization=_text(org.get("name")),
                role=_text(item.get("type")),
                start_year=_year(item.get("start-date")),
                end_year=_year(item.get("end-date")),
                url=_https(_value(item.get("url"))),
            ))
    return sorted(out, key=lambda a: -(a.start_year or 0))


def parse_orcid_record(data: dict[str, Any]) -> tuple[About, Achievements, list[str], int]:
    """(about, achievements, keywords, works listed on ORCID) from ``GET /v3.0/{orcid}/record``."""
    person = data.get("person") if isinstance(data.get("person"), dict) else {}
    acts = data.get("activities-summary") if isinstance(data.get("activities-summary"), dict) else {}

    employments = [a for a in map(_affiliation, _affiliation_summaries(acts.get("employments"), "employment-summary")) if a]
    educations = [a for a in map(_affiliation, _affiliation_summaries(acts.get("educations"), "education-summary")) if a]
    qualifications = [
        a for a in map(_affiliation, _affiliation_summaries(acts.get("qualifications"), "qualification-summary")) if a
    ]
    websites = []
    for item in _dicts((person.get("researcher-urls") or {}).get("researcher-url")):
        url = _https(_value(item.get("url")))
        if url:
            websites.append(Website(name=_text(item.get("url-name")) or url, url=url))
    keywords = [k for k in (_text(i.get("content"), 80) for i in _dicts((person.get("keywords") or {}).get("keyword"))) if k]

    employments = _by_recency(employments)
    about = About(
        biography=_text((person.get("biography") or {}).get("content"), MAX_TEXT),
        current_positions=[a for a in employments if a.current],
        previous_positions=[a for a in employments if not a.current],
        education=_by_recency(educations),
        qualifications=_by_recency(qualifications),
        websites=websites[:10],
    )
    peer_reviews = sum(
        len(_dicts(group.get("peer-review-group"))) for group in _dicts((acts.get("peer-reviews") or {}).get("group"))
    )
    achievements = Achievements(
        distinctions=_activities(acts.get("distinctions"), "distinction-summary", "distinction"),
        memberships=_activities(acts.get("memberships"), "membership-summary", "membership"),
        services=_activities(acts.get("services"), "service-summary", "service"),
        invited_positions=_activities(acts.get("invited-positions"), "invited-position-summary", "invited_position"),
        fundings=_fundings(acts.get("fundings")),
        peer_reviews=peer_reviews,
    )
    works = len(_dicts((acts.get("works") or {}).get("group")))
    return about, achievements, keywords[:30], works


# --- OpenAlex works --------------------------------------------------------------------------------------------

WORK_FIELDS = "id,display_name,publication_year,publication_date,cited_by_count,doi,type,open_access,fwci,primary_topic,authorships,primary_location"


def _paper(item: dict[str, Any]) -> Paper | None:
    title = _text(item.get("display_name"), 400)
    if not title:
        return None
    source = ((item.get("primary_location") or {}).get("source") or {}) if isinstance(item.get("primary_location"), dict) else {}
    doi = _text(item.get("doi"), 300)
    fwci = item.get("fwci")
    year = item.get("publication_year")
    return Paper(
        title=title,
        year=year if isinstance(year, int) else None,
        venue=_text(source.get("display_name")) if isinstance(source, dict) else None,
        citations=_int(item.get("cited_by_count")),
        doi=doi,
        url=doi if doi and doi.startswith("https://") else None,
        open_access=bool((item.get("open_access") or {}).get("is_oa")),
        fwci=float(fwci) if isinstance(fwci, (int, float)) and not isinstance(fwci, bool) else None,
    )


def _topic(item: dict[str, Any]) -> tuple[str, str | None] | None:
    topic = item.get("primary_topic")
    if not isinstance(topic, dict) or not topic.get("display_name"):
        return None
    field = topic.get("field") if isinstance(topic.get("field"), dict) else {}
    return str(topic["display_name"]), _text(field.get("display_name"))


def summarise_interests(works: list[dict[str, Any]], this_year: int) -> Interests:
    topics: Counter[str] = Counter()
    fields: Counter[str] = Counter()
    field_of: dict[str, str | None] = {}
    by_year: dict[int, Counter[str]] = defaultdict(Counter)
    for item in works:
        found = _topic(item)
        if found is None:
            continue
        name, field = found
        topics[name] += 1
        field_of.setdefault(name, field)
        if field:
            fields[field] += 1
        year = item.get("publication_year")
        if isinstance(year, int):
            by_year[year][name] += 1
    total = sum(topics.values())
    if not total:
        return Interests(works_analysed=len(works))

    years = list(range(this_year - EVOLUTION_YEARS + 1, this_year + 1))
    in_window: Counter[str] = Counter()
    for year in years:
        in_window.update(by_year.get(year, {}))
    leaders = [name for name, _ in in_window.most_common(EVOLUTION_TOPICS)]
    evolution = [TopicSeries(name=n, counts=[by_year.get(y, Counter())[n] for y in years]) for n in leaders]
    other = [sum(by_year.get(y, Counter()).values()) - sum(s.counts[i] for s in evolution) for i, y in enumerate(years)]
    if any(other):
        evolution.append(TopicSeries(name="Other", counts=other))

    # Emerging: at least two works in the last two years, and a clearly larger share than in the years before.
    recent, before = Counter(), Counter()
    for year, counts in by_year.items():
        (recent if year >= this_year - 1 else before).update(counts)
    recent_total, before_total = sum(recent.values()), sum(before.values())
    emerging = []
    if recent_total:
        for name, count in recent.most_common():
            share_now = count / recent_total
            share_then = before[name] / before_total if before_total else 0.0
            if count >= 2 and share_now >= 0.1 and share_now >= 2 * share_then:
                emerging.append(name)
    return Interests(
        topics=[TopicShare(name=n, field=field_of.get(n), works=c, share=round(c / total, 3)) for n, c in topics.most_common(TOP_TOPICS)],
        fields=[TopicShare(name=n, works=c, share=round(c / total, 3)) for n, c in fields.most_common(4)],
        emerging=emerging[:4],
        years=years if evolution else [],
        evolution=evolution,
        works_analysed=len(works),
    )


def summarise_collaborations(works: list[dict[str, Any]], author_id: str) -> Collaborations:
    people: dict[str, dict[str, Any]] = {}
    joint: Counter[str] = Counter()
    institutions: dict[str, dict[str, Any]] = {}
    inst_joint: Counter[str] = Counter()
    own_countries: Counter[str] = Counter()
    own_insts: set[str] = set()
    work_countries: list[set[str]] = []
    for item in works:
        year = item.get("publication_year") if isinstance(item.get("publication_year"), int) else None
        countries_here: set[str] = set()
        others_here: set[str] = set()
        insts_here: set[str] = set()
        for authorship in _dicts(item.get("authorships")):
            author = authorship.get("author") if isinstance(authorship.get("author"), dict) else {}
            aid = _short_id(author.get("id"))
            countries = {str(c) for c in authorship.get("countries") or [] if isinstance(c, str)}
            if aid == author_id:
                own_countries.update(countries)
                own_insts.update(k for k in (_short_id(i.get("id")) for i in _dicts(authorship.get("institutions"))) if k)
                continue
            countries_here |= countries
            insts = _dicts(authorship.get("institutions"))
            if aid and author.get("display_name") and aid not in others_here:
                others_here.add(aid)
                entry = people.setdefault(aid, {"name": str(author["display_name"]), "orcid": author.get("orcid"), "last": None})
                if year and (entry["last"] is None or year > entry["last"]):
                    entry["last"] = year
                    if insts:
                        entry["institution"] = _text(insts[0].get("display_name"))
                        entry["country"] = _text(insts[0].get("country_code"))
            for inst in insts:
                key = _short_id(inst.get("id"))
                if key and inst.get("display_name"):
                    insts_here.add(key)
                    institutions.setdefault(key, {
                        "name": str(inst["display_name"]), "ror": _text(inst.get("ror")), "country": _text(inst.get("country_code")),
                    })
        joint.update(others_here)
        inst_joint.update(insts_here)
        work_countries.append(countries_here)

    home = own_countries.most_common(1)[0][0] if own_countries else None
    with_others = [c for c in work_countries if c]
    international = sum(1 for c in with_others if home and (c - {home})) if home else None
    country_counts: Counter[str] = Counter()
    for c in work_countries:
        country_counts.update(c - ({home} if home else set()))

    # The professor's own institutions (on their own authorships) are not partners.
    return Collaborations(
        coauthors=[
            Coauthor(
                name=people[a]["name"], openalex_id=a, orcid=_text(people[a].get("orcid")),
                institution=people[a].get("institution"), country=people[a].get("country"),
                joint_works=n, last_year=people[a]["last"],
            )
            for a, n in sorted(joint.items(), key=lambda kv: (-kv[1], -(people[kv[0]]["last"] or 0), people[kv[0]]["name"]))[:TOP_COAUTHORS]
        ],
        institutions=[
            PartnerInstitution(name=institutions[k]["name"], ror=institutions[k]["ror"], country=institutions[k]["country"], joint_works=n)
            for k, n in inst_joint.most_common(TOP_INSTITUTIONS + len(own_insts))
            if k not in own_insts
        ][:TOP_INSTITUTIONS],
        countries=[CountryCount(country=c, joint_works=n) for c, n in country_counts.most_common(12)],
        home_country=home,
        international_share=round(international / len(works), 3) if international is not None and works else None,
        works_analysed=len(works),
    )


def summarise_impact(
    recent: list[dict[str, Any]], most_cited: list[dict[str, Any]], counts_by_year: list[dict[str, Any]], this_year: int
) -> Impact:
    per_year = sorted(
        (YearCount(year=c["year"], count=_int(c.get("cited_by_count"))) for c in _dicts(counts_by_year) if isinstance(c.get("year"), int)),
        key=lambda y: y.year,
    )
    by = {y.year: y.count for y in per_year}
    # The current year is partial: the windows are the last three complete years and the three before.
    recent_3 = sum(by.get(y, 0) for y in range(this_year - 3, this_year)) if per_year else None
    before_3 = sum(by.get(y, 0) for y in range(this_year - 6, this_year - 3)) if per_year else None
    growth = round((recent_3 - before_3) / before_3, 3) if recent_3 is not None and before_3 else None

    papers = [p for p in map(_paper, recent) if p]
    oa = round(sum(p.open_access for p in papers) / len(papers), 3) if papers else None
    fwcis = [p.fwci for p in papers if p.fwci is not None]
    topic_works: Counter[str] = Counter()
    topic_cites: Counter[str] = Counter()
    for item in recent:
        found = _topic(item)
        if found:
            topic_works[found[0]] += 1
            topic_cites[found[0]] += _int(item.get("cited_by_count"))
    return Impact(
        citations_per_year=[y for y in per_year if y.year >= this_year - 9],
        recent_3y_citations=recent_3,
        previous_3y_citations=before_3,
        growth=growth,
        top_papers=[p for p in map(_paper, most_cited) if p][:TOP_PAPERS],
        open_access_share=oa,
        mean_fwci=round(sum(fwcis) / len(fwcis), 2) if fwcis else None,
        topic_impact=[TopicImpact(name=n, works=topic_works[n], citations=topic_cites[n]) for n, _ in topic_cites.most_common(6)],
        works_analysed=len(papers),
    )


# --- fetching ---------------------------------------------------------------------------------------------------


async def fetch_orcid_record(client: httpx.AsyncClient, orcid: str) -> dict[str, Any] | None:
    status, data = await _get_json(client, f"{ORCID_BASE_URL}/{orcid}/record", headers={"Accept": "application/json"})
    return data if status != 404 and isinstance(data, dict) else None


async def fetch_openalex(client: httpx.AsyncClient, author_id: str) -> tuple[list[dict], list[dict], list[dict]]:
    """(recent works, most cited works, citations per year) for an OpenAlex author."""
    def works(sort: str, per_page: int) -> Any:
        return _get_json(client, f"{OPENALEX_BASE_URL}/works", params=_openalex_params({
            "filter": f"author.id:{author_id}", "sort": sort, "per-page": per_page, "select": WORK_FIELDS,
        }))

    (_, recent), (_, cited), (_, author) = await asyncio.gather(
        works("publication_date:desc", RECENT_WORKS),
        works("cited_by_count:desc", TOP_PAPERS),
        _get_json(client, f"{OPENALEX_BASE_URL}/authors/{author_id}", params=_openalex_params({"select": "counts_by_year"})),
    )
    return (
        _dicts((recent or {}).get("results")),
        _dicts((cited or {}).get("results")),
        _dicts((author or {}).get("counts_by_year")),
    )


async def build(
    client: httpx.AsyncClient,
    *,
    orcid: str | None,
    openalex_id: str | None,
    last_seen_institution: str | None,
    openalex_works_count: int | None,
    scholar: ScholarProfile | None,
    scholar_id: str | None,
    name: str | None = None,
    university: str | None = None,
    now: datetime | None = None,
) -> ResearchInsights:
    """Everything the dashboard sections need. A source that fails is left out with a warning; never an error."""
    now = now or datetime.now(timezone.utc)
    insights = ResearchInsights(retrieved_at=now)

    async def orcid_part() -> dict[str, Any] | None:
        return await fetch_orcid_record(client, orcid) if orcid else None

    async def openalex_part() -> tuple[list[dict], list[dict], list[dict]] | None:
        return await fetch_openalex(client, openalex_id) if openalex_id else None

    record, works = await asyncio.gather(orcid_part(), openalex_part(), return_exceptions=True)
    for value, name in ((record, "ORCID"), (works, "OpenAlex")):
        if isinstance(value, BaseException):
            if not isinstance(value, (AuthorLookupError, httpx.HTTPError)):
                raise value
            logger.warning("research data from %s failed: %s", name, value)
            insights.warnings.append(f"{name} could not be reached; this part shows the last data we had.")

    orcid_ref = SourceRef(
        name="ORCID", url=f"https://orcid.org/{orcid}" if orcid else None, retrieved_at=now,
        kind="self_reported", confidence="high", note="Entered by the researcher on their ORCID record.",
    )
    openalex_ref = SourceRef(
        name="OpenAlex", url=f"https://openalex.org/authors/{openalex_id}" if openalex_id else None, retrieved_at=now,
        kind="derived", confidence="medium", note=f"Calculated by Rejecta from the {RECENT_WORKS} most recent indexed papers.",
    )
    scholar_ref = SourceRef(
        name="Google Scholar", url=f"https://scholar.google.com/citations?user={scholar_id}" if scholar_id else None,
        retrieved_at=now, kind="self_reported", confidence="medium", note="Listed by the researcher on Google Scholar.",
    )

    orcid_works = None
    keywords: list[str] = []
    if isinstance(record, dict):
        about, achievements, keywords, orcid_works = parse_orcid_record(record)
        about.sources = [orcid_ref]
        achievements.sources = [orcid_ref]
        insights.about, insights.achievements = about, achievements

    if last_seen_institution:
        insights.about.last_seen_institution = last_seen_institution
        insights.about.sources.append(openalex_ref.model_copy(update={
            "kind": "indexed", "note": "Institution on the most recent indexed papers; not necessarily the current employer.",
        }))

    if isinstance(works, tuple):
        recent, cited, per_year = works
        insights.interests = summarise_interests(recent, now.year)
        insights.interests.sources = [openalex_ref]
        insights.collaborations = summarise_collaborations(recent, openalex_id or "")
        insights.collaborations.sources = [openalex_ref.model_copy(update={
            "note": "Co-authors on indexed papers. Co-authorship is not a formal partnership.",
        })]
        insights.impact = summarise_impact(recent, cited, per_year, now.year)
        insights.impact.sources = [openalex_ref.model_copy(update={"kind": "indexed", "confidence": "high"})]

    # Projects and grants: named investigator awards, awards acknowledged in their papers, and ORCID fundings.
    orcid_fundings = []
    if isinstance(record, dict):
        acts = record.get("activities-summary") if isinstance(record.get("activities-summary"), dict) else {}
        orcid_fundings = _dicts((acts.get("fundings") or {}).get("group"))
    if openalex_id or orcid_fundings:
        try:
            if openalex_id and not isinstance(works, BaseException):
                found = await grants_module.fetch(client, openalex_id, orcid_fundings, now.date())
            else:
                found = grants_module.merge([], [], grants_module.orcid_grants(orcid_fundings, now.date()))
        except (AuthorLookupError, httpx.HTTPError) as exc:
            logger.warning("grant data failed: %s", exc)
            insights.warnings.append("Grant records could not be reached; this part shows the last data we had.")
        else:
            sources = []
            if openalex_id:
                sources.append(openalex_ref.model_copy(update={
                    "kind": "indexed", "confidence": "high",
                    "note": "Funder records gathered by the index. Roles are shown only when the funder names the researcher.",
                }))
            if orcid_fundings:
                sources.append(orcid_ref)
            insights.grants = GrantsSection(**found.model_dump(), sources=sources)

    if keywords:
        insights.interests.keywords = keywords
        insights.interests.sources.append(orcid_ref)
    if scholar and scholar.interests:
        insights.interests.scholar_interests = scholar.interests
        insights.interests.sources.append(scholar_ref)

    coverage = []
    if openalex_id:
        coverage.append(SourceCoverage(source="OpenAlex", records=openalex_works_count, note="Indexed works matched to this author"))
    else:
        coverage.append(SourceCoverage(source="OpenAlex", records=None, note="No matched record"))
    coverage.append(SourceCoverage(
        source="ORCID", records=orcid_works if orcid else None,
        note="Works the researcher listed on ORCID" if orcid else "Not connected",
    ))
    if scholar_id:
        listed = scholar.articles_listed if scholar else None
        more = bool(scholar and scholar.more_articles)
        coverage.append(SourceCoverage(
            source="Google Scholar", records=listed,
            note="Articles listed on the profile" + (" (first page only; there are more)" if more else ""),
        ))
    else:
        coverage.append(SourceCoverage(source="Google Scholar", records=None, note="Not connected"))
    insights.coverage = Coverage(sources=coverage)

    recent = works[0] if isinstance(works, tuple) else []
    # Research output beyond papers. Its parts failing never holds back the other sections.
    places = [
        *(p.organization for p in [*insights.about.current_positions, *insights.about.previous_positions]),
        *(p for p in (insights.about.last_seen_institution, university) if p),
    ]
    try:
        found_outputs, notices = await outputs_module.fetch(
            client, openalex_id=openalex_id, orcid=orcid, name=name, institutions=places,
        )
    except Exception:  # noqa: BLE001
        logger.warning("research outputs failed", exc_info=True)
        insights.notices.append("Datasets, software and trials could not be updated this time.")
    else:
        insights.notices.extend(notices)
        out_sources = []
        if openalex_id:
            out_sources.append(openalex_ref.model_copy(update={"kind": "indexed", "note": "Output types, datasets and software from indexed works."}))
        if orcid:
            out_sources.append(SourceRef(
                name="DataCite", url=f"https://commons.datacite.org/orcid.org/{orcid}", retrieved_at=now, kind="indexed",
                confidence="high", note="Datasets and software in data repositories that carry the researcher's ORCID iD.",
            ))
        if found_outputs.trials_checked:
            out_sources.append(SourceRef(
                name="ClinicalTrials.gov", url="https://clinicaltrials.gov", retrieved_at=now, kind="indexed", confidence="medium",
                note="Trials listing an official with the researcher's name at one of their institutions.",
            ))
        insights.outputs = OutputsSection(**found_outputs.model_dump(), sources=out_sources)

    insights.updates = Updates(
        items=recent_updates(recent, insights.grants.items, insights.about, insights.achievements, now),
        sources=[
            *([openalex_ref.model_copy(update={"kind": "indexed", "note": "Papers and grants dated within the last year."})] if openalex_id else []),
            *([orcid_ref] if isinstance(record, dict) else []),
        ],
    )
    return insights
