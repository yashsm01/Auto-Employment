"""The Activity feed: what the app did for this profile, newest first. Made-up data only."""

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app.core.config import Settings
from app.core.deps import get_settings
from app.main import create_app
from app.repositories import activity_repo, outbox_repo, profiles_repo

pytestmark = pytest.mark.postgres

# 22:00 on 27 November in New Zealand (UTC+13). The NZ day began at 11:00 UTC on 26 November.
NOW = datetime(2026, 11, 27, 9, 0, tzinfo=UTC)
PLAIN_ADVERT = "Build services with Python, FastAPI and SQL."


class _PinnedClock(datetime):
    """Stands in for datetime in the activity route so the range is fixed."""

    @classmethod
    def now(cls, tz=None):
        return NOW


@pytest.fixture
def settings(database_url, tmp_path) -> Settings:
    return Settings(database_url=database_url, upload_dir=tmp_path, _env_file=None)


@pytest.fixture
def client(settings, monkeypatch):
    monkeypatch.setattr("app.api.activity.datetime", _PinnedClock)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as test_client:
        yield test_client


def _profile(conn) -> str:
    return str(profiles_repo.first_profile_id(conn))


def _company(conn, name: str) -> str:
    return conn.execute(
        "insert into companies (name) values (%s) returning id", (name,)
    ).fetchone()["id"]


def _job(conn, company_id, *, title="Junior Python Developer", description=PLAIN_ADVERT,
         source="trademe", external_id=None) -> str:
    key = str(uuid4())
    external_id = external_id or key
    return conn.execute(
        "insert into jobs (company_id, source, external_id, title, description, url, dedupe_hash) "
        "values (%s, %s, %s, %s, %s, %s, %s) returning id",
        (company_id, source, external_id, title, description,
         f"https://jobs.example.invalid/{key}", key),
    ).fetchone()["id"]


def _application(conn, profile_id, job_id, *, status="sent", kind="advert", apply_method="email",
                 auto_at=None, next_follow_up=None) -> str:
    row = conn.execute(
        "insert into applications (profile_id, job_id, status, kind, apply_method, "
        "auto_approved_at, next_follow_up) values (%s, %s, %s, %s, %s, %s, %s) returning id",
        (profile_id, job_id, status, kind, apply_method, auto_at, next_follow_up),
    ).fetchone()
    return str(row["id"])  # the JSON feed carries ids as strings


def _outbox(conn, application_id, *, sent_at=None, scheduled_at=None, kind="application",
            status="sent", to="hiring@example-freight.invalid", error=None) -> str:
    row = conn.execute(
        "insert into outbox (application_id, channel, kind, to_address, subject, body, status, "
        "sent_at, scheduled_at, error) values (%s, 'email', %s, %s, 'Junior Python Developer', "
        "'Kia ora', %s, %s, %s, %s) returning id",
        (application_id, kind, to, status, sent_at, scheduled_at or sent_at or NOW, error),
    ).fetchone()
    return str(row["id"])


def _event(conn, application_id, event_type: str, at: datetime, payload: dict | None = None):
    conn.execute(
        "insert into events (application_id, type, payload, created_at) values (%s, %s, %s, %s)",
        (application_id, event_type, Jsonb(payload or {}), at),
    )


def _notification(conn, profile_id, *, kind, text, status, dedupe_key, at, error=None):
    conn.execute(
        "insert into notifications (profile_id, kind, text, status, dedupe_key, error, "
        "created_at, sent_at) values (%s, %s, %s, %s, %s, %s, %s, %s)",
        (profile_id, kind, text, status, dedupe_key, error, at,
         at if status == "sent" else None),
    )


def _lead_run(conn, *, at: datetime, output: dict, status="ok", error=None):
    conn.execute(
        "insert into graph_runs (graph, status, output, error, started_at, finished_at) "
        "values ('lead', %s, %s, %s, %s, %s)",
        (status, Jsonb(output), error, at - timedelta(minutes=5), at),
    )


def _items(client, **params) -> list[dict]:
    response = client.get("/activity", params=params)
    assert response.status_code == 200, response.text
    return response.json()["items"]


