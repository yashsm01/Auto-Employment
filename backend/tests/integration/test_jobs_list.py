"""The Jobs list API: every job a search found, grouped, filtered and explained."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.core.deps import get_settings
from app.main import create_app
from app.repositories import events_repo, profiles_repo

pytestmark = pytest.mark.postgres

NOT_SHORTLISTABLE_STATUS = "Only a turned-down or skipped job can be shortlisted."
NOT_SHORTLISTABLE_NZ = "A job outside New Zealand can't be shortlisted."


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
    return client.put("/profile/search", json=body).raise_for_status()


def _add(
    conn,
    *,
    title,
    location="Auckland",
    region="Auckland",
    source="trademe",
    company="Made Up Company Ltd",
    status="closed",
    score=0,
    applied=False,
    created_at=None,
    skipped=False,
    note=None,
    external_id=None,
):
    """Store a job and its application for the example profile. Returns the application id."""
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
        "insert into applications (profile_id, job_id, status, score, applied_at, created_at) "
        "values (%s, %s, %s, %s, %s, %s) returning id",
        (
            profile_id, job["id"], status, score,
            datetime.now(UTC) if applied else None,
            created_at or datetime.now(UTC),
        ),
    ).fetchone()
    application_id = application["id"]
    if skipped:
        conn.execute(
            "insert into feedback (application_id, action) values (%s, 'skip')", (application_id,)
        )
    if note is not None:
        events_repo.add(conn, "note", application_id=application_id, payload={"text": note})
    conn.commit()
    return application_id


def _items(client, **params):
    response = client.get("/applications", params=params)
    assert response.status_code == 200, response.text
    return response.json()["items"]


def _by_title(items):
    return {item["title"]: item for item in items}


def _counts(body):
    """The status counts of a list reply, keyed by status value."""
    return {option["value"]: option["count"] for option in body["options"]["status"]}


def test_each_job_is_in_one_group_with_its_reason(client, conn):
    _save_search(client, regions=["Auckland"], shortlist_threshold=70)
    _add(conn, title="Shortlisted Role", status="shortlisted", score=85)
    _add(conn, title="No Skills Role", score=0)
    _add(conn, title="Low Score Role", score=40)
    _add(conn, title="Ponda Role", source="gmail_alert", location="Ponda, Goa", region="", score=60)
    _add(conn, title="Dunedin Role", location="Dunedin", region="Otago", score=50)
    _add(conn, title="Old Area Role", score=80, note="Outside your areas")
    _add(conn, title="Closed Note Role", score=80, note="Closed: the job is outside New Zealand")
    _add(conn, title="Skipped Role", score=30, skipped=True)
    _add(conn, title="Applied Role", score=75, applied=True)

    items = _by_title(_items(client))

    assert items["Shortlisted Role"]["group"] == "shortlisted"
    assert items["Shortlisted Role"]["reason"] == "Waiting for your decision"
    assert items["No Skills Role"]["group"] == "turned_down"
    assert items["No Skills Role"]["reason"] == "No skills in common with your CV"
    assert items["Low Score Role"]["reason"] == "Scored 40, below your shortlist score of 70"
    assert items["Ponda Role"]["reason"] == "Outside New Zealand"
    assert items["Ponda Role"]["can_shortlist"] is False
    assert items["Dunedin Role"]["reason"] == "Outside your places"
    assert items["Dunedin Role"]["can_shortlist"] is True
    assert items["Old Area Role"]["reason"] == "Closed when it was outside your places"
    assert items["Closed Note Role"]["reason"] == "Closed: the job is outside New Zealand"
    assert items["Skipped Role"]["group"] == "skipped"
    assert items["Skipped Role"]["reason"] == "Skipped by you"
    assert items["Applied Role"]["group"] == "closed_after_applying"
    assert items["Applied Role"]["reason"] == "Closed after applying"
    assert items["Applied Role"]["can_shortlist"] is False


def test_an_ats_job_is_grouped_as_company_site_with_its_board_named(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Greenhouse Job", source="ats", external_id="greenhouse:made-up-9", score=0)

    item = _by_title(_items(client))["Greenhouse Job"]

    assert item["source_label"] == "Greenhouse"
    assert item["source_group"] == "Company site"


def test_counts_and_total_follow_the_filters_not_the_page(client, conn):
    _save_search(client, regions=["Auckland"])
    for number in range(30):
        _add(conn, title=f"Turned Down {number:02d}", score=0)

    first = client.get("/applications", params={"page_size": 25, "page": 1}).json()
    second = client.get("/applications", params={"page_size": 25, "page": 2}).json()
    third = client.get("/applications", params={"page_size": 25, "page": 3}).json()

    assert len(first["items"]) == 25
    assert len(second["items"]) == 5
    assert first["total"] == second["total"] == 30
    assert _counts(first) == _counts(second)
    assert _counts(first)["turned_down"] == 30
    assert first["total"] == 30
    assert third["items"] == []
    assert third["total"] == 30


def test_counts_ignore_the_status_filter(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Turned Down Role", score=0)
    _add(conn, title="Shortlisted Role", status="shortlisted", score=90)

    body = client.get("/applications", params={"status": "turned_down"}).json()
    everything = client.get("/applications").json()

    assert body["total"] == 1
    assert _counts(body)["shortlisted"] == 1
    assert _counts(body)["in_play"] == 1
    assert everything["total"] == 2


def test_filters(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Score Thirty", score=30)
    _add(conn, title="Score Sixty", score=60)
    _add(conn, title="Score Ninety", score=90)
    _add(conn, title="Gmail Role", source="gmail_alert", score=10)
    _add(conn, title="Remote Role", location="Remote NZ", region="", score=10)
    _add(conn, title="Old Role", score=10, created_at=datetime.now(UTC) - timedelta(days=10))
    _add(conn, title="Forklift Driver", company="Example Freight Ltd", score=10)
    _add(conn, title="Warehouse 50% Lead", score=10)
    _add(conn, title="Warehouse 500 Lead", score=10)

    def titles(**params):
        return {item["title"] for item in _items(client, **params)}

    scored = titles(min_score=50, max_score=80)
    assert "Score Sixty" in scored
    assert "Score Thirty" not in scored
    assert "Score Ninety" not in scored
    assert titles(source="gmail_alert") == {"Gmail Role"}
    assert titles(town="Remote") == {"Remote Role"}
    assert "Old Role" not in titles(found_within_days=7)
    assert "Score Sixty" in titles(found_within_days=7)
    assert titles(q="freight") == {"Forklift Driver"}
    assert titles(q="FREIGHT") == {"Forklift Driver"}
    assert titles(q="50%") == {"Warehouse 50% Lead"}


def test_sorting_by_score_puts_unscored_last(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Sixty", status="found", score=60)
    _add(conn, title="Unscored", status="found", score=None)
    _add(conn, title="Ninety", status="found", score=90)

    items = _items(client, sort="score")

    assert [item["score"] for item in items] == [90, 60, None]


def test_filter_options_list_every_choice(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Trade Me Role", score=0)
    _add(conn, title="Alert Role", source="gmail_alert", location="Remote NZ", region="", score=0)

    everything = client.get("/applications").json()["options"]
    searched = client.get("/applications", params={"q": "nothing matches this"}).json()

    assert {"value": "trademe", "label": "Trade Me", "count": 1} in everything["source"]
    assert {"value": "gmail_alert", "label": "Job alert email", "count": 1} in everything["source"]
    towns = [option["value"] for option in everything["town"]]
    assert towns == sorted(towns)
    assert "Remote" in towns
    assert "Auckland" in towns
    assert [option["value"] for option in searched["options"]["source"]] == [
        option["value"] for option in everything["source"]
    ]
    assert all(option["count"] == 0 for option in searched["options"]["source"])


def test_source_and_place_counts_keep_the_other_filters(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Auckland Trade Me", source="trademe", location="Auckland", region="Auckland")
    _add(conn, title="Auckland Alert", source="gmail_alert", location="Auckland", region="Auckland")
    _add(
        conn, title="Wellington Trade Me", source="trademe", location="Wellington",
        region="Wellington",
    )

    body = client.get("/applications", params={"town": "Auckland"}).json()
    options = body["options"]

    assert {option["value"]: option["count"] for option in options["source"]} == {
        "trademe": 1,
        "gmail_alert": 1,
    }
    assert {option["value"]: option["count"] for option in options["town"]} == {
        "Auckland": 2,
        "Wellington": 1,
    }
    assert {item["title"] for item in body["items"]} == {"Auckland Trade Me", "Auckland Alert"}


def test_found_counts(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Recent Role", score=10)
    _add(conn, title="Ten Day Role", score=10, created_at=datetime.now(UTC) - timedelta(days=10))
    _add(conn, title="Forty Day Role", score=10, created_at=datetime.now(UTC) - timedelta(days=40))

    body = client.get("/applications").json()
    chosen = client.get("/applications", params={"found_within_days": 7}).json()

    assert [option["value"] for option in body["options"]["found"]] == ["7", "30"]
    assert {option["value"]: option["count"] for option in body["options"]["found"]} == {
        "7": 1,
        "30": 2,
    }
    assert {item["title"] for item in chosen["items"]} == {"Recent Role"}
    assert {option["value"]: option["count"] for option in chosen["options"]["found"]} == {
        "7": 1,
        "30": 2,
    }


def test_newest_can_be_reversed(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Old Role", score=10, created_at=datetime.now(UTC) - timedelta(days=5))
    _add(conn, title="New Role", score=10, created_at=datetime.now(UTC) - timedelta(days=1))

    newest_first = [item["title"] for item in _items(client, sort="newest")]
    oldest_first = [item["title"] for item in _items(client, sort="newest", dir="asc")]

    assert newest_first == ["New Role", "Old Role"]
    assert oldest_first == ["Old Role", "New Role"]


def test_score_sort_keeps_unscored_jobs_last_both_ways(client, conn):
    _save_search(client, regions=["Auckland"])
    _add(conn, title="Sixty", status="found", score=60)
    _add(conn, title="Unscored", status="found", score=None)
    _add(conn, title="Ninety", status="found", score=90)

    descending = [item["score"] for item in _items(client, sort="score", dir="desc")]
    ascending = [item["score"] for item in _items(client, sort="score", dir="asc")]

    assert descending == [90, 60, None]
    assert ascending == [60, 90, None]


def test_bad_dir_is_refused(client):
    assert client.get("/applications", params={"sort": "score", "dir": "up"}).status_code == 422


def test_shortlist_anyway(client, conn):
    _save_search(client, regions=["Auckland"])
    application_id = _add(conn, title="Turned Down Role", score=0)

    response = client.post(f"/applications/{application_id}/shortlist")

    assert response.status_code == 200
    assert response.json() == {"id": str(application_id), "status": "shortlisted"}
    event_types = [event["type"] for event in events_repo.for_application(conn, application_id)]
    assert "shortlisted" in event_types
    shortlisted = client.get("/applications", params={"status": "shortlisted"}).json()["items"]
    assert [item["title"] for item in shortlisted] == ["Turned Down Role"]
    assert shortlisted[0]["reason"] == "Waiting for your decision"
    on_shortlist = client.get("/shortlist")
    assert on_shortlist.status_code == 200, on_shortlist.text
    assert [item["id"] for item in on_shortlist.json()["items"]] == [str(application_id)]

    again = client.post(f"/applications/{application_id}/shortlist")

    assert again.status_code == 409
    assert again.json()["detail"] == NOT_SHORTLISTABLE_STATUS


def test_shortlist_anyway_refuses(client, conn):
    _save_search(client, regions=["Auckland"])
    applied = _add(conn, title="Applied Role", score=80, applied=True)
    ponda = _add(
        conn, title="Ponda Role", source="gmail_alert", location="Ponda, Goa", region="", score=60
    )

    applied_response = client.post(f"/applications/{applied}/shortlist")
    ponda_response = client.post(f"/applications/{ponda}/shortlist")
    missing_response = client.post(f"/applications/{uuid4()}/shortlist")

    assert applied_response.status_code == 409
    assert applied_response.json()["detail"] == NOT_SHORTLISTABLE_STATUS
    assert ponda_response.status_code == 409
    assert ponda_response.json()["detail"] == NOT_SHORTLISTABLE_NZ
    assert missing_response.status_code == 404
    assert missing_response.json()["detail"] == "Application not found"


def test_bad_query_values_are_rejected(client):
    assert client.get("/applications", params={"page": 0}).status_code == 422
    assert client.get("/applications", params={"page_size": 101}).status_code == 422
    assert client.get("/applications", params={"status": "bogus"}).status_code == 422
    assert client.get("/applications", params={"min_score": 101}).status_code == 422


def test_shortlist_anyway_stands_after_a_places_change(client, conn):
    _save_search(client, regions=["Auckland"])
    application_id = _add(
        conn, title="Dunedin Role", location="Dunedin", region="Otago", score=50
    )
    assert client.post(f"/applications/{application_id}/shortlist").status_code == 200

    saved = _save_search(client, regions=["Canterbury"])

    assert saved.status_code == 200, saved.text
    status = conn.execute(
        "select status from applications where id = %s", (application_id,)
    ).fetchone()["status"]
    assert status == "shortlisted"
    notes = [
        event["payload"]["text"]
        for event in events_repo.for_application(conn, application_id)
        if event["type"] == "note"
    ]
    assert "Outside your places" not in notes
