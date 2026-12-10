"""Research sections of a professor profile, without the network: ORCID parsing, interests, co-authors, impact."""

from datetime import datetime, timezone

import httpx
import pytest

from services import authors
from services.professors import research
from services.professors.grants import Grant
from services.scholar import ScholarProfile

NOW = datetime(2026, 12, 10, tzinfo=timezone.utc)


def _date(year: int | None) -> dict | None:
    return {"year": {"value": str(year)}, "month": None, "day": None} if year else None


def _aff(key: str, org: str, *, role: str | None = None, dept: str | None = None, start: int | None = None, end: int | None = None) -> dict:
    return {
        "affiliation-group": [{
            "summaries": [{key: {
                "organization": {"name": org, "address": {"city": "Munich", "country": "DE"}},
                "role-title": role, "department-name": dept,
                "start-date": _date(start), "end-date": _date(end), "url": {"value": "https://example.org/page"},
            }}],
        }],
    }


def _merge(*sections: dict) -> dict:
    out = {"affiliation-group": []}
    for section in sections:
        out["affiliation-group"] += section["affiliation-group"]
    return out


ORCID_RECORD = {
    "person": {
        "biography": {"content": "  Works on   catalysis.  "},
        "keywords": {"keyword": [{"content": "catalysis"}, {"content": "green chemistry"}]},
        "researcher-urls": {"researcher-url": [
            {"url-name": "Lab page", "url": {"value": "https://lab.example.org"}},
            {"url-name": "Broken", "url": {"value": "javascript:alert(1)"}},
        ]},
    },
    "activities-summary": {
        "employments": _merge(
            _aff("employment-summary", "Technical University of Munich", role="Professor", dept="Chemistry", start=2018),
            _aff("employment-summary", "ETH Zurich", role="Postdoc", start=2014, end=2018),
        ),
        "educations": _aff("education-summary", "University of Oxford", role="PhD", start=2009, end=2014),
        "qualifications": {"affiliation-group": []},
        "distinctions": _aff("distinction-summary", "European Research Council", role="ERC Starting Grant", start=2020),
        "memberships": _aff("membership-summary", "Royal Society of Chemistry", role="Fellow", start=2019),
        "services": _aff("service-summary", "Journal of Catalysis", role="Associate Editor", start=2021),
        "invited-positions": {"affiliation-group": []},
        "fundings": {"group": [{"funding-summary": [{
            "title": {"title": {"value": "Green hydrogen catalysts"}}, "type": "grant",
            "organization": {"name": "DFG"}, "start-date": _date(2021), "end-date": _date(2024),
        }]}]},
        "peer-reviews": {"group": [{"peer-review-group": [{}, {}]}, {"peer-review-group": [{}]}]},
        "works": {"group": [{}, {}, {}]},
    },
}


def test_parse_orcid_record() -> None:
    about, achievements, keywords, works = research.parse_orcid_record(ORCID_RECORD)
    assert about.biography == "Works on catalysis."  # the researcher's own words, whitespace tidied
    assert [p.organization for p in about.current_positions] == ["Technical University of Munich"]
    assert about.current_positions[0].role == "Professor" and about.current_positions[0].department == "Chemistry"
    assert [p.organization for p in about.previous_positions] == ["ETH Zurich"]
    assert about.previous_positions[0].end_year == 2018 and not about.previous_positions[0].current
    assert about.education[0].organization == "University of Oxford"
    assert [w.url for w in about.websites] == ["https://lab.example.org"]  # not a javascript: link
    assert keywords == ["catalysis", "green chemistry"]
    assert achievements.distinctions[0].title == "ERC Starting Grant"
    assert achievements.services[0].role == "Associate Editor"
    assert achievements.memberships[0].organization == "Royal Society of Chemistry"
    assert achievements.fundings[0].title == "Green hydrogen catalysts" and achievements.fundings[0].organization == "DFG"
    assert achievements.peer_reviews == 3 and works == 3


def test_parse_orcid_record_tolerates_an_empty_record() -> None:
    about, achievements, keywords, works = research.parse_orcid_record({})
    assert about.biography is None and about.current_positions == [] and keywords == [] and works == 0
    assert achievements.peer_reviews == 0


def _work(wid: str, year: int, topic: str | None, coauthors: list[tuple[str, str, str]] = (), *, cites: int = 0,
          oa: bool = False, fwci: float | None = None, own_country: str = "DE") -> dict:
    authorships = [{
        "author": {"id": "https://openalex.org/A1", "display_name": "Anita Rao"},
        "institutions": [{"id": "https://openalex.org/I1", "display_name": "TUM", "country_code": "DE"}],
        "countries": [own_country],
    }]
    for aid, name, country in coauthors:
        authorships.append({
            "author": {"id": f"https://openalex.org/{aid}", "display_name": name},
            "institutions": [{"id": f"https://openalex.org/I{aid}", "display_name": f"{name} University", "country_code": country,
                              "ror": f"https://ror.org/{aid.lower()}"}],
            "countries": [country],
        })
    return {
        "id": f"https://openalex.org/{wid}", "display_name": f"Paper {wid}", "publication_year": year, "cited_by_count": cites,
        "doi": f"https://doi.org/10.1/{wid}", "open_access": {"is_oa": oa}, "fwci": fwci,
        "primary_topic": {"display_name": topic, "field": {"display_name": "Chemistry"}} if topic else None,
        "authorships": authorships, "primary_location": {"source": {"display_name": "J. Catal."}},
    }