def _for_application(items: list[dict], application_id: str) -> dict:
    return next(item for item in items if item["application_id"] == application_id)


def test_an_auto_mode_email_shows_its_sources(conn, client):
    profile = _profile(conn)
    company = _company(conn, "Example Freight Ltd")
    advert = "Build services in Python. Email hiring@example-freight.invalid to apply."
    job = _job(conn, company, description=advert)
    app = _application(conn, profile, job, auto_at=NOW)
    _outbox(conn, app, sent_at=NOW - timedelta(hours=1))
    conn.commit()

    item = _for_application(_items(client), app)

    assert item["kind"] == "email"
    assert item["status"] == "sent"
    assert item["job_source"] == "Trade Me"
    assert item["address_source"] == "the advert"
    assert item["approved_by"] == "auto"
    assert item["company"] == "Example Freight Ltd"
    assert item["to"] == "hiring@example-freight.invalid"


@pytest.mark.parametrize(
    ("source", "external_id", "label"),
    [
        ("ats", "greenhouse:example-freight:42", "Greenhouse"),
        ("ats", "site:example-freight.invalid", "Employer website via Google Maps"),
        ("nearby", "place:example-freight", "Google Maps"),
    ],
)
def test_an_email_names_the_job_board_like_the_pipeline(conn, client, source, external_id, label):
    profile = _profile(conn)
    job = _job(conn, _company(conn, f"Board {external_id} Ltd"), source=source,
               external_id=external_id)
    app = _application(conn, profile, job)
    _outbox(conn, app, sent_at=NOW - timedelta(hours=1))
    conn.commit()

    item = _for_application(_items(client), app)

    assert item["job_source"] == label


def test_a_typed_address_says_typed_by_you(conn, client):
    profile = _profile(conn)
    job = _job(conn, _company(conn, "Typed Address Ltd"))
    app = _application(conn, profile, job, auto_at=None)
    _outbox(conn, app, sent_at=NOW - timedelta(hours=1))
    conn.commit()

    item = _for_application(_items(client), app)

    assert item["address_source"] == "typed by you"
    assert item["approved_by"] == "you"


def test_an_address_from_company_facts_names_its_source(conn, client):
    profile = _profile(conn)
    company = _company(conn, "Facts Ltd")
    conn.execute(
        "insert into company_facts (company_id, field, value, source, confidence) "
        "values (%s, 'email', 'jobs@facts.example.invalid', 'website', 'high')",
        (company,),
    )
    job = _job(conn, company, description="Build services in Python.")
    app = _application(conn, profile, job)
    _outbox(conn, app, sent_at=NOW - timedelta(hours=1), to="jobs@facts.example.invalid")
    conn.commit()

    item = _for_application(_items(client), app)

    assert item["address_source"] == "their website"


def test_follow_ups_are_numbered(conn, client):
    profile = _profile(conn)
    job = _job(conn, _company(conn, "Follow Up Ltd"))
    app = _application(conn, profile, job)
    _outbox(conn, app, sent_at=NOW - timedelta(days=3))
    _outbox(conn, app, kind="follow_up", sent_at=NOW - timedelta(days=2))
    _outbox(conn, app, kind="follow_up", sent_at=NOW - timedelta(days=1))
    conn.commit()

    items = _items(client, kind="follow_ups", range="all")
    by_time = sorted(items, key=lambda item: item["at"])

    assert len(items) == 2
    assert {item["kind"] for item in items} == {"follow_up"}
    assert [item["follow_up_number"] for item in by_time] == [1, 2]
    assert by_time[0]["at"] < by_time[1]["at"]


