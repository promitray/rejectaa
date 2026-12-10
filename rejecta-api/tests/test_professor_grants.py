"""Projects and grants of a professor profile, without the network."""

from datetime import date

import httpx
import pytest

from services import authors
from services.professors import grants

TODAY = date(2026, 12, 10)
ME = "A1"


def _person(aid: str | None, given: str, family: str) -> dict:
    return {"given_name": given, "family_name": family, "author": {"id": f"https://openalex.org/{aid}"} if aid else None}


def _award(gid: str, *, lead: str | None = None, investigators: list[tuple[str | None, str, str]] = (), title: str | None = "A project",
           number: str | None = "AB-123456", start: str | None = "2023-01-01", end: str | None = "2027-12-31",
           amount: float | None = 500000.0, currency: str | None = "EUR", funder: str = "European Research Council") -> dict:
    people = {aid: (given, family) for aid, given, family in investigators}
    return {
        "id": f"https://openalex.org/{gid}", "display_name": title, "description": "  Studies   catalysts. ",
        "funder_award_id": number, "funder": {"display_name": funder}, "funder_scheme": "Starting Grant",
        "funding_type": "research", "amount": amount, "currency": currency,
        "start_date": start, "end_date": end,
        "start_year": int(start[:4]) if start else None, "end_year": int(end[:4]) if end else None,
        "landing_page_url": f"https://funder.example/{gid}",
        "lead_investigator": {**_person(lead, *people.get(lead, ("Lea", "Lead"))), "institutions": [{"display_name": "TUM"}]} if lead else None,
        "co_lead_investigator": None,
        "investigators": [_person(aid, given, family) for aid, given, family in investigators],
        "funded_outputs_count": 12, "primary_topic": {"display_name": "Catalysis"},
    }


@pytest.mark.parametrize(
    ("start", "end", "expected"),
    [
        (date(2020, 1, 1), date(2027, 1, 1), "active"),
        (date(2020, 1, 1), date(2025, 1, 1), "completed"),
        (date(2027, 6, 1), date(2030, 1, 1), "upcoming"),
        (None, None, "unknown"),
    ],
)
def test_status(start: date | None, end: date | None, expected: str) -> None:
    assert grants.status_of(start, end, None, None, TODAY) == expected


def test_status_from_years_only() -> None:
    assert grants.status_of(None, None, 2018, 2021, TODAY) == "completed"
    assert grants.status_of(None, None, 2024, 2026, TODAY) == "active"  # runs to the end of 2026


def test_investigator_grant_states_the_role_colleagues_and_amount() -> None:
    award = _award("G1", lead=ME, investigators=[(ME, "Anita", "Rao"), ("A2", "Bo", "Li"), (None, "Eva", "Klein")])
    grant = grants.parse_award(award, author_id=ME, kind="investigator", own_papers=3, today=TODAY)
    assert grant.role == "lead" and grant.status == "active"
    assert grant.colleagues == ["Bo Li", "Eva Klein"]  # not the professor
    assert grant.amount == 500000.0 and grant.currency == "EUR"
    assert grant.summary == "Studies catalysts." and grant.lead_institution == "TUM" and grant.own_papers == 3
    assert grant.project_url == "https://funder.example/G1" and grant.topic == "Catalysis"

    co = grants.parse_award(_award("G2", lead="A2", investigators=[("A2", "Bo", "Li"), (ME, "Anita", "Rao")]),
                            author_id=ME, kind="investigator", own_papers=0, today=TODAY)
    assert co.role == "investigator" and co.colleagues == ["Bo Li"]


def test_acknowledged_grant_claims_no_role_and_no_amount() -> None:
    award = _award("G3", lead="A9", amount=8_449_326.0)  # a consortium total
    grant = grants.parse_award(award, author_id=ME, kind="acknowledged", own_papers=4, today=TODAY)
    assert grant.role == "not_stated" and grant.colleagues == []
    assert grant.amount is None and grant.currency is None
    assert grant.own_papers == 4


def test_a_grant_without_title_or_number_is_skipped() -> None:
    assert grants.parse_award(_award("G4", title=None, number=None), author_id=ME, kind="acknowledged", own_papers=1, today=TODAY) is None


