"""Google Scholar author figures, through SerpApi (https://serpapi.com/google-scholar-author-api).

Google Scholar has no official API and Rejecta does not read its pages itself. SerpApi is a paid third party with a
small free plan, so this is off until ``SERPAPI_API_KEY`` is set. One lookup is one SerpApi search (the 100 most
cited articles), and answers are kept in memory so the same author is not paid for twice.

Only the public Scholar id is sent to SerpApi.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Any

import httpx
from pydantic import BaseModel

from config import settings

logger = logging.getLogger("rejecta.scholar")

SERPAPI_URL = "https://serpapi.com/search.json"
REQUEST_TIMEOUT = 30.0
ARTICLES_PER_LOOKUP = 100  # SerpApi's maximum for one search
TOP_ARTICLES = 10
CACHE_SECONDS = 14 * 86_400.0
MAX_CACHED = 500

SCHOLAR_ID_RE = re.compile(r"^[A-Za-z0-9_-]{12}$")

_KEY_IN_URL = re.compile(r"(api_key=)[^&\s\"']+")


class _HideApiKeys(logging.Filter):
    """httpx logs every request URL, and SerpApi takes its key in the URL."""

    def filter(self, record: logging.LogRecord) -> bool:
        message = record.getMessage()
        if "api_key=" in message:
            record.msg, record.args = _KEY_IN_URL.sub(r"\1***", message), ()
        return True


logging.getLogger("httpx").addFilter(_HideApiKeys())


class ScholarError(Exception):
    """SerpApi could not be reached, refused the key, ran out of searches or answered with something else."""


class ScholarArticle(BaseModel):
    title: str
    year: int | None = None
    citations: int = 0
    publication: str | None = None
    link: str | None = None


class YearCitations(BaseModel):
    year: int
    citations: int


class CoAuthor(BaseModel):
    name: str
    affiliation: str | None = None
    scholar_id: str | None = None


class ScholarProfile(BaseModel):
    scholar_id: str
    name: str
    affiliation: str | None = None
    interests: list[str] = []
    co_authors: list[CoAuthor] = []
    # None means the answer did not carry the figure. It is not the same as zero.
    citations: int | None = None
    h_index: int | None = None
    i10_index: int | None = None
    citations_per_year: list[YearCitations] = []
    articles: list[ScholarArticle] = []
    articles_listed: int = 0
    more_articles: bool = False


class ScholarResponse(BaseModel):
    scholar_id: str
    available: bool  # False when no SerpApi key is configured
    found: bool
    profile: ScholarProfile | None = None


_cache: dict[str, tuple[float, ScholarProfile | None]] = {}


def clear_cache() -> None:
    _cache.clear()


def configured() -> bool:
    return bool(settings.SERPAPI_API_KEY.strip())


def _count(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def _text(value: Any) -> str | None:
    return value.strip() or None if isinstance(value, str) else None


def _dicts(value: Any) -> list[dict[str, Any]]:
    return [item for item in value if isinstance(item, dict)] if isinstance(value, list) else []


def _table_value(cited_by: dict[str, Any], name: str) -> int | None:
    """``cited_by.table`` is a list of one-entry objects: ``[{"citations": {"all": 10, ...}}, ...]``."""
    for row in _dicts(cited_by.get("table")):
        entry = row.get(name)
        if isinstance(entry, dict):
            return _count(entry.get("all"))
    return None


def parse_profile(scholar_id: str, data: dict[str, Any]) -> ScholarProfile | None:
    """None when the answer has no author in it."""
    author = data.get("author")
    if not isinstance(author, dict) or not _text(author.get("name")):
        return None
    cited_by = data.get("cited_by") if isinstance(data.get("cited_by"), dict) else {}

    per_year = []
    for point in _dicts(cited_by.get("graph")):
        year, citations = _count(point.get("year")), _count(point.get("citations"))
        if year is not None and citations is not None:
            per_year.append(YearCitations(year=year, citations=citations))

    articles = []
    for item in _dicts(data.get("articles")):
        title = _text(item.get("title"))
        if not title:
            continue
        year = str(item.get("year") or "")
        cited = item.get("cited_by")
        link = _text(item.get("link"))
        articles.append(
            ScholarArticle(
                title=title,
                year=int(year) if year.isdigit() else None,
                citations=(_count(cited.get("value")) if isinstance(cited, dict) else None) or 0,
                publication=_text(item.get("publication")),
                link=link if link and link.startswith("https://") else None,
            )
        )
    pagination = data.get("serpapi_pagination")
    interests = [t for t in (_text(i.get("title")) for i in _dicts(author.get("interests"))) if t][:12]
    co_authors = []
    for item in _dicts(data.get("co_authors"))[:20]:
        name = _text(item.get("name"))
        if name:
            other = _text(item.get("author_id"))
            co_authors.append(CoAuthor(
                name=name, affiliation=_text(item.get("affiliations")),
                scholar_id=other if other and SCHOLAR_ID_RE.match(other) else None,
            ))

    return ScholarProfile(
        scholar_id=scholar_id,
        name=_text(author.get("name")) or "",
        affiliation=_text(author.get("affiliations")),
        interests=interests,
        co_authors=co_authors,
        citations=_table_value(cited_by, "citations"),
        h_index=_table_value(cited_by, "h_index"),
        i10_index=_table_value(cited_by, "i10_index"),
        citations_per_year=per_year,
        articles=sorted(articles, key=lambda a: -a.citations)[:TOP_ARTICLES],
        articles_listed=len(articles),
        more_articles=isinstance(pagination, dict) and bool(pagination.get("next")),
    )


async def fetch_profile(client: httpx.AsyncClient, scholar_id: str) -> ScholarProfile | None:
    params = {
        "engine": "google_scholar_author",
        "author_id": scholar_id,
        "hl": "en",
        "num": ARTICLES_PER_LOOKUP,
        "api_key": settings.SERPAPI_API_KEY.strip(),
    }
    # The error messages below never carry the exception text: it can contain the URL, and with it the key.
    try:
        response = await client.get(SERPAPI_URL, params=params)
    except httpx.HTTPError as exc:
        raise ScholarError(type(exc).__name__) from None
    try:
        data = response.json()
    except ValueError:
        raise ScholarError(f"HTTP {response.status_code}, not JSON") from None
    if not isinstance(data, dict):
        raise ScholarError(f"HTTP {response.status_code}, unexpected answer")
    if response.status_code != 200:
        raise ScholarError(f"HTTP {response.status_code}")

    profile = parse_profile(scholar_id, data)
    if profile is None and data.get("error"):
        # SerpApi explains a search with no results in `error`; anything else there is a failure, not "no such author".
        if "any results" not in str(data["error"]):
            raise ScholarError("SerpApi returned an error")
    return profile


async def get_scholar_profile(scholar_id: str, *, force_live: bool = False) -> ScholarResponse:
    """``force_live`` skips the in-memory cache (a professor profile's refresh); the answer is still cached."""
    if not configured():
        return ScholarResponse(scholar_id=scholar_id, available=False, found=False)

    cached = None if force_live else _cache.get(scholar_id)
    if cached and cached[0] > time.monotonic():
        profile = cached[1]
    else:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT) as client:
            profile = await fetch_profile(client, scholar_id)
        if len(_cache) >= MAX_CACHED:
            _cache.pop(next(iter(_cache)))
        _cache[scholar_id] = (time.monotonic() + CACHE_SECONDS, profile)
        logger.info("scholar lookup id=%s found=%s", scholar_id, profile is not None)

    return ScholarResponse(scholar_id=scholar_id, available=True, found=profile is not None, profile=profile)
