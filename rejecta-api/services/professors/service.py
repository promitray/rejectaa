"""Professor profiles: identify a researcher, save their record for one account, and refresh it.

How the researcher is identified (``identified_by``):

* ``orcid``: the ORCID gives the OpenAlex record directly (the Author Analysis code). No list to pick from.
* ``scholar``: the Google Scholar id gives the Scholar record (through SerpApi). The OpenAlex record is linked
  automatically only when exactly one OpenAlex author fits the Scholar name and the institution.
* ``both``: both records are fetched; if their names do not look like one person, the user must confirm.
* ``chosen``: neither id was given; the user picked their OpenAlex record from a list of candidates found by
  name and university (``search_candidates``). Nothing is saved before that choice.

The name the user typed is compared with the record's name. A mismatch is not an error, but nothing is saved
until the user confirms it (``accept_name_mismatch``), because it usually means a wrong id.

An ORCID proves which researcher the data belongs to, not that the signed-in user is that researcher. A
profile is only ever shown to the account that created it, and the data is public, so this is acceptable.
"""

from __future__ import annotations

import asyncio
import logging
import re
import uuid
from datetime import datetime, timedelta
from typing import Any, Literal

import httpx
from pydantic import BaseModel

from config import settings
from db.pool import get_pool
from services import authors, scholar
from services.authors import AuthorLookupError, AuthorProfile
from services.professors import email_domain, openalex_search, research, store
from services.professors.research import ResearchInsights
from services.professors.names import NameCheck, compare_names
from services.scholar import SCHOLAR_ID_RE, ScholarError, ScholarProfile

logger = logging.getLogger("rejecta.professors")

MANUAL_REFRESH_INTERVAL_SECONDS = 86_400.0  # "Refresh now": once a day, to spare the SerpApi quota

SCHOLAR_OFF_WARNING = "Google Scholar figures will appear once Scholar lookups are switched on."
NO_OPENALEX_MATCH_WARNING = (
    "No single OpenAlex record clearly matched this Google Scholar profile, so only Scholar figures are shown."
)


