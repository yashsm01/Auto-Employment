"""The Shortlist list API: the shortlisted jobs, filtered, sorted and paged on the server."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.deps import get_sections_chain, get_settings
from app.main import create_app
from app.repositories import profiles_repo
from app.services import coverage_service

pytestmark = pytest.mark.postgres


@pytest.fixture
def client(database_url, tmp_path):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        database_url=database_url, upload_dir=tmp_path, _env_file=None
    )
    app.dependency_overrides[get_sections_chain] = lambda: None
    with TestClient(app) as test_client:
        yield test_client


def _add(
    conn,
    *,
    title,
    location="Auckland",
    region="Auckland",
    source="trademe",
    company="Made Up Company Ltd",
    score=80,
    created_at=None,
    external_id=None,
):
    """Store a shortlisted job for the example profile. Returns the application id."""
    profile_id = profiles_repo.first_profile_id(conn)
    company_id = conn.execute(
        "insert into companies (name) values (%s) "
        "on conflict (name_key) do update set name = excluded.name returning id",
        (company,),
    ).fetchone()["id"]
    job = conn.execute(
        "insert into jobs (company_id, source, external_id, title, location, region, url, "
        "dedupe_hash) values (%s, %s, %s, %s, %s, %s, %s, %s) returning id",
        (
            company_id, source, external_id or f"job-{uuid4()}", title, location, region,
            "https://example.com/jobs/1", f"hash-{uuid4()}",
        ),
    ).fetchone()
    application = conn.execute(
        "insert into applications (profile_id, job_id, status, score, created_at) "
        "values (%s, %s, 'shortlisted', %s, %s) returning id",
        (profile_id, job["id"], score, created_at or datetime.now(UTC)),
    ).fetchone()
    conn.commit()
    return application["id"]


def _page(client, **params):
    response = client.get("/shortlist", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _titles(body):
    return [item["title"] for item in body["items"]]


def test_the_shortlist_is_paged_with_a_total(client, conn):
    for number in range(30):
        _add(conn, title=f"Role {number:02d}")

    first = _page(client)
    second = _page(client, page=2)

    assert len(first["items"]) == 25
    assert len(second["items"]) == 5
    assert first["total"] == second["total"] == 30
    assert (first["page"], first["page_size"]) == (1, 25)
    assert second["page"] == 2


def test_filters_and_counts(client, conn):
    _add(conn, title="Auckland Trade Me", score=90, location="Auckland", source="trademe")
    _add(conn, title="Auckland Alert", score=80, location="Auckland", source="gmail_alert")
    _add(conn, title="Wellington Trade Me", score=60, location="Wellington",
         region="Wellington", source="trademe")

    by_place = _page(client, place="Auckland")
    assert _titles(by_place) == ["Auckland Trade Me", "Auckland Alert"]
    source_counts = {o["label"]: o["count"] for o in by_place["options"]["source"]}
    assert source_counts == {"Trade Me": 1, "Job alert email": 1}

    by_source = _page(client, source="trademe")
    place_counts = {o["value"]: o["count"] for o in by_source["options"]["place"]}
    assert place_counts == {"Auckland": 1, "Wellington": 1}

    high = _page(client, min_score=80)
    assert _titles(high) == ["Auckland Trade Me", "Auckland Alert"]
    assert high["total"] == 2


def test_sorted_by_score_then_newest_by_default(client, conn):
    now = datetime.now(UTC)
    _add(conn, title="Eighty Older", score=80, created_at=now - timedelta(days=2))
    _add(conn, title="Eighty Newer", score=80, created_at=now - timedelta(days=1))
    _add(conn, title="Ninety", score=90, created_at=now - timedelta(days=5))
    _add(conn, title="Fifty", score=50, created_at=now)

    assert _titles(_page(client)) == ["Ninety", "Eighty Newer", "Eighty Older", "Fifty"]


def test_sorted_by_when_found_oldest_first(client, conn):
    now = datetime.now(UTC)
    _add(conn, title="Newest", score=90, created_at=now)
    _add(conn, title="Oldest", score=10, created_at=now - timedelta(days=3))
    _add(conn, title="Middle", score=50, created_at=now - timedelta(days=1))

    body = _page(client, sort="found", dir="asc")

    assert _titles(body) == ["Oldest", "Middle", "Newest"]


def test_an_ats_job_is_grouped_as_company_site_with_its_board_named(client, conn):
    _add(conn, title="Greenhouse Role", source="ats", external_id="greenhouse:made-up-123")

    body = _page(client)

    assert body["items"][0]["source"] == "Greenhouse"
    assert body["items"][0]["source_group"] == "Company site"
    assert {o["value"]: o["label"] for o in body["options"]["source"]} == {"ats": "Company site"}


def test_search_matches_the_title_or_the_company(client, conn):
    _add(conn, title="Forklift Driver", company="Example Freight Ltd")
    _add(conn, title="Warehouse Lead", company="Made Up Warehousing Ltd")
    _add(conn, title="Data Analyst", company="Sample Analytics Ltd")

    assert _titles(_page(client, q="forklift")) == ["Forklift Driver"]
    assert _titles(_page(client, q="WAREHOUSING")) == ["Warehouse Lead"]


def test_skill_coverage_is_worked_out_for_the_page_only(client, conn, monkeypatch):
    for number in range(30):
        _add(conn, title=f"Role {number:02d}")
    calls = []
    original = coverage_service.coverage

    def counting(*args, **kwargs):
        calls.append(args)
        return original(*args, **kwargs)

    monkeypatch.setattr(coverage_service, "coverage", counting)

    _page(client)

    assert len(calls) == 25


def test_bad_values_are_refused(client):
    assert client.get("/shortlist", params={"min_score": 101}).status_code == 422
    assert client.get("/shortlist", params={"sort": "bogus"}).status_code == 422