def test_whatsapp_items_show_failures_and_link_jobs(conn, client):
    profile = _profile(conn)
    job = _job(conn, _company(conn, "Whatsapp Ltd"), title="Data Analyst")
    app = _application(conn, profile, job)
    _notification(conn, profile, kind="auto_sent", text="Auto mode is sending your enquiry.",
                  status="failed", dedupe_key=f"auto-sent:{app}", at=NOW - timedelta(hours=2),
                  error="Twilio said no")
    _notification(conn, profile, kind="daily_summary", text="Today: 3 emails sent.",
                  status="sent", dedupe_key="daily-summary:2026-11-27",
                  at=NOW - timedelta(hours=1))
    conn.commit()

    items = _items(client, kind="whatsapp")
    linked = next(item for item in items if item["application_id"] == app)
    summary = next(item for item in items if item["application_id"] is None)

    assert linked["status"] == "failed"
    assert linked["error"] == "Twilio said no"
    assert linked["job_title"] == "Data Analyst"
    assert linked["company"] == "Whatsapp Ltd"
    assert linked["text"] == "Auto mode is sending your enquiry."
    assert summary["status"] == "sent"
    assert summary["text"] == "Today: 3 emails sent."


def test_today_is_the_nz_day(conn, client):
    profile = _profile(conn)
    job = _job(conn, _company(conn, "Day Ltd"))
    # 11:30 UTC on 26 November is 00:30 on 27 November in New Zealand.
    early = _application(conn, profile, job)
    _outbox(conn, early, sent_at=datetime(2026, 11, 26, 11, 30, tzinfo=UTC))
    # 20:00 on 26 November in New Zealand is 07:00 UTC, the day before.
    late = _application(conn, profile, _job(conn, _company(conn, "Yesterday Ltd")))
    _outbox(conn, late, sent_at=datetime(2026, 11, 26, 7, 0, tzinfo=UTC))
    conn.commit()

    today_ids = {item["application_id"] for item in _items(client, range="today")}

    assert early in today_ids
    assert late not in today_ids


def test_filters_and_summary(conn, client):
    profile = _profile(conn)
    recent = NOW - timedelta(hours=2)
    sent_app = _application(conn, profile, _job(conn, _company(conn, "Sent Ltd")))
    _outbox(conn, sent_app, sent_at=recent)
    follow_app = _application(conn, profile, _job(conn, _company(conn, "Follow Ltd")))
    _outbox(conn, follow_app, sent_at=recent - timedelta(days=1))
    _outbox(conn, follow_app, kind="follow_up", sent_at=recent)
    replied_app = _application(conn, profile, _job(conn, _company(conn, "Replied Ltd")),
                               status="replied")
    _outbox(conn, replied_app, sent_at=recent - timedelta(days=2))
    _event(conn, replied_app, "replied", recent, {"text": "Thanks, we will call."})
    bounced_app = _application(conn, profile, _job(conn, _company(conn, "Bounce Ltd")))
    bounced_outbox = _outbox(conn, bounced_app, sent_at=recent)
    outbox_repo.mark_bounced(
        conn, bounced_outbox, bounced_app,
        "Bounced: hiring@example-freight.invalid does not accept email.",
    )
    conn.commit()

    emails = _items(client, kind="emails")
    replies = _items(client, kind="replies")
    summary = client.get("/activity", params={"range": "today"}).json()["summary"]

    assert {item["kind"] for item in emails} == {"email"}
    assert {item["application_id"] for item in emails} == {sent_app, bounced_app}
    assert {item["kind"] for item in replies} == {"reply", "email"}
    assert {item["status"] for item in replies if item["kind"] == "email"} == {"bounced"}
    assert summary == {
        "emails_sent": 1,
        "follow_ups_sent": 1,
        "replies": 1,
        "bounces": 1,
        "whatsapp_sent": 0,
        "whatsapp_failed": 0,
        "whatsapp_to_employers": 0,
    }


