"""Professor profiles end to end: ORCID and Scholar paths, name checks, owners, limits, refresh.

Needs TEST_DATABASE_URL. ORCID, OpenAlex and SerpApi are replaced by fakes: no request leaves the test.
"""

import pytest

from config import settings
from services import authors, scholar
from services.authors import AuthorLookupError, AuthorProfile, AuthorProfileResponse, AuthorWork
from services.professors import service
from services.scholar import ScholarError, ScholarProfile, ScholarResponse
from tests.integration.admin_helpers import bearer
from tests.integration.helpers import PASSWORD, WEB, new_email

ORCID = "0000-0002-1825-0097"
OTHER_ORCID = "0000-0001-6187-6610"
SCHOLAR_ID = "AbCdEfGhIjKl"


def _profile(orcid: str, *, name: str = "Josiah Carberry", works: int = 2, cites: int = 10, h: int = 2) -> AuthorProfile:
    return AuthorProfile(
        orcid=orcid,
        name=name,
        openalex_id="A100" if orcid == ORCID else "A200",
        institution="Brown University",
        works_count=works,
        cited_by_count=cites,
        h_index=h,
        i10_index=0,
        works=[AuthorWork(id=f"W{i}", year=2020, cites=1) for i in range(works)],
    )


class FakeSources:
    """Stands in for services.authors.get_author_profile."""

    def __init__(self) -> None:
        self.records: dict[str, AuthorProfile] = {}
        self.down = False
        self.calls: list[tuple[str, bool]] = []

    async def __call__(self, orcid: str, *, force_live: bool = False) -> AuthorProfileResponse:
        from datetime import datetime, timezone

        self.calls.append((orcid, force_live))
        if self.down:
            raise AuthorLookupError("down")
        profile = self.records.get(orcid)
        return AuthorProfileResponse(
            orcid=orcid, found=profile is not None, source="live", fetched_at=datetime.now(timezone.utc), profile=profile
        )


class FakeResearch:
    """Stands in for services.professors.research.build (ORCID record and OpenAlex works)."""

    def __init__(self) -> None:
        self.calls: list[dict] = []
        self.down = False
        self.topic = "Catalysis"
        self.notices: list[str] = []

    async def __call__(self, client, **kwargs):
        from datetime import datetime, timezone

        from services.professors import research

        self.calls.append(kwargs)
        found = research.ResearchInsights(retrieved_at=datetime.now(timezone.utc))
        if self.down:
            found.warnings.append("ORCID could not be reached; this part shows the last data we had.")
            return found
        found.notices = list(self.notices)
        found.interests.topics = [research.TopicShare(name=self.topic, works=3, share=1.0)]
        found.about.biography = "Works on catalysis."
        return found


@pytest.fixture(autouse=True)
def research_fake(monkeypatch: pytest.MonkeyPatch) -> FakeResearch:
    from services.professors import research

    fake = FakeResearch()
    monkeypatch.setattr(research, "build", fake)
    return fake


@pytest.fixture
def sources(monkeypatch: pytest.MonkeyPatch) -> FakeSources:
    fake = FakeSources()
    fake.records[ORCID] = _profile(ORCID)
    fake.records[OTHER_ORCID] = _profile(OTHER_ORCID, name="Jason Priem")
    monkeypatch.setattr(authors, "get_author_profile", fake)
    return fake


def _user(client) -> dict[str, str]:
    body = client.post("/auth/signup", headers=WEB, json={"email": new_email(), "password": PASSWORD}).json()
    return bearer(body["access_token"])


def _create(client, auth, **body):
    payload = {"name": "Josiah Carberry", "university": "Brown", "orcid": ORCID, **body}
    return client.post("/professors", headers=auth, json=payload)


