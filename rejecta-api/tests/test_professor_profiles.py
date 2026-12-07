"""Professor profiles without a database: name check and "what changed" between snapshots."""

from datetime import datetime, timezone

import httpx
import pytest

from services import authors
from services.professors import email_domain, openalex_search, service
from services.professors.names import compare_names
from services.professors.service import changes_between
from services.professors.store import Snapshot
from services.scholar import ScholarProfile


@pytest.mark.parametrize(
    ("typed", "official", "expected"),
    [
        ("Jason Priem", "Jason Priem", "match"),
        ("Priem, Jason", "Jason R Priem", "match"),  # order and middle initial ignored
        ("J. Priem", "Jason Priem", "match"),  # initials count
        ("Dr. José García", "Jose Garcia", "match"),  # titles and accents
        ("Prof Priem", "Jason Priem", "match"),  # one word typed, one word needed
        ("Jason Smith", "Jason Priem", "mismatch"),
        ("J. P.", "Jason Priem", "mismatch"),  # initials alone are not enough
        ("Jason Priem", None, "unknown"),
        ("", "Jason Priem", "unknown"),
    ],
)
def test_compare_names(typed: str, official: str | None, expected: str) -> None:
    assert compare_names(typed, official) == expected


def test_changes_between_snapshots() -> None:
    older = Snapshot(
        taken_at=datetime(2026, 11, 30, tzinfo=timezone.utc), works_count=10, cited_by_count=100, h_index=5,
        work_ids=["W1", "W2"],
    )
    newer = Snapshot(
        taken_at=datetime(2026, 12, 7, tzinfo=timezone.utc), works_count=11, cited_by_count=103, h_index=5,
        work_ids=["W3", "W1", "W2"],
    )
    changes = changes_between(newer, older)
    assert (changes.new_works, changes.new_citations, changes.h_index_change) == (1, 3, 0)
    assert changes.new_work_ids == ["W3"] and changes.since == older.taken_at


def test_changes_never_negative_when_a_source_drops_records() -> None:
    older = Snapshot(taken_at=datetime(2026, 11, 30, tzinfo=timezone.utc), works_count=10, cited_by_count=100, h_index=6)
    newer = Snapshot(taken_at=datetime(2026, 12, 7, tzinfo=timezone.utc), works_count=9, cited_by_count=98, h_index=5)
    changes = changes_between(newer, older)
    assert (changes.new_works, changes.new_citations, changes.h_index_change) == (0, 0, -1)


# --- OpenAlex search: institution match and the automatic link ----------------------------

@pytest.mark.parametrize(
    ("typed", "official", "expected"),
    [
        ("IIT Delhi", "Indian Institute of Technology Delhi", True),
        ("IIT", "Indian Institute of Technology Delhi", True),  # acronym
        ("Brown", "Brown University", True),
        ("University of Oxford", "Oxford University Hospitals", True),
        ("University of Oxford", "University of Cambridge", False),  # "university" alone says nothing
        ("MIT", "Indian Institute of Technology Delhi", False),
        ("", "Brown University", False),
    ],
)
def test_institutions_match(typed: str, official: str, expected: bool) -> None:
    assert openalex_search.institutions_match(typed, official) is expected


def _oa_author(author_id: str, name: str, institution: str, cites: int = 100) -> dict:
    return {
        "id": f"https://openalex.org/{author_id}",
        "display_name": name,
        "orcid": None,
        "works_count": 3,
        "cited_by_count": cites,
        "last_known_institutions": [{"display_name": institution}],
        "affiliations": [],
        "topics": [{"display_name": "Catalysis"}],
    }


def _search_transport(results: list[dict], calls: list[str] | None = None) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if calls is not None:
            calls.append(url)
        if "/authors?" in url or url.endswith("/authors"):
            return httpx.Response(200, json={"results": results})
        if "/authors/" in url:
            author_id = request.url.path.rsplit("/", 1)[-1]
            match = next((r for r in results if r["id"].endswith(author_id)), None)
            return httpx.Response(200, json=match) if match else httpx.Response(404)
        if "/works" in url:
            return httpx.Response(200, json={"results": [], "meta": {"next_cursor": None}})
        if "/sources" in url:
            return httpx.Response(200, json={"results": []})
        return httpx.Response(500)

    return httpx.MockTransport(handler)