def test_interests_find_the_leading_and_the_emerging_topics() -> None:
    works = [
        *[_work(f"W{i}", 2019 + i % 4, "Catalysis") for i in range(8)],  # 2019–2022
        _work("W20", 2025, "Hydrogen storage"), _work("W21", 2026, "Hydrogen storage"), _work("W22", 2026, "Hydrogen storage"),
        _work("W23", 2026, "Catalysis"), _work("W24", 2025, None),
    ]
    interests = research.summarise_interests(works, 2026)
    assert interests.topics[0].name == "Catalysis" and interests.topics[0].works == 9
    assert interests.fields[0].name == "Chemistry"
    assert interests.emerging == ["Hydrogen storage"]  # 3 of the 4 recent works, none before
    assert interests.years == [2021, 2022, 2023, 2024, 2025, 2026]
    series = {s.name: s.counts for s in interests.evolution}
    assert series["Hydrogen storage"] == [0, 0, 0, 0, 1, 2]
    assert interests.works_analysed == 13


def test_interests_without_topics() -> None:
    assert research.summarise_interests([_work("W1", 2026, None)], 2026).topics == []


def test_collaborations_count_coauthors_and_leave_out_the_own_institution() -> None:
    works = [
        _work("W1", 2024, "Catalysis", [("A2", "Bo Li", "CN"), ("A3", "Eva Klein", "DE")]),
        _work("W2", 2025, "Catalysis", [("A2", "Bo Li", "CN")]),
        _work("W3", 2026, "Catalysis", [("A3", "Eva Klein", "DE")]),
        _work("W4", 2026, "Catalysis"),  # alone
    ]
    collab = research.summarise_collaborations(works, "A1")
    assert [(c.name, c.joint_works, c.last_year) for c in collab.coauthors] == [("Eva Klein", 2, 2026), ("Bo Li", 2, 2025)]  # a tie: the more recent first
    assert "TUM" not in [i.name for i in collab.institutions]  # the professor's own institution
    assert collab.home_country == "DE"
    assert [c.country for c in collab.countries] == ["CN"]  # co-authors abroad only
    assert collab.international_share == 0.5  # W1 and W2 have a co-author outside DE


def test_impact() -> None:
    recent = [_work("W1", 2025, "Catalysis", cites=10, oa=True, fwci=2.0), _work("W2", 2024, "Sensors", cites=4, fwci=1.0)]
    cited = [_work("W9", 2015, "Catalysis", cites=500)]
    per_year = [{"year": y, "cited_by_count": c} for y, c in [(2020, 10), (2021, 20), (2022, 30), (2023, 40), (2024, 50), (2025, 60), (2026, 5)]]
    impact = research.summarise_impact(recent, cited, per_year, 2026)
    assert impact.recent_3y_citations == 150 and impact.previous_3y_citations == 60  # 2023–25 against 2020–22
    assert impact.growth == 1.5
    assert impact.top_papers[0].title == "Paper W9" and impact.top_papers[0].citations == 500
    assert impact.top_papers[0].url == "https://doi.org/10.1/W9" and impact.top_papers[0].venue == "J. Catal."
    assert impact.open_access_share == 0.5 and impact.mean_fwci == 1.5
    assert impact.topic_impact[0].name == "Catalysis" and impact.topic_impact[0].citations == 10


def _transport(*, orcid_ok: bool = True, openalex_ok: bool = True) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "pub.orcid.org" in url:
            return httpx.Response(200, json=ORCID_RECORD) if orcid_ok else httpx.Response(503)
        if not openalex_ok:
            return httpx.Response(503)
        if "/works" in url:
            return httpx.Response(200, json={"results": [_work("W1", 2026, "Catalysis", [("A2", "Bo Li", "CN")], cites=3)]})
        if "/authors/" in url:
            return httpx.Response(200, json={"counts_by_year": [{"year": 2025, "cited_by_count": 3}]})
        return httpx.Response(404)

    return httpx.MockTransport(handler)