def test_orcid_creates_profile_with_snapshot(client, sources, db):
    auth = _user(client)
    response = _create(client, auth, orcid=f"https://orcid.org/{ORCID}")
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["orcid"] == ORCID and body["openalex_id"] == "A100"
    assert body["identified_by"] == "orcid" and body["name_check"] == "match"
    assert body["record_name"] == "Josiah Carberry" and body["institution"] == "Brown University"
    assert body["openalex"]["works_count"] == 2 and body["scholar"] is None
    assert body["changes"] is None  # one snapshot, nothing to compare yet
    assert sources.calls == [(ORCID, False)]  # creation may use the shared cache

    count = db(lambda conn: conn.fetchval("SELECT count(*) FROM professor_snapshots WHERE profile_id = $1::uuid", body["id"]))
    assert count == 1

    listed = client.get("/professors", headers=auth).json()
    assert [item["id"] for item in listed] == [body["id"]]
    assert "openalex" not in listed[0]  # the list stays small
    assert client.get(f"/professors/{body['id']}", headers=auth).json()["openalex"]["h_index"] == 2


def test_invalid_or_missing_ids(client, sources):
    auth = _user(client)
    assert _create(client, auth, orcid="1234").json()["code"] == "invalid_orcid"
    assert _create(client, auth, orcid=None).json()["code"] == "id_required"  # neither id
    assert _create(client, auth, orcid="0000-0000-0000-0001").json()["code"] == "orcid_not_found"  # valid, unknown
    sources.down = True
    response = _create(client, auth)
    assert response.status_code == 502 and response.json()["code"] == "author_source_unavailable"
    assert client.get("/professors", headers=auth).json() == []


def test_name_mismatch_needs_confirmation(client, sources):
    auth = _user(client)
    response = _create(client, auth, name="Priya Sharma")
    assert response.status_code == 409
    assert response.json()["code"] == "name_mismatch" and response.json()["record_name"] == "Josiah Carberry"
    assert client.get("/professors", headers=auth).json() == []  # nothing saved without confirmation

    confirmed = _create(client, auth, name="Priya Sharma", accept_name_mismatch=True)
    assert confirmed.status_code == 201 and confirmed.json()["name_check"] == "mismatch"


def test_same_researcher_once_per_account_but_many_accounts(client, sources):
    first, second = _user(client), _user(client)
    assert _create(client, first).status_code == 201
    again = _create(client, first, name="J. Carberry")
    assert again.status_code == 409 and again.json()["code"] == "already_added"
    assert _create(client, second).status_code == 201
    assert _create(client, first, name="Jason Priem", orcid=OTHER_ORCID).status_code == 201  # a lab manager
    assert len(client.get("/professors", headers=first).json()) == 2


def test_profiles_are_private_to_their_account(client, sources):
    owner, stranger = _user(client), _user(client)
    profile_id = _create(client, owner).json()["id"]
    assert client.get(f"/professors/{profile_id}", headers=stranger).status_code == 404
    assert client.post(f"/professors/{profile_id}/refresh", headers=stranger).status_code == 404
    assert client.delete(f"/professors/{profile_id}", headers=stranger).status_code == 404
    assert client.get("/professors", headers=stranger).json() == []
    assert client.get(f"/professors/{profile_id}", headers=owner).status_code == 200
    assert client.get("/professors").status_code == 401


def test_limit_per_account(client, sources, monkeypatch):
    monkeypatch.setattr(settings, "PROFESSOR_MAX_PER_ACCOUNT", 1)
    auth = _user(client)
    assert _create(client, auth).status_code == 201
    response = _create(client, auth, name="Jason Priem", orcid=OTHER_ORCID)
    assert response.status_code == 409 and response.json()["code"] == "too_many_profiles"


