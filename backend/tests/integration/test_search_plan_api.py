import json
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.deps import get_settings
from app.core.nz_places import read_pick
from app.core.nz_region_data import REGIONS
from app.main import create_app
from app.repositories import employers_repo, events_repo, profiles_repo
from app.services import search_plan_service

pytestmark = pytest.mark.postgres

TODAY = date(2026, 12, 7)


@pytest.fixture
def client(database_url, tmp_path):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        database_url=database_url, upload_dir=tmp_path, _env_file=None
    )
    with TestClient(app) as test_client:
        yield test_client


def _search_body(profile, **changes):
    keys = (
        "search_queries", "regions", "work_rights", "salary_min",
        "avoid_keywords", "shortlist_threshold",
    )
    return {**{key: profile[key] for key in keys}, **changes}


def _save_search(client, **changes):
    body = _search_body(client.get("/profile").json(), **changes)
    return client.put("/profile/search", json=body)


def _plan(client):
    return client.get("/runs/lead/plan").json()


def _sources(plan):
    return {source["key"]: source for source in plan["sources"]}


def _settings(database_url, tmp_path, **overrides):
    return Settings(database_url=database_url, upload_dir=tmp_path, _env_file=None, **overrides)


def _track(conn, *, external_id, title, location, region="", source="trademe"):
    """Store a job and an application for the example profile. Returns the application id."""
    profile_id = profiles_repo.first_profile_id(conn)
    job = conn.execute(
        "insert into jobs (source, external_id, title, location, region, dedupe_hash) "
        "values (%s, %s, %s, %s, %s, %s) returning id",
        (source, external_id, title, location, region, f"hash-{source}-{external_id}"),
    ).fetchone()
    application = conn.execute(
        "insert into applications (profile_id, job_id, status) values (%s, %s, 'found') "
        "returning id",
        (profile_id, job["id"]),
    ).fetchone()
    conn.commit()
    return application["id"]


def _status(conn, application_id):
    row = conn.execute(
        "select status from applications where id = %s", (application_id,)
    ).fetchone()
    return row["status"]


def test_places_list_has_sixteen_regions(client):
    places = client.get("/profile/places").json()

    assert len(places) == 16
    assert places[0]["name"] == "Northland"
    canterbury = next(place for place in places if place["name"] == "Canterbury")
    assert len(canterbury["towns"]) == 9
    assert canterbury["hint"].startswith("Christchurch, Rolleston, Lincoln")
    auckland = next(place for place in places if place["name"] == "Auckland")
    assert auckland["towns"] == []


def test_every_alias_in_the_picker_means_what_the_matcher_says(client):
    places = {place["name"]: place for place in client.get("/profile/places").json()}

    for region in REGIONS:
        names = {*region.also, *(name for town in region.towns for name in town.also)}
        # "Richmond" is a Tasman town and also a Christchurch suburb: the matcher means Tasman,
        # so the picker must not list it under Canterbury.
        meant_here = {name for name in names if read_pick(name).region == region.name}
        aliases = places[region.name]["aliases"]
        assert meant_here <= {alias["name"] for alias in aliases}
        for alias in aliases:
            pick = read_pick(alias["name"])
            assert pick.region == region.name
            assert pick.town == alias["town"]

    north_shore = next(
        alias for alias in places["Auckland"]["aliases"] if alias["name"] == "North Shore"
    )
    assert north_shore == {"name": "North Shore", "town": None}
    mount = next(
        alias for alias in places["Bay of Plenty"]["aliases"]
        if alias["name"] == "Mount Maunganui"
    )
    assert mount == {"name": "Mount Maunganui", "town": "Tauranga"}


def test_saving_search_settings_keeps_the_cv(client):
    before = client.get("/profile").json()

    response = _save_search(client, regions=["Canterbury"], search_queries=["forklift driver"])

    assert response.status_code == 200
    after = response.json()
    assert after["titles"] == before["titles"]
    assert after["skills"] == before["skills"]
    assert after["boards"] == before["boards"]
    assert after["regions"] == ["Canterbury"]
    assert after["search_queries"] == ["forklift driver"]


def test_saving_search_settings_closes_jobs_outside_the_new_places(client, conn):
    _save_search(client, regions=["Auckland"]).raise_for_status()
    auckland = _track(
        conn, external_id="a1", title="Python Developer",
        location="Auckland City, Auckland", region="Auckland",
    )
    dunedin = _track(
        conn, external_id="d1", title="Python Developer", location="Dunedin", region="Otago",
    )

    response = _save_search(client, regions=["Otago"])

    assert response.json()["closed_outside_areas"] == 1
    assert _status(conn, auckland) == "closed"
    assert _status(conn, dunedin) == "found"
    notes = [
        event["payload"]["text"]
        for event in events_repo.for_application(conn, auckland)
        if event["type"] == "note"
    ]
    assert notes == ["Outside your places"]