@pytest.fixture(autouse=True)
def _no_retry_sleep(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(authors, "RETRY_DELAY_SECONDS", 0)


@pytest.mark.asyncio
async def test_build_puts_every_section_together_with_sources() -> None:
    scholar = ScholarProfile(scholar_id="AbCdEfGhIjKl", name="Anita Rao", interests=["Catalysis"], articles_listed=20, more_articles=True)
    async with httpx.AsyncClient(transport=_transport()) as client:
        found = await research.build(
            client, orcid="0000-0002-1825-0097", openalex_id="A1", last_seen_institution="TUM",
            openalex_works_count=40, scholar=scholar, scholar_id="AbCdEfGhIjKl", now=NOW,
        )
    assert found.warnings == []
    assert found.about.current_positions[0].organization == "Technical University of Munich"
    assert found.about.last_seen_institution == "TUM"
    assert {s.name for s in found.about.sources} == {"ORCID", "OpenAlex"}
    assert found.about.sources[0].kind == "self_reported"
    assert found.interests.keywords == ["catalysis", "green chemistry"] and found.interests.scholar_interests == ["Catalysis"]
    assert {s.name for s in found.interests.sources} == {"OpenAlex", "ORCID", "Google Scholar"}
    assert found.collaborations.coauthors[0].name == "Bo Li"
    assert "not a formal partnership" in found.collaborations.sources[0].note
    assert found.achievements.distinctions[0].title == "ERC Starting Grant"
    assert [(g.title, g.kind) for g in found.grants.items] == [("Green hydrogen catalysts", "self_reported")]
    assert {src.name for src in found.grants.sources} == {"OpenAlex", "ORCID"}
    coverage = {c.source: c for c in found.coverage.sources}
    assert coverage["OpenAlex"].records == 40 and coverage["ORCID"].records == 3
    assert coverage["Google Scholar"].records == 20 and "there are more" in coverage["Google Scholar"].note


@pytest.mark.asyncio
async def test_build_with_a_source_down_keeps_the_rest() -> None:
    async with httpx.AsyncClient(transport=_transport(orcid_ok=False)) as client:
        found = await research.build(
            client, orcid="0000-0002-1825-0097", openalex_id="A1", last_seen_institution=None,
            openalex_works_count=1, scholar=None, scholar_id=None, now=NOW,
        )
    assert len(found.warnings) == 1 and "ORCID" in found.warnings[0]
    assert found.about.current_positions == [] and found.interests.topics[0].name == "Catalysis"


@pytest.mark.asyncio
async def test_build_without_ids_shows_what_is_not_connected() -> None:
    async with httpx.AsyncClient(transport=_transport()) as client:
        found = await research.build(
            client, orcid=None, openalex_id=None, last_seen_institution=None, openalex_works_count=None,
            scholar=None, scholar_id=None, now=NOW,
        )
    coverage = {c.source: c for c in found.coverage.sources}
    assert coverage["OpenAlex"].records is None and coverage["OpenAlex"].note == "No matched record"
    assert coverage["Google Scholar"].note == "Not connected"


# --- latest updates ----------------------------------------------------------------------------------------------


def _dated_work(wid: str, day: str, topic: str = "Catalysis") -> dict:
    item = _work(wid, int(day[:4]), topic)
    item["publication_date"] = day
    return item


def _grant(gid: str, kind: str, *, start_date: str | None = None, start_year: int | None = None, role: str = "lead") -> Grant:
    return Grant(id=gid, title=f"Grant {gid}", funder="ERC", kind=kind, role=role if kind == "investigator" else "not_stated",
                 status="active", start_date=start_date, start_year=start_year, topic="Catalysis")


def test_updates_take_only_the_last_year_and_keep_the_two_dates_apart() -> None:
    about, achievements, _, _ = research.parse_orcid_record(ORCID_RECORD)
    about.current_positions[0].start_year = 2026  # a new position this year
    correction = _dated_work("W4", "2026-10-13")
    correction["display_name"] = "Author Correction: T cell-mediated activation"
    erratum = _dated_work("W6", "2026-10-14")
    erratum["type"] = "erratum"
    works = [_dated_work("W1", "2026-11-02"), _dated_work("W2", "2025-03-01"), _dated_work("W3", "2026-01-15"), correction, erratum]
    grant_list = [
        _grant("G1", "investigator", start_date="2026-06-01"),
        _grant("G2", "acknowledged", start_date="2026-05-01"),  # their role is unknown: not a "new grant" for them
        _grant("G3", "investigator", start_date="2020-01-01"),  # old
    ]
    updates = research.recent_updates(works, grant_list, about, achievements, NOW)
    assert [(u.kind, u.id) for u in updates] == [
        ("paper", "work:W1"),
        ("grant", "grant:G1"),
        ("paper", "work:W3"),
        ("position", "orcid:position:Technical University of Munich:2026"),
    ]
    paper = updates[0]
    assert paper.event_date == "2026-11-02" and paper.date_precision == "day" and paper.first_seen == NOW
    assert paper.related == ["Catalysis"] and paper.detail == "J. Catal." and paper.source == "OpenAlex"
    assert updates[1].detail == "ERC · Lead investigator"
    assert updates[3].date_precision == "year" and updates[3].event_date == "2026" and updates[3].source == "ORCID"


def test_first_seen_survives_a_refresh() -> None:
    earlier = datetime(2026, 11, 3, tzinfo=timezone.utc)
    insights = research.ResearchInsights(retrieved_at=NOW)
    insights.updates.items = research.recent_updates([_dated_work("W1", "2026-11-02"), _dated_work("W5", "2026-12-01")], [],
                                                     research.About(), research.Achievements(), NOW)
    previous = {"updates": {"items": [{"id": "work:W1", "first_seen": earlier.isoformat()}]}}
    research.carry_first_seen(insights, previous)
    seen = {u.id: u.first_seen for u in insights.updates.items}
    assert seen["work:W1"] == earlier and seen["work:W5"] == NOW
