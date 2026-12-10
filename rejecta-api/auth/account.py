"""Who owns an author or professor request: a Rejecta user, or one ChemLabFlow user.

Partner tokens are accepted on these routes when the caller sends
``X-External-User`` (the ChemLabFlow user id). Profiles are stored under an id
derived from the partner client and that user, so one ChemLabFlow account
cannot see another's records, and the ids do not collide with Rejecta accounts.
"""

import uuid
from datetime import datetime, timezone

from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials

from auth.dependencies import CurrentUser, _bearer, get_current_user
from auth.errors import unauthorized
from auth.subject import _partner_subject
from auth.tokens import PARTNER_HEADER_TYP, token_header_typ

EXTERNAL_USER_HEADER = "x-external-user"


async def get_account(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> CurrentUser:
    if credentials is not None and token_header_typ(credentials.credentials) == PARTNER_HEADER_TYP:
        return await _partner_account(request, credentials.credentials)
    return await get_current_user(credentials)


async def _partner_account(request: Request, token: str) -> CurrentUser:
    subject = await _partner_subject(token)
    raw = (request.headers.get(EXTERNAL_USER_HEADER) or "").strip()
    try:
        external = uuid.UUID(raw)
    except ValueError:
        raise unauthorized("missing_user", "This partner call needs the ChemLabFlow user id.") from None
    owner = uuid.uuid5(subject.id, str(external))
    return CurrentUser(
        id=owner,
        email="",
        full_name=subject.label,
        role="user",
        status="active",
        plan_id=subject.plan_id,
        token_version=0,
        mfa_enabled=False,
        created_at=datetime.now(timezone.utc),
        aal=1,
        session_id=owner,
    )