def test_coming_up_lists_queued_follow_ups_and_waiting_jobs(conn, client):
    profile = _profile(conn)
    queued_app = _application(conn, profile, _job(conn, _company(conn, "Queued Ltd")),
                              status="sent")
    _outbox(conn, queued_app, kind="follow_up", status="queued", sent_at=None,
            scheduled_at=NOW + timedelta(days=2))
    draft_app = _application(conn, profile, _job(conn, _company(conn, "Draft Ltd")),
                             status="sent")
    _outbox(conn, draft_app, status="draft", sent_at=None, scheduled_at=NOW + timedelta(days=2))
    due_app = _application(conn, profile, _job(conn, _company(conn, "Due Ltd")),
                           next_follow_up=NOW.date() + timedelta(days=3))
    _outbox(conn, due_app, sent_at=NOW - timedelta(days=4))
    waiting_app = _application(conn, profile, _job(conn, _company(conn, "Waiting Ltd")),
                               status="approved", apply_method=None)
    conn.commit()

    coming_up = client.get("/activity").json()["coming_up"]

    queued = next(e for e in coming_up["queued"] if e["application_id"] == queued_app)
    assert queued["status"] == "queued"
    assert queued["kind"] == "follow_up"
    assert queued["company"] == "Queued Ltd"
    due = next(f for f in coming_up["follow_ups_due"] if f["application_id"] == due_app)
    assert due["due"] == str(NOW.date() + timedelta(days=3))
    waiting = next(w for w in coming_up["waiting_for_email"] if w["application_id"] == waiting_app)
    assert waiting["company"] == "Waiting Ltd"

    assert draft_app not in {e["application_id"] for e in coming_up["queued"]}
    drafts = _items(client, kind="emails")
    assert _for_application(drafts, draft_app)["status"] == "draft"


def test_search_runs_show_each_source(conn, client):
    _lead_run(conn, at=NOW - timedelta(hours=3), output={
        "shortlisted": 2,
        "sources": [
            {"source": "Trade Me", "jobs": 4, "status": "ok", "detail": None},
            {"source": "Gmail job alerts", "jobs": 0, "status": "not_connected", "detail": None},
            {"source": "Google Maps", "jobs": 0, "status": "ok",
             "detail": "Found 43 employers to check"},
        ],
    })
    conn.commit()

    searches = _items(client, kind="searches")

    assert len(searches) == 1
    assert searches[0]["kind"] == "search"
    assert searches[0]["shortlisted"] == 2
    assert [s["source"] for s in searches[0]["sources"]] == [
        "Trade Me", "Gmail job alerts", "Google Maps",
    ]
    assert searches[0]["sources"][1]["status"] == "not_connected"
    assert searches[0]["sources"][2]["detail"] == "Found 43 employers to check"


def test_search_run_reports_fetched_jobs_and_the_drops_it_counts(conn, client):
    _lead_run(conn, at=NOW - timedelta(hours=3), output={
        "fetched": 132,
        "dropped": {"already_seen": 130, "wrong_region": 2, "bogus": 5, "low_pay": "x"},
    })
    conn.commit()

    searches = _items(client, kind="searches")

    assert searches[0]["fetched"] == 132
    assert searches[0]["dropped"] == {"already_seen": 130, "wrong_region": 2}


def test_search_run_without_a_fetched_count_shows_none(conn, client):
    _lead_run(conn, at=NOW - timedelta(hours=3), output={"shortlisted": 0})
    conn.commit()

    searches = _items(client, kind="searches")

    assert searches[0]["fetched"] is None
    assert searches[0]["dropped"] == {}


def test_another_profiles_activity_is_not_shown(conn, client):
    other = conn.execute(
        "insert into profiles (full_name) values ('Another Person') returning id"
    ).fetchone()["id"]
    other_app = _application(conn, other, _job(conn, _company(conn, "Other Ltd")))
    _outbox(conn, other_app, sent_at=NOW - timedelta(hours=1))
    _notification(conn, other, kind="auto_sent", text="Other person.", status="sent",
                  dedupe_key=f"auto-sent:{other_app}", at=NOW - timedelta(hours=1))
    conn.commit()

    items = _items(client)

    assert other_app not in {item["application_id"] for item in items}
    assert not any(item["text"] == "Other person." for item in items)


def test_unknown_range_is_rejected(client):
    assert client.get("/activity", params={"range": "month"}).status_code == 422
    assert client.get("/activity", params={"kind": "bogus"}).status_code == 422