@pytest.mark.asyncio
async def test_search_ranks_name_and_institution_first() -> None:
    results = [
        _oa_author("A1", "Anita Rao", "Stanford University", cites=900),
        _oa_author("A2", "Anita Rao", "Indian Institute of Technology Delhi", cites=50),
        _oa_author("A3", "Ravi Kumar", "Indian Institute of Technology Delhi", cites=5000),
    ]
    async with httpx.AsyncClient(transport=_search_transport(results)) as client:
        found = await openalex_search.search_candidates(client, "Anita Rao", "IIT Delhi")
    assert [c.openalex_id for c in found] == ["A2", "A1", "A3"]
    assert found[0].name_check == "match" and found[0].institution_match
    assert found[0].topics == ["Catalysis"]
    assert openalex_search.clear_match(found).openalex_id == "A2"


def _cand(i: str, inst: bool, cites: int = 100) -> openalex_search.OpenAlexCandidate:
    return openalex_search.OpenAlexCandidate(
        openalex_id=i, name="A Rao", name_check="match", institution_match=inst, cited_by_count=cites
    )


def test_clear_match_needs_one_clear_winner() -> None:
    assert openalex_search.clear_match([_cand("A1", True), _cand("A2", True)]) is None  # two namesakes there
    assert openalex_search.clear_match([_cand("A1", True, 5000), _cand("A2", True, 900)]) is None  # both real
    assert openalex_search.clear_match([_cand("A1", False)]) is None
    assert openalex_search.clear_match([]) is None


def test_clear_match_ignores_small_fragments_of_one_researcher() -> None:
    # Real case: OpenAlex had the main record (695k citations) and a fragment (1.4k) at the same institution.
    found = [_cand("A9", True, 1360), _cand("A1", True, 695_792), _cand("A5", False, 10_096)]
    assert openalex_search.clear_match(found).openalex_id == "A1"
    assert openalex_search.clear_match([_cand("A1", True, 60), _cand("A2", True, 0)]) is None  # too little to tell


@pytest.mark.asyncio
async def test_scholar_profile_links_the_one_fitting_openalex_record(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(authors, "RETRY_DELAY_SECONDS", 0)
    results = [_oa_author("A2", "Anita Rao", "Indian Institute of Technology Delhi")]
    monkeypatch.setattr(service, "_openalex_client", lambda: httpx.AsyncClient(transport=_search_transport(results)))
    profile = ScholarProfile(scholar_id="abcdefghijkl", name="Anita Rao", affiliation="Professor, IIT Delhi")

    linked = await service._link_openalex(profile, "")  # no university typed: the Scholar affiliation is used
    assert linked is not None and linked.openalex_id == "A2"

    results[0] = _oa_author("A2", "Anita Rao", "Stanford University")
    assert await service._link_openalex(profile, "") is None  # a namesake elsewhere is not linked


@pytest.mark.asyncio
async def test_link_failure_is_not_an_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(authors, "RETRY_DELAY_SECONDS", 0)
    transport = httpx.MockTransport(lambda request: httpx.Response(503))
    monkeypatch.setattr(service, "_openalex_client", lambda: httpx.AsyncClient(transport=transport))
    profile = ScholarProfile(scholar_id="abcdefghijkl", name="Anita Rao")
    assert await service._link_openalex(profile, "IIT Delhi") is None


def test_changes_include_scholar_figures() -> None:
    older = Snapshot(taken_at=datetime(2026, 11, 30, tzinfo=timezone.utc), scholar_citations=200, scholar_h_index=8)
    newer = Snapshot(taken_at=datetime(2026, 12, 7, tzinfo=timezone.utc), scholar_citations=207, scholar_h_index=9)
    changes = changes_between(newer, older)
    assert (changes.scholar_new_citations, changes.scholar_h_index_change) == (7, 1)
    assert changes.new_works is None and changes.new_citations is None  # no OpenAlex record to compare


# --- university from the email domain (ROR) ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("email", "domain"),
    [("Anita@CS.Stanford.EDU", "cs.stanford.edu"), (" a.b@tum.de ", "tum.de"), ("nope", None), ("a@b@c.de", None), ("x@localhost", None)],
)
def test_domain_of(email: str, domain: str | None) -> None:
    assert email_domain.domain_of(email) == domain


def test_personal_providers_are_recognised() -> None:
    for domain in ("gmail.com", "gmx.de", "web.de", "yahoo.co.in", "outlook.de", "hotmail.fr"):
        assert email_domain.is_personal(domain), domain
    for domain in ("tum.de", "mit.edu", "iitd.ac.in"):
        assert not email_domain.is_personal(domain), domain