class ProfessorError(Exception):
    def __init__(self, status: int, code: str, message: str, extra: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.status, self.code, self.message, self.extra = status, code, message, extra or {}


# --- API models ---------------------------------------------------------------------


class ProfessorSummary(BaseModel):
    id: uuid.UUID
    typed_name: str
    university: str
    orcid: str | None
    scholar_id: str | None
    openalex_id: str | None
    identified_by: Literal["orcid", "scholar", "both", "chosen"]
    name_check: NameCheck
    record_name: str | None  # the name on the ORCID / OpenAlex / Scholar record
    institution: str | None
    works_count: int | None
    cited_by_count: int | None
    h_index: int | None
    refreshed_at: datetime
    created_at: datetime


class ProfessorChanges(BaseModel):
    """What changed since the previous snapshot. A field is None when a source had no figure to compare."""

    since: datetime
    new_works: int | None = None
    new_citations: int | None = None  # OpenAlex
    h_index_change: int | None = None  # OpenAlex
    scholar_new_citations: int | None = None
    scholar_h_index_change: int | None = None
    new_work_ids: list[str] = []


class ProfessorDetail(ProfessorSummary):
    manual_refresh_at: datetime | None
    next_manual_refresh_at: datetime | None  # None: "Refresh now" is available
    openalex: AuthorProfile | None
    scholar: ScholarProfile | None
    changes: ProfessorChanges | None = None
    warnings: list[str] = []  # for this response only: a source that could not be used
    # About, interests, collaborations, impact, achievements and coverage, each with its sources (shown behind an "i").
    research: ResearchInsights | None = None
    research_refreshed_at: datetime | None = None


# --- helpers -----------------------------------------------------------------------


def _openalex(row: store.StoredProfile) -> AuthorProfile | None:
    return AuthorProfile.model_validate(row.openalex_data) if row.openalex_data else None


def _scholar(row: store.StoredProfile) -> ScholarProfile | None:
    return ScholarProfile.model_validate(row.scholar_data) if row.scholar_data else None


def _summary_fields(row: store.StoredProfile) -> dict[str, Any]:
    openalex, scholar_profile = _openalex(row), _scholar(row)
    return {
        "id": row.id,
        "typed_name": row.typed_name,
        "university": row.university,
        "orcid": row.orcid,
        "scholar_id": row.scholar_id,
        "openalex_id": row.openalex_id,
        "identified_by": row.identified_by,
        "name_check": row.name_check,
        "record_name": (openalex.name if openalex else None) or (scholar_profile.name if scholar_profile else None),
        "institution": (openalex.institution if openalex else None)
        or (scholar_profile.affiliation if scholar_profile else None),
        "works_count": openalex.works_count if openalex else None,
        "cited_by_count": openalex.cited_by_count
        if openalex
        else (scholar_profile.citations if scholar_profile else None),
        "h_index": openalex.h_index if openalex else (scholar_profile.h_index if scholar_profile else None),
        "refreshed_at": row.refreshed_at,
        "created_at": row.created_at,
    }


def summary(row: store.StoredProfile) -> ProfessorSummary:
    return ProfessorSummary(**_summary_fields(row))


def _gain(newer: int | None, older: int | None) -> int | None:
    """Growth, never negative (a source sometimes drops or merges records)."""
    return None if newer is None or older is None else max(0, newer - older)


def _diff(newer: int | None, older: int | None) -> int | None:
    return None if newer is None or older is None else newer - older


def changes_between(newer: store.Snapshot, older: store.Snapshot) -> ProfessorChanges:
    assert older.taken_at is not None
    old_ids = set(older.work_ids)
    new_ids = [work_id for work_id in newer.work_ids if work_id not in old_ids] if older.work_ids else []
    return ProfessorChanges(
        since=older.taken_at,
        new_works=_gain(newer.works_count, older.works_count),
        new_citations=_gain(newer.cited_by_count, older.cited_by_count),
        h_index_change=_diff(newer.h_index, older.h_index),
        scholar_new_citations=_gain(newer.scholar_citations, older.scholar_citations),
        scholar_h_index_change=_diff(newer.scholar_h_index, older.scholar_h_index),
        new_work_ids=new_ids[:50],
    )


def _research(row: store.StoredProfile) -> ResearchInsights | None:
    if not row.research_data:
        return None
    try:
        return ResearchInsights.model_validate(row.research_data)
    except ValueError:  # stored by an older version: rebuilt at the next refresh
        logger.warning("professor id=%s research data could not be read", row.id)
        return None


async def update_research(row: store.StoredProfile, warnings: list[str]) -> store.StoredProfile:
    """Build the research sections from ORCID and OpenAlex and store them. Best effort: never fails the caller.

    When a source cannot be reached and earlier sections exist, the earlier sections are kept (with a warning)
    instead of being replaced by emptier ones.
    """
    openalex = _openalex(row)
    orcid = row.orcid or (openalex.orcid if openalex and openalex.orcid else None)
    try:
        async with _openalex_client() as client:
            insights = await research.build(
                client,
                orcid=orcid,
                openalex_id=row.openalex_id,
                last_seen_institution=openalex.institution if openalex else None,
                openalex_works_count=openalex.works_count if openalex else None,
                scholar=_scholar(row),
                scholar_id=row.scholar_id,
                name=(openalex.name if openalex else None) or (_scholar(row).name if _scholar(row) else None) or row.typed_name,
                university=row.university or None,
            )
    except Exception:  # noqa: BLE001 - the profile itself is saved; these sections come next time
        logger.warning("professor id=%s research sections failed", row.id, exc_info=True)
        warnings.append("Some profile sections could not be updated this time.")
        return row
    if insights.warnings and row.research_data:
        warnings.extend(insights.warnings)
        return row
    warnings.extend(insights.notices)
    research.carry_first_seen(insights, row.research_data)
    async with get_pool().acquire() as conn:
        updated = await store.save_research(conn, row.id, insights.model_dump(mode="json"))
    return updated or row


def detail(row: store.StoredProfile, snapshots: list[store.Snapshot], warnings: list[str] | None = None) -> ProfessorDetail:
    next_manual = None
    if row.manual_refresh_at is not None:
        next_manual = row.manual_refresh_at + timedelta(seconds=MANUAL_REFRESH_INTERVAL_SECONDS)
        if next_manual <= datetime.now(next_manual.tzinfo):
            next_manual = None
    return ProfessorDetail(
        **_summary_fields(row),
        manual_refresh_at=row.manual_refresh_at,
        next_manual_refresh_at=next_manual,
        openalex=_openalex(row),
        scholar=_scholar(row),
        changes=changes_between(snapshots[0], snapshots[1]) if len(snapshots) >= 2 else None,
        warnings=warnings or [],
        research=_research(row),
        research_refreshed_at=row.research_refreshed_at,
    )


def snapshot_of(openalex: AuthorProfile | None, scholar_profile: ScholarProfile | None) -> store.Snapshot:
    return store.Snapshot(
        works_count=openalex.works_count if openalex else None,
        cited_by_count=openalex.cited_by_count if openalex else None,
        h_index=openalex.h_index if openalex else None,
        i10_index=openalex.i10_index if openalex else None,
        scholar_citations=scholar_profile.citations if scholar_profile else None,
        scholar_h_index=scholar_profile.h_index if scholar_profile else None,
        scholar_i10_index=scholar_profile.i10_index if scholar_profile else None,
        work_ids=[work.id for work in openalex.works] if openalex else [],
    )


def _openalex_down() -> ProfessorError:
    return ProfessorError(
        502, "author_source_unavailable", "ORCID or OpenAlex could not be reached. Please try again in a moment."
    )


async def _openalex_by_orcid(orcid: str, *, force_live: bool) -> AuthorProfile:
    try:
        result = await authors.get_author_profile(orcid, force_live=force_live)
    except AuthorLookupError as exc:
        logger.warning("professor orcid=%s lookup failed: %s", orcid, exc)
        raise _openalex_down() from exc
    if not result.found or result.profile is None:
        raise ProfessorError(404, "orcid_not_found", "No researcher with this ORCID was found. Check the number.")
    return result.profile


def _openalex_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=authors.REQUEST_TIMEOUT, headers={"User-Agent": authors.USER_AGENT}, follow_redirects=True
    )


