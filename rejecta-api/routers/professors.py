"""Professor profiles: a saved publication record per researcher, visible only to the account that added it."""

import logging
import uuid
from collections.abc import AsyncIterator

import asyncpg
from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, Field

from auth import limits
from auth.dependencies import CurrentUser, get_current_user
from auth.errors import ApiError, too_many_requests
from db.pool import DatabaseUnavailableError, get_pool
from services.professors import service
from services.professors.email_domain import EmailLookup, institution_for_email
from services.professors.openalex_search import OpenAlexCandidate
from services.professors.service import ProfessorDetail, ProfessorError, ProfessorSummary

logger = logging.getLogger("rejecta.professors")

router = APIRouter(prefix="/professors", tags=["professors"])


class CreateProfessorRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    university: str = Field("", max_length=300)
    orcid: str | None = Field(None, max_length=80)
    scholar_id: str | None = Field(None, max_length=40)
    # When neither id is known: the OpenAlex author the user chose from GET /professors/candidates.
    openalex_id: str | None = Field(None, max_length=24)
    # The professor's academic email; only its domain is used, to find their university (never stored).
    email: str | None = Field(None, max_length=254)
    # The name on the record does not match the typed one and the user confirmed it is the right person.
    accept_name_mismatch: bool = False


async def _database() -> AsyncIterator[None]:
    try:
        get_pool()
    except DatabaseUnavailableError as exc:
        raise ApiError(503, "professors_unavailable", "Professor profiles need the database, which is not configured.") from exc
    try:
        yield
    except asyncpg.UndefinedTableError as exc:  # the code is deployed, migration 0011 is not
        logger.error("professor tables are missing: run 'alembic upgrade head' on this database")
        raise ApiError(
            503, "professors_unavailable", "Professor profiles are not set up on this server yet. Please try again later."
        ) from exc


def _api_error(exc: ProfessorError) -> ApiError:
    return ApiError(exc.status, exc.code, exc.message, extra=exc.extra)


def _rate_limit(current: CurrentUser) -> None:
    wait = limits.authors_per_user.hit(str(current.id))
    if wait:
        raise too_many_requests(wait, "Too many requests. Try again in a minute.")


@router.post("", response_model=ProfessorDetail, status_code=201, dependencies=[Depends(_database)])
async def create_professor(
    body: CreateProfessorRequest, current: CurrentUser = Depends(get_current_user)
) -> ProfessorDetail:
    """Identify the researcher by ORCID and save their record. A name mismatch answers 409 until confirmed."""
    _rate_limit(current)
    try:
        return await service.create(
            current.id,
            name=body.name,
            university=body.university,
            orcid=body.orcid,
            scholar_id=body.scholar_id,
            accept_name_mismatch=body.accept_name_mismatch,
            openalex_id=body.openalex_id,
            email=body.email,
        )
    except ProfessorError as exc:
        raise _api_error(exc) from None


class LinkOpenAlexRequest(BaseModel):
    openalex_id: str = Field(..., min_length=2, max_length=24)


@router.get("/candidates", response_model=list[OpenAlexCandidate], dependencies=[Depends(_database)])
async def professor_candidates(
    response: Response,
    name: str = Query(..., min_length=2, max_length=200),
    university: str = Query("", max_length=300),
    email: str = Query("", max_length=254),
    current: CurrentUser = Depends(get_current_user),
) -> list[OpenAlexCandidate]:
    """Researchers in OpenAlex for a name and university, for the user to choose from when no id is known."""
    _rate_limit(current)
    try:
        result = await service.search_candidates(name, university, email or None)
    except ProfessorError as exc:
        raise _api_error(exc) from None
    response.headers["Cache-Control"] = "private, max-age=300"
    return result


@router.get("/email-institution", response_model=EmailLookup)
async def email_institution(
    response: Response,
    email: str = Query("", max_length=254, description="Empty: the signed-in account's email"),
    current: CurrentUser = Depends(get_current_user),
) -> EmailLookup:
    """The university behind an academic email address (from its domain, through ROR), to fill in the setup form."""
    _rate_limit(current)
    response.headers["Cache-Control"] = "private, max-age=3600"
    return await institution_for_email(email or current.email)


@router.get("", response_model=list[ProfessorSummary], dependencies=[Depends(_database)])
async def list_professors(response: Response, current: CurrentUser = Depends(get_current_user)) -> list[ProfessorSummary]:
    response.headers["Cache-Control"] = "no-store"
    return await service.list_profiles(current.id)


@router.get("/{profile_id}", response_model=ProfessorDetail, dependencies=[Depends(_database)])
async def get_professor(
    profile_id: uuid.UUID, response: Response, current: CurrentUser = Depends(get_current_user)
) -> ProfessorDetail:
    response.headers["Cache-Control"] = "no-store"
    try:
        return await service.get_profile(current.id, profile_id)
    except ProfessorError as exc:
        raise _api_error(exc) from None


@router.post("/{profile_id}/refresh", response_model=ProfessorDetail, dependencies=[Depends(_database)])
async def refresh_professor(profile_id: uuid.UUID, current: CurrentUser = Depends(get_current_user)) -> ProfessorDetail:
    """Fetch the records again now. Once a day per profile."""
    _rate_limit(current)
    try:
        return await service.refresh_now(current.id, profile_id)
    except ProfessorError as exc:
        raise _api_error(exc) from None


@router.post("/{profile_id}/link-openalex", response_model=ProfessorDetail, dependencies=[Depends(_database)])
async def link_openalex(
    profile_id: uuid.UUID, body: LinkOpenAlexRequest, current: CurrentUser = Depends(get_current_user)
) -> ProfessorDetail:
    """Attach the OpenAlex record the user chose to a profile that has none (Google Scholar only)."""
    _rate_limit(current)
    try:
        return await service.link_openalex(current.id, profile_id, body.openalex_id)
    except ProfessorError as exc:
        raise _api_error(exc) from None


class LinkScholarRequest(BaseModel):
    scholar_id: str = Field(..., min_length=1, max_length=40)
    accept_name_mismatch: bool = False


@router.post("/{profile_id}/link-scholar", response_model=ProfessorDetail, dependencies=[Depends(_database)])
async def link_scholar(
    profile_id: uuid.UUID, body: LinkScholarRequest, current: CurrentUser = Depends(get_current_user)
) -> ProfessorDetail:
    """Add a Google Scholar ID to a profile that has none. Uses one SerpApi search."""
    _rate_limit(current)
    try:
        return await service.link_scholar(
            current.id, profile_id, body.scholar_id, accept_name_mismatch=body.accept_name_mismatch
        )
    except ProfessorError as exc:
        raise _api_error(exc) from None


@router.delete("/{profile_id}", status_code=204, dependencies=[Depends(_database)])
async def delete_professor(profile_id: uuid.UUID, current: CurrentUser = Depends(get_current_user)) -> Response:
    try:
        await service.delete_profile(current.id, profile_id)
    except ProfessorError as exc:
        raise _api_error(exc) from None
    return Response(status_code=204)