@pytest.mark.parametrize(
    ("domain", "tried"),
    [
        ("in.tum.de", ["in.tum.de", "tum.de"]),
        ("cs.stanford.edu", ["cs.stanford.edu", "stanford.edu"]),
        ("chem.iitd.ac.in", ["chem.iitd.ac.in", "iitd.ac.in"]),
        ("a.b.ox.ac.uk", ["a.b.ox.ac.uk", "b.ox.ac.uk", "ox.ac.uk"]),
        ("unimelb.edu.au", ["unimelb.edu.au"]),
        ("uni-heidelberg.de", ["uni-heidelberg.de"]),
    ],
)
def test_domains_to_try_stop_at_the_institution(domain: str, tried: list[str]) -> None:
    assert email_domain.domains_to_try(domain) == tried


def _ror_item(name: str, domains: list[str], types: list[str], child: bool = False, ror: str = "https://ror.org/02kkvpp62") -> dict:
    return {
        "id": ror,
        "names": [{"value": name, "types": ["ror_display", "label"]}, {"value": "TUM", "types": ["acronym"]}],
        "domains": domains,
        "types": types,
        "relationships": [{"type": "parent"}] if child else [],
        "locations": [{"geonames_details": {"country_name": "Germany"}}],
    }


def test_pick_prefers_the_university_that_owns_the_domain() -> None:
    items = [
        _ror_item("Hochschule für Politik München", ["hfp.tum.de"], ["education"], child=True),
        _ror_item("Technical University of Munich", ["tum.de"], ["education", "funder"]),
    ]
    found = email_domain._pick(items, "tum.de")
    assert found.name == "Technical University of Munich" and found.country == "Germany" and "TUM" in found.names


def test_pick_skips_a_facility_on_a_shared_domain() -> None:
    assert email_domain._pick([_ror_item("Max-Planck-Zentrum", ["mpg.de"], ["facility"])], "mpg.de") is None


@pytest.mark.asyncio
async def test_institution_for_email_walks_up_the_subdomains(monkeypatch: pytest.MonkeyPatch) -> None:
    email_domain.clear_cache()
    asked: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        domain = request.url.params["query.advanced"].split(":", 1)[1]
        asked.append(domain)
        items = [_ror_item("Technical University of Munich", ["tum.de"], ["education"])] if domain == "tum.de" else []
        return httpx.Response(200, json={"items": items})

    monkeypatch.setattr(email_domain, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    found = await email_domain.institution_for_email("prof@in.tum.de")
    assert found.institution.name == "Technical University of Munich" and found.domain == "in.tum.de"
    assert asked == ["in.tum.de", "tum.de"]

    personal = await email_domain.institution_for_email("prof@gmail.com")
    assert personal.personal and personal.institution is None and asked == ["in.tum.de", "tum.de"]  # no request
    email_domain.clear_cache()


@pytest.mark.asyncio
async def test_ror_down_is_not_an_error(monkeypatch: pytest.MonkeyPatch) -> None:
    email_domain.clear_cache()
    transport = httpx.MockTransport(lambda request: httpx.Response(503))
    monkeypatch.setattr(email_domain, "_client", lambda: httpx.AsyncClient(transport=transport))
    found = await email_domain.institution_for_email("prof@tum.de")
    assert found.institution is None and not found.personal


@pytest.mark.asyncio
async def test_the_email_institution_ranks_and_links_by_ror_id() -> None:
    def author(author_id: str, institution: str, ror: str, cites: int) -> dict:
        item = _oa_author(author_id, "Anita Rao", institution, cites)
        item["last_known_institutions"][0]["ror"] = ror
        return item

    results = [
        author("A1", "Stanford University", "https://ror.org/00f54p054", 900),
        author("A2", "Technische Universität München", "https://ror.org/02kkvpp62", 50),
    ]
    async with httpx.AsyncClient(transport=_search_transport(results)) as client:
        found = await openalex_search.search_candidates(client, "Anita Rao", "", "https://ror.org/02kkvpp62")
    assert [c.openalex_id for c in found] == ["A2", "A1"]  # the email's university first, though cited less
    assert found[0].email_match and not found[1].email_match
    assert openalex_search.clear_match(found).openalex_id == "A2"  # no university typed: the email decided