def test_refresh_now_once_a_day_and_reports_changes(client, sources, db):
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]

    sources.records[ORCID] = _profile(ORCID, works=3, cites=13, h=3)
    refreshed = client.post(f"/professors/{profile_id}/refresh", headers=auth)
    assert refreshed.status_code == 200, refreshed.text
    body = refreshed.json()
    assert sources.calls[-1] == (ORCID, True)  # skips the shared cache
    assert body["openalex"]["works_count"] == 3
    assert body["changes"]["new_works"] == 1 and body["changes"]["new_citations"] == 3
    assert body["changes"]["h_index_change"] == 1 and body["changes"]["new_work_ids"] == ["W2"]
    assert body["next_manual_refresh_at"] is not None

    second = client.post(f"/professors/{profile_id}/refresh", headers=auth)
    assert second.status_code == 429 and second.json()["code"] == "refresh_limit"


def test_failed_refresh_gives_the_daily_slot_back(client, sources):
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    sources.down = True
    assert client.post(f"/professors/{profile_id}/refresh", headers=auth).status_code == 502
    detail = client.get(f"/professors/{profile_id}", headers=auth).json()
    assert detail["manual_refresh_at"] is None and detail["openalex"]["works_count"] == 2  # old data kept
    sources.down = False
    assert client.post(f"/professors/{profile_id}/refresh", headers=auth).status_code == 200


def test_delete_removes_profile_and_snapshots(client, sources, db):
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    assert client.delete(f"/professors/{profile_id}", headers=auth).status_code == 204
    assert client.get(f"/professors/{profile_id}", headers=auth).status_code == 404
    left = db(lambda conn: conn.fetchval("SELECT count(*) FROM professor_snapshots WHERE profile_id = $1::uuid", profile_id))
    assert left == 0
    assert _create(client, auth).status_code == 201  # can be added again


# --- Google Scholar path -------------------------------------------------------------------------


class FakeScholar:
    """Stands in for services.scholar (SerpApi) and for the automatic OpenAlex link."""

    def __init__(self) -> None:
        self.on = True
        self.down = False
        self.records: dict[str, ScholarProfile] = {}
        self.calls: list[tuple[str, bool]] = []
        self.link: AuthorProfile | None = None  # what the OpenAlex search finds for a Scholar profile

    async def get(self, scholar_id: str, *, force_live: bool = False) -> ScholarResponse:
        self.calls.append((scholar_id, force_live))
        if self.down:
            raise ScholarError("down")
        profile = self.records.get(scholar_id)
        return ScholarResponse(scholar_id=scholar_id, available=True, found=profile is not None, profile=profile)

    async def link_openalex(self, profile: ScholarProfile, university: str, email_ror: str | None = None) -> AuthorProfile | None:
        return self.link


def _scholar_profile(name: str = "Josiah Carberry", citations: int = 40, h: int = 3) -> ScholarProfile:
    return ScholarProfile(
        scholar_id=SCHOLAR_ID, name=name, affiliation="Brown University", citations=citations, h_index=h, i10_index=1
    )


@pytest.fixture
def scholar_fake(monkeypatch: pytest.MonkeyPatch) -> FakeScholar:
    fake = FakeScholar()
    fake.records[SCHOLAR_ID] = _scholar_profile()
    monkeypatch.setattr(scholar, "get_scholar_profile", fake.get)
    monkeypatch.setattr(scholar, "configured", lambda: fake.on)
    monkeypatch.setattr(service, "_link_openalex", fake.link_openalex)
    return fake


def test_scholar_only_links_openalex_and_stores_scholar_data(client, sources, scholar_fake, db):
    scholar_fake.link = _profile(ORCID)
    auth = _user(client)
    response = _create(client, auth, orcid=None, scholar_id=SCHOLAR_ID)
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["identified_by"] == "scholar" and body["scholar_id"] == SCHOLAR_ID and body["orcid"] is None
    assert body["openalex_id"] == "A100" and body["openalex"]["works_count"] == 2
    assert body["scholar"]["citations"] == 40 and body["warnings"] == []

    # Kept in the database, not only in memory: it survives a restart.
    stored = db(lambda conn: conn.fetchval("SELECT scholar_data->>'citations' FROM professor_profiles WHERE id = $1::uuid", body["id"]))
    assert stored == "40"
    snapshot = db(lambda conn: conn.fetchrow("SELECT scholar_citations, works_count FROM professor_snapshots WHERE profile_id = $1::uuid", body["id"]))
    assert (snapshot["scholar_citations"], snapshot["works_count"]) == (40, 2)
    assert client.get(f"/professors/{body['id']}", headers=auth).json()["scholar"]["h_index"] == 3