async def _openalex_by_id(openalex_id: str) -> AuthorProfile | None:
    try:
        async with _openalex_client() as client:
            return await authors.fetch_profile_by_openalex_id(client, openalex_id)
    except AuthorLookupError as exc:
        logger.warning("professor openalex=%s lookup failed: %s", openalex_id, exc)
        raise _openalex_down() from exc


async def _scholar_by_id(scholar_id: str, *, force_live: bool) -> ScholarProfile:
    try:
        result = await scholar.get_scholar_profile(scholar_id, force_live=force_live)
    except ScholarError as exc:
        logger.warning("professor scholar=%s lookup failed: %s", scholar_id, exc)
        raise ProfessorError(
            502, "scholar_unavailable", "Google Scholar data could not be loaded right now. Please try again in a moment."
        ) from None
    if not result.found or result.profile is None:
        raise ProfessorError(404, "scholar_not_found", "No Google Scholar profile with this ID was found. Check the ID.")
    return result.profile


async def _link_openalex(
    scholar_profile: ScholarProfile, university: str, email_ror: str | None = None
) -> AuthorProfile | None:
    """The OpenAlex record for a Scholar profile, when exactly one clearly fits. Best effort."""
    try:
        async with _openalex_client() as client:
            candidates = await openalex_search.search_candidates(
                client, scholar_profile.name, university or scholar_profile.affiliation or "", email_ror
            )
            match = openalex_search.clear_match(candidates)
            if match is None:
                return None
            return await authors.fetch_profile_by_openalex_id(client, match.openalex_id)
    except AuthorLookupError:
        logger.warning("professor scholar=%s OpenAlex link failed", scholar_profile.scholar_id, exc_info=True)
        return None