def test_saving_search_settings_rejects_too_many_words(client):
    body = _search_body(
        client.get("/profile").json(),
        search_queries=[f"word {number}" for number in range(21)],
    )

    assert client.put("/profile/search", json=body).status_code == 422


def test_plan_for_the_example_profile(client):
    plan = _plan(client)

    assert plan["cv_name"] == "Example CV"
    assert plan["words_from"] == "cv"
    assert plan["search_words"]
    assert plan["place_labels"] == [
        "Auckland (region)", "Wellington (region)", "Remote jobs in New Zealand",
    ]
    sources = _sources(plan)
    assert sources["trademe"]["state"] == "not_connected"
    assert sources["trademe"]["detail"] == "Connect it in Settings"
    assert sources["gmail"]["state"] == "not_connected"
    assert sources["gmail"]["detail"] == "Connect it in Settings"
    assert sources["examples"]["state"] == "ready"
    assert plan["problems"] == []


def test_plan_labels_places(client):
    _save_search(
        client, regions=["Canterbury", "Christchurch", "Remote NZ", "Tokomaru Bay"]
    ).raise_for_status()

    assert _plan(client)["place_labels"] == [
        "Canterbury (region)", "Christchurch", "Remote jobs in New Zealand", "Tokomaru Bay",
    ]


def test_plan_labels_all_of_new_zealand_when_nothing_is_chosen(client):
    _save_search(client, regions=[]).raise_for_status()

    assert _plan(client)["place_labels"] == ["All of New Zealand"]


def test_plan_reports_missing_search_words(client):
    profile = client.get("/profile").json()
    body = {**profile, "titles": [], "skills": [], "search_queries": []}
    client.put("/profile", json=body).raise_for_status()

    problems = _plan(client)["problems"]

    assert (
        "No search words: add job titles or skills to your CV, or type search words" in problems
    )


def test_plan_writes_nothing(client, conn):
    profile_id = profiles_repo.first_profile_id(conn)
    usage = {"date": TODAY.isoformat(), "count": 3}
    employers_repo.update_data(conn, profile_id, {"places_usage": usage})
    conn.commit()
    runs_before = conn.execute("select count(*) as n from graph_runs").fetchone()["n"]

    client.get("/runs/lead/plan").raise_for_status()

    conn.commit()
    runs_after = conn.execute("select count(*) as n from graph_runs").fetchone()["n"]
    assert runs_after == runs_before
    assert employers_repo.load_data(conn, profile_id)["places_usage"] == usage


def test_plan_counts_maps_searches_left_today(database_url, tmp_path, conn):
    profile_id = profiles_repo.first_profile_id(conn)
    employers_repo.update_data(
        conn, profile_id, {"places_usage": {"date": TODAY.isoformat(), "count": 4}}
    )
    conn.commit()
    settings = _settings(
        database_url, tmp_path, google_maps_api_key="test-key", max_nearby_searches_per_day=30
    )

    plan = search_plan_service.plan(conn, profile_id, settings, TODAY)

    maps = _sources(plan.model_dump())["maps"]
    assert maps["state"] == "ready"
    assert maps["detail"] == "26 of 30 searches left today"


def test_plan_gmail_needs_a_claude_key(database_url, tmp_path, conn):
    profile_id = profiles_repo.first_profile_id(conn)
    settings = _settings(
        database_url, tmp_path, email_enabled=True, email_address="me@example.com",
        email_app_password="app-password",
    )

    plan = search_plan_service.plan(conn, profile_id, settings, TODAY)

    gmail = _sources(plan.model_dump())["gmail"]
    assert gmail["state"] == "not_connected"
    assert gmail["detail"] == "Reading alert emails needs a Claude key"


def test_plan_counts_boards_and_employer_websites(database_url, tmp_path, conn):
    profile_id = profiles_repo.first_profile_id(conn)
    board = {"platform": "greenhouse", "token": "examplecompany", "company": "Example Co"}
    conn.execute(
        "update settings set data_sources = jsonb_set(data_sources, '{boards}', %s::jsonb) "
        "where profile_id = %s",
        (json.dumps([board]), profile_id),
    )
    conn.commit()
    settings = _settings(database_url, tmp_path)

    plan = search_plan_service.plan(conn, profile_id, settings, TODAY)

    sources = _sources(plan.model_dump())
    assert sources["boards"]["state"] == "ready"
    assert sources["boards"]["detail"] == "1 board"
    assert sources["employer_sites"]["state"] == "off"
    assert sources["employer_sites"]["detail"] == "No employer websites saved yet"
