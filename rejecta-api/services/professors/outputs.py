"""Research output beyond papers: output types, datasets and software, and clinical trials.

* Output types: OpenAlex works grouped by type (articles, conference papers, books, datasets, ...).
* Datasets and software: OpenAlex works of those types, plus DataCite records (Zenodo, Figshare, Dryad, ...) that
  carry the researcher's ORCID. Versions of one record are shown once, with a version count.
* Clinical trials: ClinicalTrials.gov's public API (v2). A trial is kept only when an official's name matches the
  researcher AND their affiliation matches one of the researcher's institutions: names alone are too ambiguous.

Patents are not included: the sources that link patents to people need a paid or registered key.
"""

from __future__ import annotations

import asyncio
import logging
import re
from typing import Any, Literal

import httpx
from pydantic import BaseModel

from services.authors import OPENALEX_BASE_URL, AuthorLookupError, _get_json, _int, _openalex_params, _short_id
from services.professors.names import compare_names
from services.professors.openalex_search import institutions_match

logger = logging.getLogger("rejecta.professors.outputs")

DATACITE_URL = "https://api.datacite.org/dois"
CLINICAL_TRIALS_URL = "https://clinicaltrials.gov/api/v2/studies"
MAX_OBJECTS = 30
MAX_TRIALS = 20

TYPE_LABEL = {
    "article": "Journal articles",
    "review": "Reviews",
    "preprint": "Preprints",
    "conference-paper": "Conference papers",
    "book": "Books",
    "book-chapter": "Book chapters",
    "dataset": "Datasets",
    "software": "Software",
    "report": "Reports",
    "dissertation": "Theses",
    "editorial": "Editorials",
    "letter": "Letters",
    "standard": "Standards",
}
# Notices and fragments, not outputs of their own.
SKIPPED_TYPES = {"erratum", "retraction", "paratext", "peer-review", "supplementary-materials", "other"}
TRIAL_ROLES = {"PRINCIPAL_INVESTIGATOR": "Principal investigator", "STUDY_CHAIR": "Study chair", "STUDY_DIRECTOR": "Study director"}


class OutputTypeCount(BaseModel):
    type: str
    label: str
    count: int


class ResearchObject(BaseModel):
    kind: Literal["dataset", "software"]
    title: str
    repository: str | None = None
    year: int | None = None
    doi: str | None = None
    url: str | None = None
    versions: int = 1
    views: int | None = None
    downloads: int | None = None
    citations: int | None = None


class Trial(BaseModel):
    nct_id: str
    title: str
    status: str | None = None
    start: str | None = None  # "YYYY-MM" or "YYYY-MM-DD", as registered
    role: str | None = None
    affiliation: str | None = None
    sponsor: str | None = None
    url: str


class Outputs(BaseModel):
    types: list[OutputTypeCount] = []
    datasets: list[ResearchObject] = []
    software: list[ResearchObject] = []
    trials: list[Trial] = []
    trials_checked: bool = False  # False: no institution to verify against, so trials were not looked up
    note: str = "Patents are not included yet."


# --- helpers -----------------------------------------------------------------------------------------------------


def _text(value: Any, limit: int = 300) -> str | None:
    if not isinstance(value, str):
        return None
    text = re.sub(r"\s+", " ", value).strip()
    return text[:limit] or None