async def _none() -> None:
    return None


OPENALEX_ID_RE = re.compile(r"^A\d{1,20}$")
CANDIDATES_SHOWN = 5


async def _email_ror(email: str | None) -> str | None:
    if not email:
        return None
    lookup = await email_domain.institution_for_email(email)
    return lookup.institution.ror_id if lookup.institution else None


async def search_candidates(
    name: str, university: str, email: str | None = None
) -> list[openalex_search.OpenAlexCandidate]:
    """Up to five OpenAlex researchers for a name and university, best match first (when no id is known).

    ``email``: the user's academic address; its institution (via ROR) ranks the researchers there first.
    """
    if len(name.strip()) < 2:
        raise ProfessorError(400, "name_required", "Enter the professor's name.")
    email_ror = await _email_ror(email)
    try:
        async with _openalex_client() as client:
            found = await openalex_search.search_candidates(client, name, university, email_ror)
    except AuthorLookupError as exc:
        raise _openalex_down() from exc
    # Records whose name does not fit at all are noise here.
    return [c for c in found if c.name_check != "mismatch"][:CANDIDATES_SHOWN]


# --- operations ----------------------------------------------------------------------


async def create(
    user_id: uuid.UUID,
    *,
    name: str,
    university: str,
    orcid: str | None,
    scholar_id: str | None,
    accept_name_mismatch: bool,
    openalex_id: str | None = None,
    email: str | None = None,
) -> ProfessorDetail:
    typed_name, university = name.strip(), university.strip()
    if not typed_name:
        raise ProfessorError(400, "name_required", "Enter the professor's name.")

    normalised = None
    if orcid and orcid.strip():
        normalised = authors.normalise_orcid(orcid)
        if normalised is None:
            raise ProfessorError(400, "invalid_orcid", "That is not a valid ORCID iD (expected 0000-0000-0000-0000).")
    sid = scholar_id.strip() if scholar_id and scholar_id.strip() else None
    if sid is not None and not SCHOLAR_ID_RE.match(sid):
        raise ProfessorError(400, "invalid_scholar_id", "That is not a valid Google Scholar ID.")
    chosen = openalex_id.strip() if openalex_id and openalex_id.strip() else None
    if chosen is not None:
        if normalised or sid:
            raise ProfessorError(400, "too_many_ids", "Choose a record from the list only when no ORCID or Scholar ID is given.")
        return await _create_chosen(user_id, typed_name, university, chosen, accept_name_mismatch)
    if normalised is None and sid is None:
        raise ProfessorError(400, "id_required", "Enter an ORCID iD or a Google Scholar ID, or choose your record from the list.")
    if normalised is None and not scholar.configured():
        raise ProfessorError(
            503, "scholar_unavailable", "Google Scholar lookups are not switched on yet. Use an ORCID iD instead."
        )

    warnings: list[str] = []
    use_scholar = sid is not None and scholar.configured()
    if sid is not None and not use_scholar:
        warnings.append(SCHOLAR_OFF_WARNING)
    # Both sources at once; SerpApi answers are cached, so a confirmation after a 409 is not a second search.
    openalex, scholar_profile = await asyncio.gather(
        _openalex_by_orcid(normalised, force_live=False) if normalised else _none(),
        _scholar_by_id(sid, force_live=False) if use_scholar else _none(),
    )

    record_name = openalex.name if openalex else (scholar_profile.name if scholar_profile else None)
    name_check = compare_names(typed_name, record_name)
    if not accept_name_mismatch:
        if openalex and scholar_profile and compare_names(scholar_profile.name, openalex.name) == "mismatch":
            raise ProfessorError(
                409,
                "ids_mismatch",
                f'The ORCID belongs to "{openalex.name}" and the Google Scholar profile to "{scholar_profile.name}". '
                "These look like two different people. Check both IDs, or confirm that they are the same person.",
                extra={"record_name": openalex.name, "scholar_name": scholar_profile.name},
            )
        if name_check == "mismatch":
            source = "ORCID" if openalex else "Google Scholar profile"
            raise ProfessorError(
                409,
                "name_mismatch",
                f'This {source} belongs to "{record_name}", which does not look like the name you typed. '
                "Check the ID, or confirm that this is the right person.",
                extra={
                    "record_name": record_name,
                    "institution": openalex.institution if openalex else scholar_profile.affiliation,
                    "scholar_name": scholar_profile.name if scholar_profile else None,
                },
            )

    if openalex is None and scholar_profile is not None:
        openalex = await _link_openalex(scholar_profile, university, await _email_ror(email))
        if openalex is None:
            warnings.append(NO_OPENALEX_MATCH_WARNING)

    identified_by = "both" if normalised and sid else ("orcid" if normalised else "scholar")
    return await _save_new(
        user_id, typed_name, university, normalised, sid, identified_by, name_check, openalex, scholar_profile, warnings
    )


