"""Who owns an author or professor request: a Rejecta user, or one ChemLabFlow user.

Two ChemLabFlow paths are accepted, and neither can see another account's profiles:

* A partner token plus ``X-External-User`` (the proxy). The owner id uses the
  same ChemLabFlow namespace as the browser session path.
* The ChemLabFlow session itself, sent by the browser. Supabase confirms the
  session; the owner id is derived from that user.

Both ids are namespaced so they do not collide with Rejecta accounts.
"""

import uuid
from datetime import datetime, timezone

import httpx
import jwt
from fastapi import Depends, Request
from fastapi.security import HTTPAuthorizationCredentials

from auth.dependencies import CurrentUser, _bearer, get_current_user
from auth.errors import service_unavailable, unauthorized
from auth.subject import _partner_subject
from auth.tokens import PARTNER_HEADER_TYP, token_header_typ
from config import settings

EXTERNAL_USER_HEADER = "x-external-user"
# Stable namespace so a ChemLabFlow user id never matches a Rejecta account id.
CLF_NAMESPACE = uuid.UUID("8f3c2a91-6d4e-4b70-9a15-2c7e5b0d4f63")
CLF_PROJECT_REF = "ekjtomxiuegfncyeumrp"
CLF_ISSUER = "https://ekjtomxiuegfncyeumrp.supabase.co/auth/v1"


async def get_account(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer),
) -> CurrentUser:
    if credentials is None:
        return await get_current_user(credentials)
    token = credentials.credentials
    if token_header_typ(token) == PARTNER_HEADER_TYP:
        return await _partner_account(request, token)
    if _is_chemflow_session(token):
        return await _chemflow_account(token)
    return await get_current_user(credentials)


async def _partner_account(request: Request, token: str) -> CurrentUser:
    subject = await _partner_subject(token)
    raw = (request.headers.get(EXTERNAL_USER_HEADER) or "").strip()
    try:
        external = uuid.UUID(raw)
    except ValueError:
        raise unauthorized("missing_user", "This partner call needs the ChemLabFlow user id.") from None
    # Same namespace as the ChemLabFlow browser session path, so a profile
    # created in ChemLabFlow is visible when the proxy / org-professor edge
    # calls Rejecta with X-External-User.
    owner = uuid.uuid5(CLF_NAMESPACE, str(external))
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


def _is_chemflow_session(token: str) -> bool:
    """True when the unverified claims are a ChemLabFlow Supabase session.

    The signature is not trusted here. ``_chemflow_account`` asks Supabase.
    """
    try:
        claims = jwt.decode(token, options={"verify_signature": False})
    except jwt.PyJWTError:
        return False
    issuer = claims.get("iss")
    # Older project keys say iss=supabase. Signed-in sessions say the auth URL.
    if issuer == CLF_ISSUER:
        return True
    return issuer == "supabase" and claims.get("ref") == CLF_PROJECT_REF


async def _chemflow_account(token: str) -> CurrentUser:
    if not settings.CLF_SUPABASE_ANON_KEY.strip():
        raise service_unavailable()
    url = f"{settings.CLF_SUPABASE_URL.rstrip('/')}/auth/v1/user"
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(
                url,
                headers={"Authorization": f"Bearer {token}", "apikey": settings.CLF_SUPABASE_ANON_KEY},
            )
    except httpx.HTTPError as exc:
        raise service_unavailable() from exc
    if response.status_code != 200:
        raise unauthorized("invalid_token", "Sign in to ChemLabFlow to continue.")
    user = response.json()
    try:
        user_id = uuid.UUID(str(user.get("id")))
    except ValueError:
        raise unauthorized("invalid_token", "Sign in to ChemLabFlow to continue.") from None
    email = user.get("email") if isinstance(user.get("email"), str) else ""
    metadata = user.get("user_metadata") if isinstance(user.get("user_metadata"), dict) else {}
    full_name = metadata.get("full_name") if isinstance(metadata.get("full_name"), str) else email
    owner = uuid.uuid5(CLF_NAMESPACE, str(user_id))
    return CurrentUser(
        id=owner,
        email=email,
        full_name=full_name or email,
        role="user",
        status="active",
        plan_id=uuid.UUID(int=0),
        token_version=0,
        mfa_enabled=False,
        created_at=datetime.now(timezone.utc),
        aal=1,
        session_id=owner,
    )
