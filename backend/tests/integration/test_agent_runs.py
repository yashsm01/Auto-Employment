from datetime import timedelta

import pytest

from app.repositories import prep_repo, runs_repo

pytestmark = pytest.mark.postgres

PROFILE_ID = "00000000-0000-4000-8000-000000000001"
SLEEP = "select pg_sleep(0.05)"
AT_LEAST_50_MS = timedelta(milliseconds=50)


def _application(conn, key: str) -> tuple[str, str]:
    company_id = conn.execute(
        "insert into companies (name) values ('Example Ltd') returning id"
    ).fetchone()["id"]
    job_id = conn.execute(
        "insert into jobs (company_id, source, external_id, title, dedupe_hash) "
        "values (%s, 'example', %s, 'Dev', %s) returning id",
        (company_id, key, f"hash-{key}"),
    ).fetchone()["id"]
    application_id = conn.execute(
        "insert into applications (profile_id, job_id, status) "
        "values (%s, %s, 'shortlisted') returning id",
        (PROFILE_ID, job_id),
    ).fetchone()["id"]
    return str(application_id), str(company_id)


def _run_took(conn, run_id) -> timedelta:
    row = conn.execute(
        "select finished_at - started_at as took from graph_runs where id = %s", (run_id,)
    ).fetchone()
    return row["took"]


def test_run_times_are_real(conn):
    run_id = runs_repo.start(conn, "resume", {})
    conn.execute(SLEEP)
    runs_repo.finish(conn, run_id, {})

    assert _run_took(conn, run_id) >= AT_LEAST_50_MS


def test_failed_run_times_are_real(conn):
    run_id = runs_repo.start(conn, "resume", {})
    conn.execute(SLEEP)
    runs_repo.fail(conn, run_id, "boom", None)

    assert _run_took(conn, run_id) >= AT_LEAST_50_MS


def test_prep_pack_times_are_real(conn):
    application_id, company_id = _application(conn, "1")
    pack_id = prep_repo.insert_queued(conn, PROFILE_ID, application_id, company_id, None)
    prep_repo.mark_running(conn, pack_id)
    conn.execute(SLEEP)
    prep_repo.finish(
        conn, pack_id, content={}, sources=[], facts=[], notes=[],
        cost_usd=0, places_calls=0,
    )

    row = conn.execute(
        "select finished_at - started_at as took from prep_packs where id = %s", (pack_id,)
    ).fetchone()
    assert row["took"] >= AT_LEAST_50_MS


def test_mark_abandoned_marks_only_stale_runs(conn):
    conn.execute(
        "insert into graph_runs (graph, status, input, started_at) "
        "values ('resume', 'running', '{}', now() - interval '11 minutes')"
    )

    assert runs_repo.mark_abandoned(conn, "resume") == 1
    stale = conn.execute(
        "select status, error from graph_runs where graph = 'resume'"
    ).fetchone()
    assert stale == {"status": "error", "error": runs_repo.ABANDONED}

    conn.execute(
        "insert into graph_runs (graph, status, input, started_at) "
        "values ('resume', 'running', '{}', now() - interval '1 minute')"
    )
    assert runs_repo.mark_abandoned(conn, "resume") == 0
    fresh = conn.execute(
        "select status from graph_runs where graph = 'resume' and status = 'running'"
    ).fetchone()
    assert fresh == {"status": "running"}


def test_start_records_the_thread_id(conn):
    run_id = runs_repo.start(conn, "resume", {}, thread_id="resume:abc")

    row = conn.execute("select thread_id from graph_runs where id = %s", (run_id,)).fetchone()
    assert row["thread_id"] == "resume:abc"