def test_scholar_only_without_clear_openalex_match(client, sources, scholar_fake):
    auth = _user(client)
    body = _create(client, auth, orcid=None, scholar_id=SCHOLAR_ID).json()
    assert body["openalex_id"] is None and body["openalex"] is None
    assert body["record_name"] == "Josiah Carberry" and body["cited_by_count"] == 40  # Scholar figures
    assert body["warnings"] == [service.NO_OPENALEX_MATCH_WARNING]


def test_scholar_errors(client, sources, scholar_fake):
    auth = _user(client)
    assert _create(client, auth, orcid=None, scholar_id="bad id").json()["code"] == "invalid_scholar_id"
    assert _create(client, auth, orcid=None, scholar_id="ZZZZZZZZZZZZ").json()["code"] == "scholar_not_found"
    scholar_fake.down = True
    assert _create(client, auth, orcid=None, scholar_id=SCHOLAR_ID).status_code == 502
    scholar_fake.down, scholar_fake.on = False, False
    response = _create(client, auth, orcid=None, scholar_id=SCHOLAR_ID)
    assert response.status_code == 503 and response.json()["code"] == "scholar_unavailable"
    assert client.get("/professors", headers=auth).json() == []


def test_scholar_name_mismatch_needs_confirmation(client, sources, scholar_fake):
    auth = _user(client)
    response = _create(client, auth, name="Priya Sharma", orcid=None, scholar_id=SCHOLAR_ID)
    assert response.status_code == 409 and response.json()["code"] == "name_mismatch"
    assert response.json()["record_name"] == "Josiah Carberry"
    assert _create(client, auth, name="Priya Sharma", orcid=None, scholar_id=SCHOLAR_ID, accept_name_mismatch=True).status_code == 201


def test_both_ids(client, sources, scholar_fake):
    auth = _user(client)
    body = _create(client, auth, scholar_id=SCHOLAR_ID).json()
    assert body["identified_by"] == "both" and body["orcid"] == ORCID and body["scholar_id"] == SCHOLAR_ID
    assert body["openalex"]["cited_by_count"] == 10 and body["scholar"]["citations"] == 40  # kept apart


def test_both_ids_of_different_people_need_confirmation(client, sources, scholar_fake):
    scholar_fake.records[SCHOLAR_ID] = _scholar_profile(name="Maria Lopez")
    auth = _user(client)
    response = _create(client, auth, scholar_id=SCHOLAR_ID)
    assert response.status_code == 409 and response.json()["code"] == "ids_mismatch"
    assert response.json()["scholar_name"] == "Maria Lopez" and response.json()["record_name"] == "Josiah Carberry"
    assert client.get("/professors", headers=auth).json() == []
    assert _create(client, auth, scholar_id=SCHOLAR_ID, accept_name_mismatch=True).status_code == 201


def test_both_ids_while_serpapi_is_off_saves_with_a_warning(client, sources, scholar_fake):
    scholar_fake.on = False
    body = _create(client, _user(client), scholar_id=SCHOLAR_ID).json()
    assert body["identified_by"] == "both" and body["scholar"] is None
    assert body["warnings"] == [service.SCHOLAR_OFF_WARNING]
    assert scholar_fake.calls == []


def test_same_scholar_id_once_per_account(client, sources, scholar_fake):
    auth = _user(client)
    assert _create(client, auth, orcid=None, scholar_id=SCHOLAR_ID).status_code == 201
    assert _create(client, auth, orcid=None, scholar_id=SCHOLAR_ID).json()["code"] == "already_added"