def _orcid_funding(put: int, title: str, number: str | None, start: int, end: int | None) -> dict:
    return {"funding-summary": [{
        "put-code": put, "title": {"title": {"value": title}}, "type": "grant",
        "external-ids": {"external-id": [{"external-id-type": "grant_number", "external-id-value": number}] if number else []},
        "organization": {"name": "DFG"},
        "start-date": {"year": {"value": str(start)}}, "end-date": {"year": {"value": str(end)}} if end else None,
        "url": {"value": "https://gepris.example/1"},
    }]}


def test_orcid_grants() -> None:
    found = grants.orcid_grants([_orcid_funding(7, "Green hydrogen catalysts", "SFB 1234", 2021, 2024)], TODAY)
    assert found[0].id == "orcid:7" and found[0].kind == "self_reported" and found[0].role == "not_stated"
    assert found[0].award_number == "SFB 1234" and found[0].funder == "DFG" and found[0].status == "completed"


def test_index_grants_with_the_same_short_number_stay_apart() -> None:
    first = grants.parse_award(_award("G1", number="EMR/2016"), author_id=ME, kind="acknowledged", own_papers=1, today=TODAY)
    second = grants.parse_award(_award("G2", number="EMR/2016", title="Other"), author_id=ME, kind="acknowledged", own_papers=1, today=TODAY)
    assert [g.id for g in grants.merge([], [first, second], []).items] == ["G1", "G2"]


def test_merge_keeps_one_entry_per_grant_strongest_first() -> None:
    named = grants.parse_award(_award("G1", lead=ME, number="ERC-101"), author_id=ME, kind="investigator", own_papers=0, today=TODAY)
    same_acknowledged = grants.parse_award(_award("G1", lead=ME, number="ERC-101"), author_id=ME, kind="acknowledged", own_papers=5, today=TODAY)
    other = grants.parse_award(_award("G7", number="DFG-998877", title="Another project", start="2015-01-01", end="2019-01-01"),
                               author_id=ME, kind="acknowledged", own_papers=2, today=TODAY)
    orcid_same = grants.orcid_grants([_orcid_funding(1, "Different words", "ERC 101", 2023, 2027)], TODAY)
    merged = grants.merge([named], [same_acknowledged, other], orcid_same)
    assert [g.id for g in merged.items] == ["G1", "G7"]  # the ORCID copy of ERC-101 is the same grant
    assert merged.items[0].kind == "investigator" and merged.items[0].own_papers == 5  # papers counted from the copy
    assert (merged.active, merged.completed, merged.as_lead) == (1, 1, 1)
    assert merged.funders[0].funder == "European Research Council"


@pytest.fixture(autouse=True)
def _no_retry_sleep(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(authors, "RETRY_DELAY_SECONDS", 0)


@pytest.mark.asyncio
async def test_fetch_combines_named_and_acknowledged_awards() -> None:
    asked: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        flt = request.url.params.get("filter", "")
        asked.append(flt)
        if request.url.path.endswith("/awards") and flt.startswith("investigators.author.id:"):
            return httpx.Response(200, json={"results": [_award("G1", lead=ME, investigators=[(ME, "Anita", "Rao")])]})
        if request.url.path.endswith("/works"):
            return httpx.Response(200, json={"results": [
                {"id": "W1", "awards": [{"id": "https://openalex.org/G1"}, {"id": "https://openalex.org/G5"}]},
                {"id": "W2", "awards": [{"id": "https://openalex.org/G5"}]},
            ]})
        if request.url.path.endswith("/awards") and flt.startswith("id:"):
            return httpx.Response(200, json={"results": [_award("G5", lead="A9", title="DFG project", number="DFG-555", funder="Deutsche Forschungsgemeinschaft")]})
        return httpx.Response(404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        found = await grants.fetch(client, ME, [], TODAY)
    assert [(g.id, g.kind, g.own_papers) for g in found.items] == [("G1", "investigator", 1), ("G5", "acknowledged", 2)]
    assert "id:G5" in asked  # the named grant G1 is not fetched a second time
