"""Google Scholar figures through SerpApi. No network: SerpApi is a mock transport."""

import asyncio
import logging

import httpx
import pytest

from config import settings
from services import scholar

# the shape in SerpApi's documentation, with the h-index and i10-index rows of the same table
ANSWER = {
    "author": {"name": "A. Researcher", "affiliations": "Some University"},
    "cited_by": {
        "table": [{"citations": {"all": 420, "since_2021": 300}}, {"h_index": {"all": 9}}, {"i10_index": {"all": 8}}],
        "graph": [{"year": 2024, "citations": 100}, {"year": 2025, "citations": 140}, {"year": "bad"}],
    },
    "articles": [
        {"title": "Less cited", "year": "2020", "cited_by": {"value": 3}, "link": "https://scholar.google.com/a"},
        {"title": "Most cited", "year": "", "cited_by": {"value": 90}, "link": "javascript:alert(1)"},
        {"title": "Never cited", "year": "2025", "cited_by": {"value": None}},
    ],
    "serpapi_pagination": {"next": "https://serpapi.com/search.json?start=100"},
}


@pytest.fixture(autouse=True)
def with_key(monkeypatch):
    monkeypatch.setattr(settings, "SERPAPI_API_KEY", "secret-key-123")
    scholar.clear_cache()
    yield
    scholar.clear_cache()


def fetch(response: httpx.Response):
    async def go():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda _request: response)) as client:
            return await scholar.fetch_profile(client, "abcDEF123_-x")

    return asyncio.run(go())


def test_the_documented_answer_is_read():
    profile = fetch(httpx.Response(200, json=ANSWER))
    assert (profile.name, profile.affiliation) == ("A. Researcher", "Some University")
    assert (profile.citations, profile.h_index, profile.i10_index) == (420, 9, 8)
    assert [(p.year, p.citations) for p in profile.citations_per_year] == [(2024, 100), (2025, 140)]
    assert [a.title for a in profile.articles] == ["Most cited", "Less cited", "Never cited"]
    assert profile.articles[0].year is None and profile.articles[0].link is None
    assert profile.articles_listed == 3 and profile.more_articles


def test_a_figure_that_is_missing_stays_unknown():
    profile = fetch(httpx.Response(200, json={"author": {"name": "A"}, "cited_by": {"table": []}}))
    assert (profile.citations, profile.h_index, profile.i10_index) == (None, None, None)


def test_no_such_author():
    assert fetch(httpx.Response(200, json={"error": "Google Scholar Author hasn't returned any results for this query."})) is None


@pytest.mark.parametrize("response", [
    httpx.Response(401, json={"error": "Invalid API key"}),
    httpx.Response(429, json={"error": "Your account has run out of searches."}),
    httpx.Response(200, json={"error": "Something else went wrong"}),
    httpx.Response(502, text="<html>"),
])
def test_a_failure_is_not_reported_as_no_such_author(response):
    with pytest.raises(scholar.ScholarError) as caught:
        fetch(response)
    assert "secret-key-123" not in str(caught.value)


def test_without_a_key_nothing_is_called(monkeypatch):
    monkeypatch.setattr(settings, "SERPAPI_API_KEY", "")

    async def never(*_args):
        raise AssertionError("SerpApi must not be called")

    monkeypatch.setattr(scholar, "fetch_profile", never)
    result = asyncio.run(scholar.get_scholar_profile("abcDEF123_-x"))
    assert (result.available, result.found, result.profile) == (False, False, None)


def test_the_same_author_is_asked_for_once(monkeypatch):
    calls = []

    async def once(_client, scholar_id):
        calls.append(scholar_id)
        return scholar.parse_profile(scholar_id, ANSWER)

    monkeypatch.setattr(scholar, "fetch_profile", once)
    first = asyncio.run(scholar.get_scholar_profile("abcDEF123_-x"))
    second = asyncio.run(scholar.get_scholar_profile("abcDEF123_-x"))
    assert calls == ["abcDEF123_-x"] and first.found and second.found


def test_the_key_is_hidden_in_request_logs(caplog):
    with caplog.at_level(logging.INFO, logger="httpx"):
        fetch(httpx.Response(200, json=ANSWER))
    assert "serpapi.com" in caplog.text and "secret-key-123" not in caplog.text


def test_the_log_filter_masks_a_key_passed_as_an_argument():
    record = logging.LogRecord(
        "httpx", logging.INFO, __file__, 1, "HTTP Request: GET %s", ("https://x.test/s?api_key=secret-key-123&q=1",), None
    )
    scholar._HideApiKeys().filter(record)
    assert record.getMessage() == "HTTP Request: GET https://x.test/s?api_key=***&q=1"