def test_an_email_saved_on_the_company_is_not_typed_by_you(conn, client):
    profile = _profile(conn)
    conn.execute("insert into companies (name, email) values (%s, %s)",
                 ("Saved Details Ltd", "jobs@saved.example.invalid"))
    company = conn.execute("select id from companies where name = 'Saved Details Ltd'"
                           ).fetchone()["id"]
    job = _job(conn, company, description="Build services in Python.")
    app = _application(conn, profile, job)
    _outbox(conn, app, sent_at=NOW - timedelta(hours=1), to="jobs@saved.example.invalid")
    conn.commit()

    item = _for_application(_items(client), app)

    assert item["address_source"] == "the employer's saved details"


def test_last_7_days_range(conn, client):
    profile = _profile(conn)
    six_days = _application(conn, profile, _job(conn, _company(conn, "Six Days Ltd")))
    _outbox(conn, six_days, sent_at=NOW - timedelta(days=6))
    eight_days = _application(conn, profile, _job(conn, _company(conn, "Eight Days Ltd")))
    _outbox(conn, eight_days, sent_at=NOW - timedelta(days=8))
    conn.commit()

    week_ids = {item["application_id"] for item in _items(client, range="week")}
    all_ids = {item["application_id"] for item in _items(client, range="all")}

    assert six_days in week_ids
    assert eight_days not in week_ids
    assert {six_days, eight_days} <= all_ids


def test_feed_keeps_the_newest_rows_and_summary_counts_all(conn, client, monkeypatch):
    # A small row limit keeps the test quick; the real limit is activity_repo.ROW_LIMIT.
    monkeypatch.setattr(activity_repo, "ROW_LIMIT", 200)
    profile = _profile(conn)
    total = 205
    for minutes in range(total):
        app = _application(conn, profile, _job(conn, _company(conn, f"Bulk {minutes} Ltd")))
        _outbox(conn, app, sent_at=NOW - timedelta(minutes=minutes))
    conn.commit()

    response = client.get("/activity", params={"range": "all", "page_size": 100}).json()
    items = response["items"]

    assert response["total"] == 200
    assert len(items) == 100
    assert response["summary"]["emails_sent"] == total
    assert items[0]["at"] > items[-1]["at"]
    assert datetime.fromisoformat(items[-1]["at"]) == NOW - timedelta(minutes=99)


def test_week_is_the_last_seven_days_of_24_hours(conn, client):
    # NOW is 22:00 in New Zealand, so a calendar-day window would start at NZ midnight six days
    # back, 11:00 UTC on 20 November. Seven days of 24 hours starts at 09:00 UTC on 20 November.
    profile = _profile(conn)
    inside = _application(conn, profile, _job(conn, _company(conn, "Inside Week Ltd")))
    _outbox(conn, inside, sent_at=NOW - timedelta(days=7) + timedelta(hours=1))
    outside = _application(conn, profile, _job(conn, _company(conn, "Outside Week Ltd")))
    _outbox(conn, outside, sent_at=NOW - timedelta(days=7) - timedelta(hours=1))
    conn.commit()

    week_ids = {item["application_id"] for item in _items(client, range="week")}

    assert inside in week_ids
    assert outside not in week_ids


def test_the_repository_caps_each_list_at_the_row_limit(conn, client, monkeypatch):
    monkeypatch.setattr(activity_repo, "ROW_LIMIT", 200)
    profile = _profile(conn)
    for minutes in range(205):
        app = _application(conn, profile, _job(conn, _company(conn, f"Cap {minutes} Ltd")))
        _outbox(conn, app, sent_at=NOW - timedelta(minutes=minutes))
        _lead_run(conn, at=NOW - timedelta(minutes=minutes), output={"sources": []})
    conn.commit()

    assert len(activity_repo.email_rows(conn, profile, None)) == 200
    assert len(activity_repo.search_rows(conn, None)) == 200


def test_follow_up_numbers_count_follow_ups_outside_the_range(conn, client):
    profile = _profile(conn)
    app = _application(conn, profile, _job(conn, _company(conn, "Numbered Ltd")))
    _outbox(conn, app, sent_at=NOW - timedelta(days=3))
    _outbox(conn, app, kind="follow_up", sent_at=NOW - timedelta(days=2))
    _outbox(conn, app, kind="follow_up", sent_at=NOW - timedelta(hours=1))
    conn.commit()

    items = _items(client, kind="follow_ups", range="today")

    assert [item["follow_up_number"] for item in items] == [2]