def test_refresh_updates_scholar_and_reports_its_changes(client, sources, scholar_fake):
    auth = _user(client)
    profile_id = _create(client, auth, scholar_id=SCHOLAR_ID).json()["id"]
    scholar_fake.records[SCHOLAR_ID] = _scholar_profile(citations=47, h=4)
    body = client.post(f"/professors/{profile_id}/refresh", headers=auth).json()
    assert (SCHOLAR_ID, True) in scholar_fake.calls  # skips the cache
    assert body["scholar"]["citations"] == 47 and body["warnings"] == []
    assert body["changes"]["scholar_new_citations"] == 7 and body["changes"]["scholar_h_index_change"] == 1


def test_refresh_keeps_old_scholar_data_when_only_scholar_is_down(client, sources, scholar_fake):
    auth = _user(client)
    profile_id = _create(client, auth, scholar_id=SCHOLAR_ID).json()["id"]
    scholar_fake.down = True
    sources.records[ORCID] = _profile(ORCID, works=3)
    response = client.post(f"/professors/{profile_id}/refresh", headers=auth)
    assert response.status_code == 200
    body = response.json()
    assert body["openalex"]["works_count"] == 3 and body["scholar"]["citations"] == 40  # old Scholar data kept
    assert len(body["warnings"]) == 1 and "Google Scholar" in body["warnings"][0]


def test_refresh_fails_when_every_source_is_down(client, sources, scholar_fake):
    auth = _user(client)
    profile_id = _create(client, auth, scholar_id=SCHOLAR_ID).json()["id"]
    scholar_fake.down, sources.down = True, True
    assert client.post(f"/professors/{profile_id}/refresh", headers=auth).status_code == 502
    assert client.get(f"/professors/{profile_id}", headers=auth).json()["manual_refresh_at"] is None


# --- no id: choose from candidates (step 3) ---------------------------------------------------------

from services.professors import openalex_search, store, weekly  # noqa: E402


@pytest.fixture
def openalex_fake(monkeypatch: pytest.MonkeyPatch) -> dict:
    """OpenAlex search and lookup by author id."""
    state: dict = {"records": {"A300": _profile("", name="Anita Rao")}, "down": False}
    state["records"]["A300"].openalex_id = "A300"

    async def search(client, name, university, email_ror=None):
        if state["down"]:
            raise AuthorLookupError("down")
        return [
            openalex_search.OpenAlexCandidate(openalex_id="A300", name="Anita Rao", name_check="match", institution_match=True, cited_by_count=50),
            openalex_search.OpenAlexCandidate(openalex_id="A301", name="Anil Rao", name_check="match", cited_by_count=9),
            openalex_search.OpenAlexCandidate(openalex_id="A302", name="Mohan Das", name_check="mismatch"),
        ]

    async def by_id(openalex_id):
        return state["records"].get(openalex_id)

    monkeypatch.setattr(openalex_search, "search_candidates", search)
    monkeypatch.setattr(service, "_openalex_by_id", by_id)
    return state


def test_candidates_then_choose(client, sources, openalex_fake, db):
    auth = _user(client)
    found = client.get("/professors/candidates", headers=auth, params={"name": "Anita Rao", "university": "IIT Delhi"})
    assert found.status_code == 200
    assert [c["openalex_id"] for c in found.json()] == ["A300", "A301"]  # a name that does not fit is left out
    assert client.get("/professors", headers=auth).json() == []  # searching saves nothing

    created = _create(client, auth, name="Anita Rao", university="IIT Delhi", orcid=None, openalex_id="A300")
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["identified_by"] == "chosen" and body["openalex_id"] == "A300" and body["orcid"] is None

    # the weekly update finds the record again by its OpenAlex id
    openalex_fake["records"]["A300"] = _profile("", name="Anita Rao", works=5)
    openalex_fake["records"]["A300"].openalex_id = "A300"
    assert client.post(f"/professors/{body['id']}/refresh", headers=auth).json()["openalex"]["works_count"] == 5