def _dicts(value: Any) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _norm(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", value.lower()).strip()


def _count(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def summarise_types(groups: list[dict[str, Any]]) -> list[OutputTypeCount]:
    out = []
    for group in groups:
        key = _short_id(group.get("key")) or str(group.get("key") or "")
        count = _int(group.get("count"))
        if not key or not count or key in SKIPPED_TYPES:
            continue
        out.append(OutputTypeCount(type=key, label=TYPE_LABEL.get(key, key.replace("-", " ").capitalize()), count=count))
    return sorted(out, key=lambda t: -t.count)


def _from_openalex(item: dict[str, Any]) -> ResearchObject | None:
    kind = item.get("type")
    title = _text(item.get("display_name"), 400)
    if kind not in ("dataset", "software") or not title:
        return None
    location = item.get("primary_location") if isinstance(item.get("primary_location"), dict) else {}
    source = location.get("source") if isinstance(location.get("source"), dict) else {}
    doi = _text(item.get("doi"))
    year = item.get("publication_year")
    return ResearchObject(
        kind=kind, title=title, repository=_text(source.get("display_name")), year=year if isinstance(year, int) else None,
        doi=doi, url=doi if doi and doi.startswith("https://") else _text(location.get("landing_page_url")),
        citations=_int(item.get("cited_by_count")),
    )


def _from_datacite(item: dict[str, Any]) -> ResearchObject | None:
    attrs = item.get("attributes") if isinstance(item.get("attributes"), dict) else {}
    general = str((attrs.get("types") or {}).get("resourceTypeGeneral") or "").lower()
    kind = "dataset" if general == "dataset" else "software" if general == "software" else None
    titles = _dicts(attrs.get("titles"))
    title = _text(titles[0].get("title"), 400) if titles else None
    if not kind or not title:
        return None
    doi = _text(attrs.get("doi"))
    year = attrs.get("publicationYear")
    return ResearchObject(
        kind=kind, title=title, repository=_text(attrs.get("publisher")),
        year=year if isinstance(year, int) else (int(year) if isinstance(year, str) and year.isdigit() else None),
        doi=f"https://doi.org/{doi.lower()}" if doi else None, url=f"https://doi.org/{doi}" if doi else _text(attrs.get("url")),
        views=_count(attrs.get("viewCount")), downloads=_count(attrs.get("downloadCount")), citations=_count(attrs.get("citationCount")),
    )


def merge_objects(objects: list[ResearchObject]) -> tuple[list[ResearchObject], list[ResearchObject]]:
    """Group versions and copies (same kind and title), keep the newest, add up views and downloads."""
    groups: dict[tuple[str, str], list[ResearchObject]] = {}
    for obj in objects:
        groups.setdefault((obj.kind, _norm(obj.title)), []).append(obj)
    merged = []
    for copies in groups.values():
        dois = {c.doi.lower() for c in copies if c.doi}
        best = max(copies, key=lambda c: (c.year or 0, c.views or 0)).model_copy()
        best.versions = max(len(dois), 1)
        best.views = sum(c.views or 0 for c in copies) or None
        best.downloads = sum(c.downloads or 0 for c in copies) or None
        best.citations = max((c.citations or 0 for c in copies), default=0) or None
        best.repository = best.repository or next((c.repository for c in copies if c.repository), None)
        merged.append(best)
    merged.sort(key=lambda o: (-(o.year or 0), -(o.views or 0)))
    return (
        [o for o in merged if o.kind == "dataset"][:MAX_OBJECTS],
        [o for o in merged if o.kind == "software"][:MAX_OBJECTS],
    )


def _official_name(raw: str) -> str:
    """"Thomas Smith (Chief Investigator), MBBS, DPhil" -> "Thomas Smith"."""
    return re.sub(r"\([^)]*\)", " ", raw.split(",")[0]).strip()


def matching_trials(studies: list[dict[str, Any]], name: str, institutions: list[str]) -> list[Trial]:
    out: list[Trial] = []
    for study in studies:
        protocol = study.get("protocolSection") if isinstance(study.get("protocolSection"), dict) else {}
        ident = protocol.get("identificationModule") or {}
        nct = _text(ident.get("nctId"), 20)
        title = _text(ident.get("briefTitle"), 400)
        if not nct or not title or not re.fullmatch(r"NCT\d{8}", nct):
            continue
        for official in _dicts((protocol.get("contactsLocationsModule") or {}).get("overallOfficials")):
            if compare_names(_official_name(str(official.get("name") or "")), name) != "match":
                continue
            affiliation = _text(official.get("affiliation"), 300)
            if not affiliation or not any(institutions_match(inst, affiliation) for inst in institutions):
                continue
            status = protocol.get("statusModule") or {}
            out.append(Trial(
                nct_id=nct, title=title,
                status=_text(status.get("overallStatus"), 40),
                start=_text((status.get("startDateStruct") or {}).get("date"), 10),
                role=TRIAL_ROLES.get(str(official.get("role") or "")),
                affiliation=affiliation,
                sponsor=_text(((protocol.get("sponsorCollaboratorsModule") or {}).get("leadSponsor") or {}).get("name")),
                url=f"https://clinicaltrials.gov/study/{nct}",
            ))
            break
    out.sort(key=lambda t: t.start or "", reverse=True)
    return out[:MAX_TRIALS]


def _name_parts(name: str) -> tuple[str, str] | None:
    words = [w for w in re.findall(r"[^\W\d_]+(?:-[^\W\d_]+)*", name) if len(w) > 1]
    return (words[0], words[-1]) if len(words) >= 2 else None


# --- fetching --------------------------------------------------------------------------------------------------------


async def fetch(
    client: httpx.AsyncClient,
    *,
    openalex_id: str | None,
    orcid: str | None,
    name: str | None,
    institutions: list[str],
) -> tuple[Outputs, list[str]]:
    """The outputs section, and warnings for the parts that could not be reached (the rest is kept)."""
    warnings: list[str] = []

    async def types() -> list[dict[str, Any]]:
        _, data = await _get_json(client, f"{OPENALEX_BASE_URL}/works", params=_openalex_params({
            "filter": f"author.id:{openalex_id}", "group_by": "type",
        }))
        return _dicts((data or {}).get("group_by"))

    async def openalex_objects() -> list[dict[str, Any]]:
        _, data = await _get_json(client, f"{OPENALEX_BASE_URL}/works", params=_openalex_params({
            "filter": f"author.id:{openalex_id},type:dataset|software", "per-page": 50,
            "select": "id,display_name,type,publication_year,doi,primary_location,cited_by_count",
        }))
        return _dicts((data or {}).get("results"))

    async def datacite() -> list[dict[str, Any]]:
        _, data = await _get_json(client, DATACITE_URL, params={
            "query": f'creators.nameIdentifiers.nameIdentifier:"https://orcid.org/{orcid}"',
            "resource-type-id": "dataset,software", "page[size]": 100,
            "fields[dois]": "titles,types,publisher,publicationYear,url,doi,citationCount,viewCount,downloadCount",
        })
        return _dicts((data or {}).get("data"))

    parts = _name_parts(name or "")
    places = [i for i in dict.fromkeys(i.strip() for i in institutions if i and i.strip())]

    async def trials() -> list[dict[str, Any]]:
        first, last = parts  # type: ignore[misc]
        _, data = await _get_json(client, CLINICAL_TRIALS_URL, params={
            "query.term": f'AREA[OverallOfficialName]"{last}" AND AREA[OverallOfficialName]"{first}"',
            "fields": "NCTId,BriefTitle,OverallStatus,StartDate,OverallOfficial,LeadSponsorName",
            "pageSize": 100,
        })
        return _dicts((data or {}).get("studies"))

    async def nothing() -> list[dict[str, Any]]:
        return []

    jobs = {
        "types": types() if openalex_id else nothing(),
        "openalex": openalex_objects() if openalex_id else nothing(),
        "datacite": datacite() if orcid else nothing(),
        "trials": trials() if parts and places else nothing(),
    }
    results = dict(zip(jobs, await asyncio.gather(*jobs.values(), return_exceptions=True)))
    failed: set[str] = set()
    labels = {"types": "Output types", "openalex": "Datasets", "datacite": "Data repositories", "trials": "Clinical trials"}
    for key, value in results.items():
        if isinstance(value, BaseException):
            if not isinstance(value, (AuthorLookupError, httpx.HTTPError, ValueError)):
                raise value
            logger.warning("outputs part %s failed: %s", key, value)
            warnings.append(f"{labels[key]} could not be reached this time.")
            failed.add(key)
            results[key] = []
    trials_failed = "trials" in failed

    datasets, software = merge_objects([
        *[o for o in map(_from_openalex, results["openalex"]) if o],
        *[o for o in map(_from_datacite, results["datacite"]) if o],
    ])
    outputs = Outputs(
        types=summarise_types(results["types"]),
        datasets=datasets,
        software=software,
        trials=matching_trials(results["trials"], name or "", places) if parts and places else [],
        trials_checked=bool(parts and places) and not trials_failed,
    )
    return outputs, warnings