async def _create_chosen(
    user_id: uuid.UUID, typed_name: str, university: str, openalex_id: str, accept_name_mismatch: bool
) -> ProfessorDetail:
    """The user picked their OpenAlex record from the candidates. The record is fetched again by its id."""
    if not OPENALEX_ID_RE.match(openalex_id):
        raise ProfessorError(400, "invalid_openalex_id", "That is not a valid OpenAlex author id.")
    openalex = await _openalex_by_id(openalex_id)
    if openalex is None:
        raise ProfessorError(404, "openalex_not_found", "This OpenAlex record no longer exists. Search again.")
    name_check = compare_names(typed_name, openalex.name)
    if name_check == "mismatch" and not accept_name_mismatch:
        raise ProfessorError(
            409,
            "name_mismatch",
            f'This record belongs to "{openalex.name}", which does not look like the name you typed. '
            "Choose another record, or confirm that this is the right person.",
            extra={"record_name": openalex.name, "institution": openalex.institution, "scholar_name": None},
        )
    return await _save_new(user_id, typed_name, university, None, None, "chosen", name_check, openalex, None, [])


async def _save_new(
    user_id: uuid.UUID,
    typed_name: str,
    university: str,
    orcid: str | None,
    scholar_id: str | None,
    identified_by: str,
    name_check: NameCheck,
    openalex: AuthorProfile | None,
    scholar_profile: ScholarProfile | None,
    warnings: list[str],
) -> ProfessorDetail:
    async with get_pool().acquire() as conn:
        try:
            row = await store.insert(
                conn,
                user_id=user_id,
                max_per_account=settings.PROFESSOR_MAX_PER_ACCOUNT,
                typed_name=typed_name[:200],
                university=university[:300],
                orcid=orcid,
                scholar_id=scholar_id,
                openalex_id=openalex.openalex_id if openalex else None,
                identified_by=identified_by,
                name_check=name_check,
                openalex_data=openalex.model_dump(mode="json") if openalex else None,
                scholar_data=scholar_profile.model_dump(mode="json") if scholar_profile else None,
            )
        except store.AlreadyFollowing as exc:
            raise ProfessorError(409, "already_added", "You have already added this researcher.") from exc
        except store.TooManyProfiles as exc:
            raise ProfessorError(
                409,
                "too_many_profiles",
                f"An account can hold up to {settings.PROFESSOR_MAX_PER_ACCOUNT} professor profiles. Delete one first.",
            ) from exc
        await store.add_snapshot(conn, row.id, snapshot_of(openalex, scholar_profile))
        logger.info(
            "professor profile created id=%s by=%s name_check=%s openalex=%s",
            row.id, identified_by, name_check, row.openalex_id is not None,
        )
    row = await update_research(row, warnings)
    async with get_pool().acquire() as conn:
        return detail(row, await store.snapshots(conn, row.id, limit=2), warnings)