def test_choose_errors(client, sources, openalex_fake):
    auth = _user(client)
    assert _create(client, auth, name="Anita Rao", orcid=None, openalex_id="W123").json()["code"] == "invalid_openalex_id"
    assert _create(client, auth, name="Anita Rao", orcid=None, openalex_id="A999").json()["code"] == "openalex_not_found"
    assert _create(client, auth, name="Anita Rao", openalex_id="A300").json()["code"] == "too_many_ids"  # with an ORCID
    mismatch = _create(client, auth, name="Priya Sharma", orcid=None, openalex_id="A300")
    assert mismatch.status_code == 409 and mismatch.json()["code"] == "name_mismatch"
    openalex_fake["down"] = True
    assert client.get("/professors/candidates", headers=auth, params={"name": "Anita Rao"}).status_code == 502


def test_link_openalex_to_a_scholar_only_profile(client, sources, scholar_fake, openalex_fake):
    auth = _user(client)
    profile = _create(client, auth, orcid=None, scholar_id=SCHOLAR_ID).json()
    assert profile["openalex_id"] is None
    linked = client.post(f"/professors/{profile['id']}/link-openalex", headers=auth, json={"openalex_id": "A300"})
    assert linked.status_code == 200, linked.text
    assert linked.json()["openalex_id"] == "A300" and linked.json()["scholar"]["citations"] == 40
    again = client.post(f"/professors/{profile['id']}/link-openalex", headers=auth, json={"openalex_id": "A300"})
    assert again.json()["code"] == "already_linked"
    stranger = _user(client)
    assert client.post(f"/professors/{profile['id']}/link-openalex", headers=stranger, json={"openalex_id": "A300"}).status_code == 404


# --- weekly update (step 5) ---------------------------------------------------------------------------


def _age(db, profile_id: str, days: int) -> None:
    db(lambda conn: conn.execute(
        "UPDATE professor_profiles SET refreshed_at = now() - make_interval(days => $2) WHERE id = $1::uuid", profile_id, days
    ))


def _run_weekly(client):
    async def run():
        return await weekly.run_once(pause=0)

    return client.portal.call(run)


def test_weekly_update_refreshes_due_profiles_only(client, sources, db):
    db(lambda conn: conn.execute("UPDATE professor_profiles SET refreshed_at = now()"))  # other tests' profiles
    auth = _user(client)
    due = _create(client, auth).json()["id"]
    fresh = _create(client, auth, name="Jason Priem", orcid=OTHER_ORCID).json()["id"]
    _age(db, due, 8)
    sources.records[ORCID] = _profile(ORCID, works=4, cites=20)

    assert _run_weekly(client) == 1
    detail = client.get(f"/professors/{due}", headers=auth).json()
    assert detail["openalex"]["works_count"] == 4 and detail["changes"]["new_works"] == 2
    assert detail["manual_refresh_at"] is None  # the weekly update does not use the daily "Refresh now"
    assert client.get(f"/professors/{fresh}", headers=auth).json()["changes"] is None
    assert _run_weekly(client) == 0  # nothing due any more


def test_weekly_update_postpones_a_failing_profile(client, sources, db):
    db(lambda conn: conn.execute("UPDATE professor_profiles SET refreshed_at = now()"))
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    _age(db, profile_id, 8)
    sources.down = True
    assert _run_weekly(client) == 0
    assert _run_weekly(client) == 0  # not retried at every run
    left = db(lambda conn: conn.fetchval(
        "SELECT round(extract(epoch FROM now() - refreshed_at) / 86400) FROM professor_profiles WHERE id = $1::uuid", profile_id
    ))
    assert left == settings.PROFESSOR_REFRESH_DAYS - 1  # due again in a day


def test_weekly_update_runs_on_one_instance_at_a_time(client, sources, db):
    from db.pool import get_pool

    async def while_locked():
        async with get_pool().acquire() as other:
            assert await store.try_refresh_lock(other)
            try:
                return await weekly.run_once(pause=0)
            finally:
                await store.refresh_unlock(other)

    assert client.portal.call(while_locked) is None  # another instance holds the lock: skip
    assert _run_weekly(client) is not None


