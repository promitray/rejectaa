"""Find a researcher's OpenAlex record by name and institution.

Used when the professor gave a Google Scholar id but no ORCID (to link the OpenAlex record automatically, but only
when exactly one record clearly fits), and when neither id was given (to list a few candidates to choose from).
OpenAlex is free; the free-text ``search`` parameter matches names, and the institutions are compared here.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

import httpx
from pydantic import BaseModel

from services import authors
from services.authors import OPENALEX_BASE_URL, _get_json, _int, _openalex_params, _short_id
from services.professors.names import NameCheck, compare_names

SEARCH_RESULTS = 10
DOMINANCE = 20  # a main record vs. a fragment of the same researcher
MIN_DOMINANT_CITATIONS = 100
CANDIDATE_FIELDS = "id,display_name,orcid,works_count,cited_by_count,last_known_institutions,affiliations,topics"

# Words that say nothing about which institution it is.
_GENERIC = {
    "university", "universidad", "universite", "universitat", "universita", "of", "the", "and", "at", "in", "for",
    "de", "del", "la", "le", "der", "des", "institute", "institut", "instituto", "college", "school", "department",
    "dept", "faculty", "centre", "center", "national", "state", "professor", "associate", "assistant", "research",
}
_LETTERS = re.compile(r"[^\W\d_]+")


class OpenAlexCandidate(BaseModel):
    openalex_id: str
    name: str
    orcid: str | None = None
    institution: str | None = None  # most recent
    institutions: list[str] = []  # recent affiliation history, for matching and display
    works_count: int = 0
    cited_by_count: int = 0
    topics: list[str] = []
    name_check: NameCheck = "unknown"
    institution_match: bool = False  # an institution fits the university the user typed
    email_match: bool = False  # an institution is the one behind the user's email address (same ROR id)


def _words(text: str) -> list[str]:
    plain = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c)).lower()
    return _LETTERS.findall(plain)


def _acronym(words: list[str]) -> str:
    """"Indian Institute of Technology Delhi" -> "iitd" (small words skipped)."""
    return "".join(word[0] for word in words if word not in {"of", "the", "and", "at", "for", "de", "la"})


def institutions_match(typed: str, official: str) -> bool:
    """Same institution, written loosely: a shared distinctive word, or an acronym ("IIT Delhi")."""
    mine, theirs = _words(typed), _words(official)
    if not mine or not theirs:
        return False
    distinct_mine = {w for w in mine if w not in _GENERIC and len(w) > 2}
    distinct_theirs = {w for w in theirs if w not in _GENERIC and len(w) > 2}
    if distinct_mine & distinct_theirs:
        return True
    their_acronym = _acronym(theirs)
    return any(len(w) >= 3 and their_acronym.startswith(w) for w in mine) or any(
        len(w) >= 3 and _acronym(mine).startswith(w) for w in theirs
    )


def ror_key(value: Any) -> str | None:
    """``https://ror.org/02kkvpp62`` -> ``02kkvpp62``."""
    return str(value).rstrip("/").rsplit("/", 1)[-1].lower() if isinstance(value, str) and value.strip() else None


def _candidate(
    item: dict[str, Any], typed_name: str, university: str, email_ror: str | None = None
) -> OpenAlexCandidate | None:
    author_id = _short_id(item.get("id"))
    if not author_id or not re.fullmatch(r"A\d{1,20}", author_id) or not item.get("display_name"):
        return None
    names: list[str] = []
    rors: set[str] = set()
    institutions = [i for i in item.get("last_known_institutions") or [] if isinstance(i, dict)]
    institutions += [a.get("institution") for a in item.get("affiliations") or [] if isinstance(a, dict) and isinstance(a.get("institution"), dict)]
    for inst in institutions:
        if inst.get("display_name") and inst["display_name"] not in names:
            names.append(str(inst["display_name"]))
        if key := ror_key(inst.get("ror")):
            rors.add(key)
    name = str(item["display_name"])
    return OpenAlexCandidate(
        openalex_id=author_id,
        name=name,
        orcid=authors.normalise_orcid(str(item.get("orcid") or "")),
        institution=names[0] if names else None,
        institutions=names[:6],
        works_count=_int(item.get("works_count")),
        cited_by_count=_int(item.get("cited_by_count")),
        topics=[str(t["display_name"]) for t in (item.get("topics") or [])[:3] if isinstance(t, dict) and t.get("display_name")],
        name_check=compare_names(typed_name, name),
        institution_match=bool(university.strip()) and any(institutions_match(university, n) for n in names),
        email_match=bool(email_ror) and email_ror in rors,
    )


async def search_candidates(
    client: httpx.AsyncClient, name: str, university: str, email_ror: str | None = None
) -> list[OpenAlexCandidate]:
    """OpenAlex authors for this name, best first: name, then the email's institution, then the typed one, then citations.

    ``email_ror``: the ROR id of the institution behind the user's email address (services.professors.email_domain).
    """
    _, data = await _get_json(
        client,
        f"{OPENALEX_BASE_URL}/authors",
        params=_openalex_params({"search": name.strip(), "per-page": SEARCH_RESULTS, "select": CANDIDATE_FIELDS}),
    )
    found = [
        candidate
        for item in ((data or {}).get("results") or [])
        if isinstance(item, dict) and (candidate := _candidate(item, name, university, ror_key(email_ror))) is not None
    ]
    return sorted(
        found,
        key=lambda c: (c.name_check != "match", not c.email_match, not c.institution_match, -c.cited_by_count),
    )


def clear_match(candidates: list[OpenAlexCandidate]) -> OpenAlexCandidate | None:
    """The one record whose name and institution both fit. None if there is none, or no clear winner.

    OpenAlex often splits one researcher into a main record and small fragments (a few stray papers). So when
    several fit, the biggest is taken only if it dwarfs every other (DOMINANCE times their citations, and at
    least MIN_DOMINANT_CITATIONS); two real namesakes at one institution are left for the user to resolve.
    """
    fitting = sorted(
        (c for c in candidates if c.name_check == "match" and (c.institution_match or c.email_match)),
        key=lambda c: -c.cited_by_count,
    )
    if len(fitting) == 1:
        return fitting[0]
    if len(fitting) > 1:
        top, runner_up = fitting[0], fitting[1]
        if top.cited_by_count >= MIN_DOMINANT_CITATIONS and top.cited_by_count >= DOMINANCE * max(1, runner_up.cited_by_count):
            return top
    return None
