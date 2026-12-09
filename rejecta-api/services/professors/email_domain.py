"""The university behind an academic email address, from its domain, through ROR (https://ror.org, free, public).

``in.tum.de`` -> ``tum.de`` -> Technical University of Munich. Works for .edu, .ac.<cc>, .edu.<cc>, and universities
on plain country domains (``uni-heidelberg.de``, ``utoronto.ca``). Personal mail providers (gmail.com, gmx.de, ...)
are skipped without any request.

Only the domain is sent to ROR, never the address. The result only helps to find the right researcher (it fills the
university field and ranks candidates); it never decides on its own, because a professor who moved keeps an old address
for a while.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Any

import httpx
from pydantic import BaseModel

logger = logging.getLogger("rejecta.professors.email")

ROR_URL = "https://api.ror.org/v2/organizations"
REQUEST_TIMEOUT = 10.0
CACHE_SECONDS = 7 * 86_400.0
MAX_CACHED = 2000
# An organisation of these kinds can be someone's employer. Not "facility" or "funder" alone: a shared domain such as
# mpg.de returns a single centre, which would be the wrong institution for most addresses there.
EMPLOYER_TYPES = {"education", "healthcare", "nonprofit", "government", "company", "archive"}

PERSONAL_DOMAINS = {
    "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com",
    "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "zoho.com", "mail.com", "yandex.com", "yandex.ru",
    "qq.com", "163.com", "126.com", "sina.com", "rediffmail.com", "gmx.de", "gmx.net", "gmx.com", "gmx.at", "gmx.ch",
    "web.de", "t-online.de", "freenet.de", "posteo.de", "mailbox.org", "arcor.de", "online.de", "yahoo.com",
    "yahoo.co.in", "yahoo.co.uk", "yahoo.de", "hotmail.de", "outlook.de", "hotmail.co.uk", "libero.it", "orange.fr",
    "free.fr", "laposte.net", "naver.com", "daum.net", "seznam.cz", "wp.pl", "o2.pl", "interia.pl", "fastmail.com",
}
# Second-level labels under a country code that are not an institution by themselves: ac.in, edu.au, co.uk, ...
_GENERIC_SECOND_LEVEL = {"ac", "edu", "co", "com", "org", "net", "gov", "res", "sch", "gob", "gv", "or", "ne", "go"}
_DOMAIN_RE = re.compile(r"^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$")


class EmailInstitution(BaseModel):
    domain: str  # the domain ROR knew, e.g. "tum.de" for an address at in.tum.de
    name: str
    ror_id: str
    country: str | None = None
    names: list[str] = []  # every name ROR has (labels in other languages, aliases, acronyms), for matching


class EmailLookup(BaseModel):
    domain: str | None  # None: not an email address
    personal: bool  # a personal mail provider: nothing to look up
    institution: EmailInstitution | None = None


def domain_of(email: str) -> str | None:
    """``Name@CS.Stanford.EDU`` -> ``cs.stanford.edu``. None when it is not an email address."""
    text = email.strip().lower()
    if text.count("@") != 1:
        return None
    domain = text.rsplit("@", 1)[1].strip(".")
    return domain if _DOMAIN_RE.match(domain) else None


def is_personal(domain: str) -> bool:
    return domain in PERSONAL_DOMAINS or domain.split(".")[0] in {"yahoo", "hotmail", "outlook", "gmx", "yandex"}


def domains_to_try(domain: str) -> list[str]:
    """The domain, then its parents down to the registrable one: ``a.cs.ox.ac.uk`` -> ... -> ``ox.ac.uk``."""
    labels = domain.split(".")
    # ox.ac.uk, iisc.ac.in, unimelb.edu.au keep three labels; tum.de, mit.edu, utoronto.ca keep two.
    minimum = 3 if len(labels) >= 3 and len(labels[-1]) == 2 and labels[-2] in _GENERIC_SECOND_LEVEL else 2
    return [".".join(labels[i:]) for i in range(0, len(labels) - minimum + 1)]


def _pick(items: list[dict[str, Any]], domain: str) -> EmailInstitution | None:
    """The organisation whose own domain this is: an employer kind, preferring a top-level one (no parent)."""
    fitting = [
        item
        for item in items
        if domain in [str(d).lower() for d in item.get("domains") or []]
        and EMPLOYER_TYPES & set(item.get("types") or [])
    ]
    if not fitting:
        return None
    fitting.sort(key=lambda item: (
        any(r.get("type") == "parent" for r in item.get("relationships") or []),
        "education" not in (item.get("types") or []),
    ))
    item = fitting[0]
    names = [str(n.get("value")) for n in item.get("names") or [] if isinstance(n, dict) and n.get("value")]
    display = next(
        (str(n["value"]) for n in item.get("names") or [] if "ror_display" in (n.get("types") or [])),
        names[0] if names else None,
    )
    if not display:
        return None
    country = None
    for location in item.get("locations") or []:
        details = location.get("geonames_details") if isinstance(location, dict) else None
        if isinstance(details, dict) and details.get("country_name"):
            country = str(details["country_name"])
            break
    return EmailInstitution(
        domain=domain, name=display, ror_id=str(item.get("id") or ""), country=country, names=list(dict.fromkeys(names))[:20]
    )


_cache: dict[str, tuple[float, EmailInstitution | None]] = {}


def clear_cache() -> None:
    _cache.clear()


async def _ror(client: httpx.AsyncClient, domain: str) -> EmailInstitution | None:
    cached = _cache.get(domain)
    if cached and cached[0] > time.monotonic():
        return cached[1]
    response = await client.get(ROR_URL, params={"query.advanced": f"domains:{domain}"})
    response.raise_for_status()
    data = response.json()
    found = _pick([i for i in (data.get("items") or []) if isinstance(i, dict)], domain) if isinstance(data, dict) else None
    if len(_cache) >= MAX_CACHED:
        _cache.pop(next(iter(_cache)))
    _cache[domain] = (time.monotonic() + CACHE_SECONDS, found)
    return found


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=REQUEST_TIMEOUT, headers={"User-Agent": "Rejecta/1.0"})


async def institution_for_email(email: str | None) -> EmailLookup:
    """Best effort: ROR being down gives "no institution", never an error."""
    domain = domain_of(email or "")
    if domain is None:
        return EmailLookup(domain=None, personal=False)
    if is_personal(domain):
        return EmailLookup(domain=domain, personal=True)
    try:
        async with _client() as client:
            for candidate in domains_to_try(domain):
                found = await _ror(client, candidate)
                if found is not None:
                    return EmailLookup(domain=domain, personal=False, institution=found)
    except (httpx.HTTPError, ValueError):
        logger.warning("ROR lookup for domain %s failed", domain, exc_info=True)
    return EmailLookup(domain=domain, personal=False)