# --- university from the email address -------------------------------------------------------------------

from routers import professors as professors_router  # noqa: E402
from services.professors import email_domain  # noqa: E402


def test_email_institution_defaults_to_the_account_email(client, monkeypatch):
    asked: list[str] = []

    async def lookup(email):
        asked.append(email)
        return email_domain.EmailLookup(
            domain=email.split("@")[1], personal=False,
            institution=email_domain.EmailInstitution(domain="tum.de", name="Technical University of Munich", ror_id="https://ror.org/02kkvpp62"),
        )

    monkeypatch.setattr(professors_router, "institution_for_email", lookup)
    body = client.post("/auth/signup", headers=WEB, json={"email": "anita@in.tum.de", "password": PASSWORD}).json()
    auth = bearer(body["access_token"])
    found = client.get("/professors/email-institution", headers=auth).json()
    assert found["institution"]["name"] == "Technical University of Munich" and asked == ["anita@in.tum.de"]
    client.get("/professors/email-institution", headers=auth, params={"email": "anita@iitd.ac.in"})
    assert asked[-1] == "anita@iitd.ac.in"


def test_candidates_use_the_email_institution(client, sources, monkeypatch):
    seen: dict = {}

    async def lookup(email):
        return email_domain.EmailLookup(
            domain="tum.de", personal=False,
            institution=email_domain.EmailInstitution(domain="tum.de", name="TUM", ror_id="https://ror.org/02kkvpp62"),
        )

    async def search(client_, name, university, email_ror=None):
        seen["ror"] = email_ror
        return []

    monkeypatch.setattr(email_domain, "institution_for_email", lookup)
    monkeypatch.setattr(openalex_search, "search_candidates", search)
    auth = _user(client)
    client.get("/professors/candidates", headers=auth, params={"name": "Anita Rao", "email": "anita@tum.de"})
    assert seen["ror"] == "https://ror.org/02kkvpp62"
    client.get("/professors/candidates", headers=auth, params={"name": "Anita Rao"})
    assert seen["ror"] is None  # no email given: nothing looked up


# --- adding a Google Scholar ID from the dashboard -------------------------------------------------------


def test_link_scholar_to_an_orcid_profile(client, sources, scholar_fake, db):
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    linked = client.post(f"/professors/{profile_id}/link-scholar", headers=auth, json={"scholar_id": SCHOLAR_ID})
    assert linked.status_code == 200, linked.text
    body = linked.json()
    assert body["scholar_id"] == SCHOLAR_ID and body["identified_by"] == "both"
    assert body["scholar"]["citations"] == 40 and body["openalex"]["works_count"] == 2
    stored = db(lambda conn: conn.fetchval("SELECT scholar_data->>'citations' FROM professor_profiles WHERE id = $1::uuid", profile_id))
    assert stored == "40"
    again = client.post(f"/professors/{profile_id}/link-scholar", headers=auth, json={"scholar_id": SCHOLAR_ID})
    assert again.status_code == 409 and again.json()["code"] == "already_linked"


def test_link_scholar_of_another_person_needs_confirmation(client, sources, scholar_fake):
    scholar_fake.records[SCHOLAR_ID] = _scholar_profile(name="Maria Lopez")
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    response = client.post(f"/professors/{profile_id}/link-scholar", headers=auth, json={"scholar_id": SCHOLAR_ID})
    assert response.status_code == 409 and response.json()["code"] == "ids_mismatch"
    assert response.json()["scholar_name"] == "Maria Lopez"
    assert client.get(f"/professors/{profile_id}", headers=auth).json()["scholar_id"] is None  # nothing saved
    confirmed = client.post(
        f"/professors/{profile_id}/link-scholar", headers=auth, json={"scholar_id": SCHOLAR_ID, "accept_name_mismatch": True}
    )
    assert confirmed.status_code == 200


