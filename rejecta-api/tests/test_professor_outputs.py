"""Research output beyond papers, without the network: output types, datasets and software, clinical trials."""

import httpx
import pytest

from services import authors
from services.professors import outputs


def test_output_types_skip_notices() -> None:
    groups = [
        {"key": "https://openalex.org/types/article", "count": 40},
        {"key": "https://openalex.org/types/dataset", "count": 3},
        {"key": "https://openalex.org/types/erratum", "count": 2},
        {"key": "https://openalex.org/types/peer-review", "count": 1},
        {"key": "https://openalex.org/types/conference-abstract", "count": 4},
    ]
    found = outputs.summarise_types(groups)
    assert [(t.label, t.count) for t in found] == [("Journal articles", 40), ("Conference abstract", 4), ("Datasets", 3)]


def _datacite(doi: str, title: str, kind: str = "Dataset", year: int = 2020, views: int = 10) -> dict:
    return {"attributes": {
        "doi": doi, "titles": [{"title": title}], "types": {"resourceTypeGeneral": kind}, "publisher": "Zenodo",
        "publicationYear": year, "viewCount": views, "downloadCount": 2, "citationCount": 1,
    }}


def test_versions_of_one_record_are_shown_once() -> None:
    objects = [
        outputs._from_datacite(_datacite("10.5281/zenodo.1", "Briard", "Software", 2021, 5)),
        outputs._from_datacite(_datacite("10.5281/zenodo.2", "Briard", "Software", 2023, 7)),
        outputs._from_datacite(_datacite("10.5281/zenodo.3", "Catalyst screening data", "Dataset", 2022, 30)),
        outputs._from_datacite(_datacite("10.5281/zenodo.4", "A poster", "Presentation")),  # neither kind
        outputs._from_openalex({"type": "dataset", "display_name": "Catalyst screening data", "publication_year": 2022,
                                "doi": "https://doi.org/10.5281/zenodo.3", "cited_by_count": 4,
                                "primary_location": {"source": {"display_name": "Zenodo"}}}),
    ]
    datasets, software = outputs.merge_objects([o for o in objects if o])
    assert [(s.title, s.year, s.versions, s.views, s.downloads) for s in software] == [("Briard", 2023, 2, 12, 4)]
    assert len(datasets) == 1 and datasets[0].versions == 1  # the same DOI from two sources is one version
    assert datasets[0].citations == 4 and datasets[0].url == "https://doi.org/10.5281/zenodo.3"


def _study(nct: str, title: str, officials: list[tuple[str, str, str]], start: str = "2021-05") -> dict:
    return {"protocolSection": {
        "identificationModule": {"nctId": nct, "briefTitle": title},
        "statusModule": {"overallStatus": "COMPLETED", "startDateStruct": {"date": start}},
        "sponsorCollaboratorsModule": {"leadSponsor": {"name": "Sponsor GmbH"}},
        "contactsLocationsModule": {"overallOfficials": [{"name": n, "affiliation": a, "role": r} for n, a, r in officials]},
    }}


def test_trials_need_both_the_name_and_an_institution() -> None:
    studies = [
        _study("NCT00000001", "Right person", [("Anita Rao, MD, PhD", "Technical University of Munich, Germany", "PRINCIPAL_INVESTIGATOR")]),
        _study("NCT00000002", "Namesake elsewhere", [("Anita Rao, MD", "Mayo Clinic", "PRINCIPAL_INVESTIGATOR")]),
        _study("NCT00000003", "Other person here", [("Bo Li", "Technical University of Munich", "STUDY_CHAIR")]),
        _study("NCT00000004", "Surname inside another name", [("Maria Rao-Lopez", "TUM", "PRINCIPAL_INVESTIGATOR")]),
        _study("bad", "Not a trial id", [("Anita Rao", "TUM", "PRINCIPAL_INVESTIGATOR")]),
    ]
    found = outputs.matching_trials(studies, "Anita Rao", ["Technical University of Munich"])
    assert [(t.nct_id, t.role, t.sponsor) for t in found] == [("NCT00000001", "Principal investigator", "Sponsor GmbH")]
    assert found[0].url == "https://clinicaltrials.gov/study/NCT00000001" and found[0].start == "2021-05"


def test_official_name_drops_degrees_and_notes() -> None:
    assert outputs._official_name("Thomas Smith (Chief Investigator), MBBS, DPhil") == "Thomas Smith"


@pytest.fixture(autouse=True)
def _no_retry_sleep(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(authors, "RETRY_DELAY_SECONDS", 0)


@pytest.mark.asyncio
async def test_fetch_keeps_the_parts_that_answered() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        if "clinicaltrials.gov" in url:
            return httpx.Response(503)
        if "datacite" in url:
            return httpx.Response(200, json={"data": [_datacite("10.5281/zenodo.9", "Dataset A")]})
        if request.url.params.get("group_by") == "type":
            return httpx.Response(200, json={"group_by": [{"key": "article", "count": 5}]})
        return httpx.Response(200, json={"results": []})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        found, warnings = await outputs.fetch(
            client, openalex_id="A1", orcid="0000-0002-1825-0097", name="Anita Rao", institutions=["TUM"],
        )
    assert [t.label for t in found.types] == ["Journal articles"]
    assert [d.title for d in found.datasets] == ["Dataset A"]
    assert found.trials == [] and found.trials_checked is False  # the trials source was down, so not "checked"
    assert warnings == ["Clinical trials could not be reached this time."]


@pytest.mark.asyncio
async def test_no_trial_lookup_without_an_institution() -> None:
    asked: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(str(request.url))
        return httpx.Response(200, json={"results": [], "group_by": [], "data": [], "studies": []})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        found, _ = await outputs.fetch(client, openalex_id="A1", orcid=None, name="Anita Rao", institutions=[])
    assert found.trials_checked is False and not any("clinicaltrials" in u for u in asked)