def test_malformed_search_output_is_skipped_not_a_server_error(conn, client):
    _lead_run(conn, at=NOW - timedelta(hours=1), output=["not", "a", "record"])
    _lead_run(conn, at=NOW - timedelta(hours=2), output={"shortlisted": "many", "sources": "x"})
    _lead_run(conn, at=NOW - timedelta(hours=3), output={
        "shortlisted": 1,
        "sources": [{"source": "Trade Me", "jobs": "lots", "status": "ok"}, "junk", 3],
    })
    conn.commit()

    response = client.get("/activity", params={"kind": "searches", "range": "all"})

    assert response.status_code == 200
    searches = response.json()["items"]
    assert len(searches) == 3
    assert searches[0]["sources"] == [] and searches[0]["shortlisted"] is None
    assert searches[1]["sources"] == [] and searches[1]["shortlisted"] is None
    assert searches[2]["shortlisted"] == 1
    assert searches[2]["sources"] == [
        {"source": "Trade Me", "jobs": 0, "status": "ok", "detail": None},
    ]


def test_a_failed_employer_whatsapp_is_not_counted_as_an_email_bounce(conn, client):
    profile = _profile(conn)
    app_id = _application(conn, profile, _job(conn, _company(conn, "Wa Bounce Ltd")))
    conn.execute(
        "insert into outbox (application_id, channel, kind, to_address, subject, body, status, "
        "scheduled_at, error) values (%s, 'whatsapp', 'application', '+64215550101', "
        "'WhatsApp to employer', 'Kia ora', 'failed', %s, 'Bounced: not a real number.')",
        (app_id, NOW),
    )
    conn.commit()

    summary = client.get("/activity", params={"range": "today"}).json()["summary"]

    assert summary["bounces"] == 0


def _counts(options: list[dict]) -> dict[str, int]:
    return {option["value"]: option["count"] for option in options}


def test_activity_is_paged_with_a_total(conn, client):
    profile = _profile(conn)
    for hours in range(3):
        app = _application(conn, profile, _job(conn, _company(conn, f"Paged {hours} Ltd")))
        _outbox(conn, app, sent_at=NOW - timedelta(hours=hours + 1))
    conn.commit()

    first = client.get("/activity", params={"range": "all", "page_size": 2}).json()
    second = client.get("/activity", params={"range": "all", "page_size": 2, "page": 2}).json()
    default = client.get("/activity", params={"range": "all"}).json()

    assert (first["total"], first["page"], first["page_size"]) == (3, 1, 2)
    assert len(first["items"]) == 2
    assert (second["page"], len(second["items"])) == (2, 1)
    assert default["page_size"] == 25


def test_kind_counts_keep_the_other_filters(conn, client):
    profile = _profile(conn)
    failed_app = _application(conn, profile, _job(conn, _company(conn, "Count Failed Ltd")))
    _outbox(conn, failed_app, status="failed", sent_at=NOW - timedelta(hours=2),
            error="Mailbox full.")
    sent_app = _application(conn, profile, _job(conn, _company(conn, "Count Sent Ltd")))
    _outbox(conn, sent_app, sent_at=NOW - timedelta(hours=1))
    _notification(conn, profile, kind="auto_sent", text="Enquiry failed.", status="failed",
                  dedupe_key=f"auto-sent:{failed_app}", at=NOW - timedelta(hours=3),
                  error="Twilio said no")
    conn.commit()

    body = client.get("/activity", params={"range": "all", "status": "failed"}).json()

    assert {item["status"] for item in body["items"]} == {"failed"}
    assert body["total"] == 2
    assert _counts(body["options"]["kind"]) == {"emails": 1, "whatsapp": 1}
    assert [option["label"] for option in body["options"]["kind"]] == ["Emails", "WhatsApp"]