def test_link_scholar_errors(client, sources, scholar_fake):
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    post = lambda sid, who=auth: client.post(f"/professors/{profile_id}/link-scholar", headers=who, json={"scholar_id": sid})  # noqa: E731
    assert post("bad id").json()["code"] == "invalid_scholar_id"
    assert post("ZZZZZZZZZZZZ").json()["code"] == "scholar_not_found"
    assert post(SCHOLAR_ID, _user(client)).status_code == 404  # someone else's profile
    scholar_fake.on = False
    assert post(SCHOLAR_ID).json()["code"] == "scholar_unavailable"


def test_missing_tables_give_a_clear_message(client, monkeypatch):
    import asyncpg

    async def missing(user_id):
        raise asyncpg.UndefinedTableError('relation "professor_profiles" does not exist')

    auth = _user(client)
    monkeypatch.setattr(service, "list_profiles", missing)
    response = client.get("/professors", headers=auth)
    assert response.status_code == 503 and response.json()["code"] == "professors_unavailable"
    assert "not set up" in response.json()["detail"]



# --- research sections (phase 1) -----------------------------------------------------------------------------


def test_research_sections_are_built_and_stored(client, sources, research_fake, db):
    auth = _user(client)
    body = _create(client, auth).json()
    assert body["research"]["interests"]["topics"][0]["name"] == "Catalysis"
    assert body["research"]["about"]["biography"] == "Works on catalysis."
    assert body["research"]["grants"]["items"] == []  # the grants section is part of the profile
    assert body["research"]["updates"]["items"] == []  # and so is the updates feed
    assert body["research"]["outputs"]["datasets"] == []  # and research output
    assert body["research_refreshed_at"] is not None
    call = research_fake.calls[-1]
    assert call["orcid"] == ORCID and call["openalex_id"] == "A100" and call["openalex_works_count"] == 2
    stored = db(lambda conn: conn.fetchval(
        "SELECT research_data->'interests'->'topics'->0->>'name' FROM professor_profiles WHERE id = $1::uuid", body["id"]
    ))
    assert stored == "Catalysis"
    assert client.get(f"/professors/{body['id']}", headers=auth).json()["research"]["interests"]["topics"][0]["name"] == "Catalysis"


def test_refresh_rebuilds_the_research_sections(client, sources, research_fake):
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    research_fake.topic = "Hydrogen storage"
    body = client.post(f"/professors/{profile_id}/refresh", headers=auth).json()
    assert body["research"]["interests"]["topics"][0]["name"] == "Hydrogen storage"


def test_a_source_down_keeps_the_earlier_sections(client, sources, research_fake):
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    research_fake.down, research_fake.topic = True, "Something else"
    body = client.post(f"/professors/{profile_id}/refresh", headers=auth).json()
    assert body["research"]["interests"]["topics"][0]["name"] == "Catalysis"  # not replaced by an emptier version
    assert any("ORCID" in w for w in body["warnings"])


def test_research_failure_does_not_block_the_profile(client, sources, monkeypatch):
    from services.professors import research

    async def broken(client_, **kwargs):
        raise RuntimeError("boom")

    monkeypatch.setattr(research, "build", broken)
    response = _create(client, _user(client))
    assert response.status_code == 201
    assert response.json()["research"] is None
    assert "could not be updated" in response.json()["warnings"][0]


def test_a_minor_part_failing_still_stores_the_new_sections(client, sources, research_fake):
    auth = _user(client)
    profile_id = _create(client, auth).json()["id"]
    research_fake.topic, research_fake.notices = "Hydrogen storage", ["Clinical trials could not be reached this time."]
    body = client.post(f"/professors/{profile_id}/refresh", headers=auth).json()
    assert body["research"]["interests"]["topics"][0]["name"] == "Hydrogen storage"  # stored despite the notice
    assert "Clinical trials could not be reached this time." in body["warnings"]