async def link_openalex(user_id: uuid.UUID, profile_id: uuid.UUID, openalex_id: str) -> ProfessorDetail:
    """Attach an OpenAlex record the user chose to a profile that has none (a Scholar-only profile)."""
    if not OPENALEX_ID_RE.match(openalex_id.strip()):
        raise ProfessorError(400, "invalid_openalex_id", "That is not a valid OpenAlex author id.")
    async with get_pool().acquire() as conn:
        row = await store.get(conn, user_id, profile_id)
    if row is None:
        raise _not_found()
    if row.orcid or row.openalex_id:
        raise ProfessorError(409, "already_linked", "This profile already has an OpenAlex record.")
    openalex = await _openalex_by_id(openalex_id.strip())
    if openalex is None:
        raise ProfessorError(404, "openalex_not_found", "This OpenAlex record no longer exists. Search again.")
    async with get_pool().acquire() as conn:
        try:
            updated = await store.save_refresh(
                conn,
                row.id,
                openalex_id=openalex.openalex_id,
                openalex_data=openalex.model_dump(mode="json"),
                scholar_data=None,
                snapshot=snapshot_of(openalex, _scholar(row)),
            )
        except store.AlreadyFollowing as exc:
            raise ProfessorError(409, "already_added", "Another of your profiles already uses this OpenAlex record.") from exc
    if updated is None:
        raise _not_found()
    warnings: list[str] = []
    updated = await update_research(updated, warnings)
    async with get_pool().acquire() as conn:
        return detail(updated, await store.snapshots(conn, updated.id, limit=2), warnings)


async def list_profiles(user_id: uuid.UUID) -> list[ProfessorSummary]:
    async with get_pool().acquire() as conn:
        return [summary(row) for row in await store.list_for_user(conn, user_id)]


async def get_profile(user_id: uuid.UUID, profile_id: uuid.UUID) -> ProfessorDetail:
    async with get_pool().acquire() as conn:
        row = await store.get(conn, user_id, profile_id)
        if row is None:
            raise _not_found()
        return detail(row, await store.snapshots(conn, row.id, limit=2))


async def delete_profile(user_id: uuid.UUID, profile_id: uuid.UUID) -> None:
    async with get_pool().acquire() as conn:
        if not await store.delete(conn, user_id, profile_id):
            raise _not_found()


async def refresh_row(row: store.StoredProfile) -> tuple[store.StoredProfile | None, list[str]]:
    """Fetch the records again and store what arrived, with a snapshot.

    A source that fails keeps its previous data and adds a warning. Raises the first ProfessorError only when
    every source failed, so nothing new could be stored.
    """
    jobs: dict[str, Any] = {}
    if row.orcid:
        jobs["openalex"] = _openalex_by_orcid(row.orcid, force_live=True)
    elif row.openalex_id:
        jobs["openalex"] = _openalex_by_id(row.openalex_id)
    if row.scholar_id and scholar.configured():
        jobs["scholar"] = _scholar_by_id(row.scholar_id, force_live=True)

    results = dict(zip(jobs, await asyncio.gather(*jobs.values(), return_exceptions=True)))
    for value in results.values():
        if isinstance(value, BaseException) and not isinstance(value, ProfessorError):
            raise value
    errors = [value for value in results.values() if isinstance(value, ProfessorError)]
    if jobs and len(errors) == len(jobs):
        raise errors[0]

    warnings = []
    if row.scholar_id and not scholar.configured():
        warnings.append(SCHOLAR_OFF_WARNING)
    openalex = results.get("openalex")
    if not isinstance(openalex, AuthorProfile):
        if "openalex" in results:
            warnings.append("OpenAlex could not be updated this time; the earlier figures are shown.")
        openalex = None
    scholar_profile = results.get("scholar")
    if not isinstance(scholar_profile, ScholarProfile):
        if "scholar" in results:
            warnings.append("Google Scholar could not be updated this time; the earlier figures are shown.")
        scholar_profile = None

    async with get_pool().acquire() as conn:
        updated = await store.save_refresh(
            conn,
            row.id,
            openalex_id=openalex.openalex_id if openalex else None,
            openalex_data=openalex.model_dump(mode="json") if openalex else None,
            scholar_data=scholar_profile.model_dump(mode="json") if scholar_profile else None,
            snapshot=snapshot_of(openalex or _openalex(row), scholar_profile or _scholar(row)),
        )
    if updated is not None:
        updated = await update_research(updated, warnings)
    return updated, warnings