def test_a_bounced_email_counts_under_emails_and_replies(conn, client):
    profile = _profile(conn)
    app = _application(conn, profile, _job(conn, _company(conn, "Bounced Facet Ltd")))
    bounced_outbox = _outbox(conn, app, sent_at=NOW - timedelta(hours=1))
    outbox_repo.mark_bounced(
        conn, bounced_outbox, app,
        "Bounced: hiring@example-freight.invalid does not accept email.",
    )
    conn.commit()

    body = client.get("/activity", params={"range": "all"}).json()
    replies = _items(client, range="all", kind="replies")

    assert _for_application(body["items"], app)["status"] == "bounced"
    assert _counts(body["options"]["kind"]) == {"emails": 1, "replies": 1}
    assert app in {item["application_id"] for item in replies}


def test_search_matches_job_company_and_recipient(conn, client):
    profile = _profile(conn)
    by_title = _application(conn, profile, _job(conn, _company(conn, "Title Match Ltd"),
                                                title="Platform Engineer"))
    _outbox(conn, by_title, sent_at=NOW - timedelta(hours=1), to="team@title.example.invalid")
    by_company = _application(conn, profile, _job(conn, _company(conn, "Harbour Freight Ltd")))
    _outbox(conn, by_company, sent_at=NOW - timedelta(hours=2),
            to="team@company.example.invalid")
    by_recipient = _application(conn, profile, _job(conn, _company(conn, "Recipient Match Ltd")))
    _outbox(conn, by_recipient, sent_at=NOW - timedelta(hours=3),
            to="people@recipient.example.invalid")
    conn.commit()

    def found(q: str) -> set[str]:
        return {item["application_id"] for item in _items(client, range="all", q=q)}

    assert by_title in found("platform ENGINEER")
    assert found("harbour freight") == {by_company}
    assert found("people@RECIPIENT") == {by_recipient}
    assert found("nothing like this") == set()


def test_oldest_first(conn, client):
    profile = _profile(conn)
    older = _application(conn, profile, _job(conn, _company(conn, "Older Ltd")))
    _outbox(conn, older, sent_at=NOW - timedelta(days=2))
    newer = _application(conn, profile, _job(conn, _company(conn, "Newer Ltd")))
    _outbox(conn, newer, sent_at=NOW - timedelta(hours=1))
    conn.commit()

    newest_first = _items(client, range="all", dir="desc")
    oldest_first = _items(client, range="all", dir="asc")

    assert [item["application_id"] for item in newest_first] == [newer, older]
    assert [item["application_id"] for item in oldest_first] == [older, newer]


def test_summary_ignores_kind_status_and_page(conn, client):
    profile = _profile(conn)
    sent_app = _application(conn, profile, _job(conn, _company(conn, "Summary Sent Ltd")))
    _outbox(conn, sent_app, sent_at=NOW - timedelta(hours=1))
    failed_app = _application(conn, profile, _job(conn, _company(conn, "Summary Failed Ltd")))
    _outbox(conn, failed_app, status="failed", sent_at=NOW - timedelta(hours=2),
            error="Mailbox full.")
    conn.commit()

    everything = client.get("/activity", params={"range": "all"}).json()["summary"]
    filtered = client.get("/activity", params={
        "range": "all", "kind": "emails", "status": "failed", "q": "nothing",
        "page": 2, "page_size": 1,
    }).json()["summary"]

    assert everything["emails_sent"] == 1
    assert filtered == everything


def test_unknown_status_sort_and_paging_are_rejected(client):
    assert client.get("/activity", params={"status": "Bad-Value"}).status_code == 422
    assert client.get("/activity", params={"dir": "sideways"}).status_code == 422
    assert client.get("/activity", params={"page": 0}).status_code == 422
    assert client.get("/activity", params={"page_size": 101}).status_code == 422
    assert client.get("/activity", params={"q": "x" * 101}).status_code == 422


def test_a_running_search_is_a_status_choice(conn, client):
    _lead_run(conn, at=NOW - timedelta(hours=1), output={}, status="running")
    conn.commit()

    body = client.get("/activity", params={"range": "all"}).json()
    chosen = client.get("/activity", params={"range": "all", "status": "running"}).json()

    assert {"value": "running", "label": "Running", "count": 1} in body["options"]["status"]
    assert [item["status"] for item in chosen["items"]] == ["running"]