async def refresh_now(user_id: uuid.UUID, profile_id: uuid.UUID) -> ProfessorDetail:
    """The dashboard's "Refresh now": once a day per profile."""
    async with get_pool().acquire() as conn:
        row = await store.get(conn, user_id, profile_id)
        if row is None:
            raise _not_found()
        claimed, previous = await store.claim_manual_refresh(conn, user_id, profile_id, MANUAL_REFRESH_INTERVAL_SECONDS)
    if not claimed:
        raise ProfessorError(429, "refresh_limit", "This profile was already refreshed today. Try again tomorrow.")

    try:
        updated, warnings = await refresh_row(row)
    except ProfessorError:
        async with get_pool().acquire() as conn:
            await store.release_manual_refresh(conn, profile_id, previous)
        raise
    if updated is None:  # deleted meanwhile
        raise _not_found()
    async with get_pool().acquire() as conn:
        return detail(updated, await store.snapshots(conn, updated.id, limit=2), warnings)


async def link_scholar(
    user_id: uuid.UUID, profile_id: uuid.UUID, scholar_id: str, *, accept_name_mismatch: bool = False
) -> ProfessorDetail:
    """Add a Google Scholar ID to an existing profile, from the dashboard.

    The Scholar profile must look like the same person as the profile's record (or the typed name when there is no
    record); otherwise the user has to confirm, exactly as when both ids are given at setup.
    """
    sid = scholar_id.strip()
    if not SCHOLAR_ID_RE.match(sid):
        raise ProfessorError(400, "invalid_scholar_id", "That is not a valid Google Scholar ID.")
    async with get_pool().acquire() as conn:
        row = await store.get(conn, user_id, profile_id)
    if row is None:
        raise _not_found()
    if row.scholar_id:
        raise ProfessorError(409, "already_linked", "This profile already has a Google Scholar ID.")
    if not scholar.configured():
        raise ProfessorError(503, "scholar_unavailable", "Google Scholar lookups are not switched on yet.")

    scholar_profile = await _scholar_by_id(sid, force_live=False)
    openalex = _openalex(row)
    own_name = (openalex.name if openalex else None) or row.typed_name
    if not accept_name_mismatch and compare_names(scholar_profile.name, own_name) == "mismatch":
        raise ProfessorError(
            409,
            "ids_mismatch",
            f'This Google Scholar profile belongs to "{scholar_profile.name}", but this profile is "{own_name}". '
            "These look like two different people. Check the ID, or confirm that they are the same person.",
            extra={"record_name": own_name, "scholar_name": scholar_profile.name},
        )
    async with get_pool().acquire() as conn:
        try:
            updated = await store.link_scholar(
                conn,
                row.id,
                scholar_id=sid,
                scholar_data=scholar_profile.model_dump(mode="json"),
                snapshot=snapshot_of(openalex, scholar_profile),
            )
        except store.AlreadyFollowing as exc:
            raise ProfessorError(409, "already_added", "Another of your profiles already uses this Google Scholar ID.") from exc
    if updated is None:  # linked or deleted meanwhile
        raise ProfessorError(409, "already_linked", "This profile already has a Google Scholar ID.")
    logger.info("professor profile id=%s scholar linked", row.id)
    warnings: list[str] = []
    updated = await update_research(updated, warnings)
    async with get_pool().acquire() as conn:
        return detail(updated, await store.snapshots(conn, updated.id, limit=2), warnings)


def _not_found() -> ProfessorError:
    return ProfessorError(404, "profile_not_found", "This professor profile does not exist.")
