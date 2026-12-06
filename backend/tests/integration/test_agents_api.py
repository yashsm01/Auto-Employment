from dataclasses import dataclass
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from psycopg.types.json import Jsonb

from app.chains.resume_sections_chain import ResumeSectionsChain
from app.chains.tailor_chain import FactCheckChain, FactCheckResult, TailorChain
from app.core.config import Settings
from app.core.deps import get_settings
from app.graphs.resume.steps import STEPS
from app.main import create_app
from app.repositories.runs_repo import ABANDONED
from app.workers import tailor_job
from app.workers.tailor_job import process_tailoring_queue
from tests.fakes import ScriptedLLM
from tests.integration.test_tailoring_flow import (
    _approve,
    _draft,
    _sections,
    _shortlist_job,
    _upload_resume,
)

pytestmark = pytest.mark.postgres


@dataclass
class AI:
    sections: ScriptedLLM
    tailor: ScriptedLLM


@pytest.fixture
def settings(database_url, tmp_path) -> Settings:
    return Settings(database_url=database_url, upload_dir=tmp_path, _env_file=None)


@pytest.fixture
def client(settings):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def ai(monkeypatch) -> AI:
    """Fake chains for the queue. Synthetic answers only, so no paid API is called."""
    fakes = AI(
        sections=ScriptedLLM(*(_sections() for _ in range(3))),
        tailor=ScriptedLLM(*(_draft() for _ in range(3))),
    )
    check = FactCheckChain(ScriptedLLM(*(FactCheckResult() for _ in range(3))))
    monkeypatch.setattr(
        tailor_job,
        "get_tailoring_chains",
        lambda settings: (ResumeSectionsChain(fakes.sections), TailorChain(fakes.tailor), check),
    )
    return fakes


@pytest.fixture
def approve_without_queue(monkeypatch):
    """Approving runs the queue in the background. These tests start it themselves."""
    monkeypatch.setattr("app.api.applications.process_tailoring_queue", lambda *a, **k: None)


def _latest_resume_run_id(conn) -> str:
    return str(
        conn.execute(
            "select id from graph_runs where graph = 'resume' order by started_at desc limit 1"
        ).fetchone()["id"]
    )


def _resume_run(client, conn, settings) -> str:
    _upload_resume(client)
    application_id = _shortlist_job(conn)
    _approve(client, application_id)
    assert process_tailoring_queue(settings) == 1
    return _latest_resume_run_id(conn)


def test_unknown_run_is_404(client):
    response = client.get(f"/agents/runs/{uuid4()}/steps")

    assert response.status_code == 404
    assert response.json() == {"detail": "Run not found"}


def test_steps_of_a_resume_run_have_their_labels(
    client, conn, settings, ai, approve_without_queue
):
    run_id = _resume_run(client, conn, settings)

    steps = client.get(f"/agents/runs/{run_id}/steps").json()

    assert [(step["node"], step["label"], step["kind"]) for step in steps] == [
        ("load_application", "Load the job and your base CV", "step"),
        ("prepare_sections", "Read the sections of your CV", "step"),
        ("tailor", "AI tailors your CV and writes the cover note", "step"),
        ("check_facts", "Fact check: remove anything that is not in your real CV", "check"),
        ("render_pdf", "Make the PDF", "step"),
        ("save_resume", "Save and move the job to ready", "step"),
    ]
    assert all(step["status"] == "done" for step in steps)
    assert all(step["summary"] for step in steps)
    assert all(step["error"] is None for step in steps)
    assert all(step["finished_at"] for step in steps)


def test_after_returns_only_newer_steps(client, conn, settings, ai, approve_without_queue):
    run_id = _resume_run(client, conn, settings)
    steps = client.get(f"/agents/runs/{run_id}/steps").json()
    third_id = steps[2]["id"]

    newer = client.get(f"/agents/runs/{run_id}/steps", params={"after": third_id}).json()

    assert [step["node"] for step in newer] == ["check_facts", "render_pdf", "save_resume"]


def test_agents_lists_the_five_agents_in_order(client, settings):
    view = client.get("/agents").json()

    assert [(card["name"], card["label"]) for card in view["agents"]] == [
        ("lead", "Job Finder"),
        ("resume", "Resume"),
        ("outreach", "Outreach"),
        ("follow_up", "Follow-up"),
        ("prep", "Prep"),
    ]
    resume_card = view["agents"][1]
    assert resume_card["steps"] == [
        {"node": node, "label": info.label, "kind": info.kind}
        for node, info in STEPS.items()
    ]
    assert all(card["steps"] == [] for card in view["agents"] if card["name"] != "resume")
    assert all(card["latest_run"] is None for card in view["agents"])
    assert view["timetable"] == {
        "search_hour": settings.daily_search_hour,
        "scheduler_on": settings.scheduler_enabled,
    }


def test_the_latest_resume_run_comes_with_its_job_and_steps(
    client, conn, settings, ai, approve_without_queue
):
    run_id = _resume_run(client, conn, settings)
    job = conn.execute(
        """
        select j.title, c.name as company
        from graph_runs r
        join applications a on a.id = r.application_id
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where r.id = %s
        """,
        (run_id,),
    ).fetchone()

    card = _card(client, "resume")
    run = card["latest_run"]

    assert run["id"] == run_id
    assert run["status"] == "ok"
    assert run["finished_at"] is not None
    assert run["summary"] == "CV saved and ready to review"
    assert run["job"] == f"{job['title']} at {job['company']}"
    assert [step["node"] for step in run["steps"]] == list(STEPS)
    assert all(step["status"] == "done" for step in run["steps"])


def test_only_the_newest_run_of_an_agent_is_shown(client, conn):
    older = _insert_run(conn, "lead", "ok", {"new_jobs": 1, "shortlisted": 0}, hours_ago=1)
    newer = _insert_run(conn, "lead", "ok", {"new_jobs": 4, "shortlisted": 2, "errors": []})

    run = _card(client, "lead")["latest_run"]

    assert run["id"] == str(newer)
    assert run["id"] != str(older)
    assert run["summary"] == "4 new jobs, 2 shortlisted"
    assert run["steps"] == []


def test_a_failed_run_shows_its_error_and_steps(client, conn):
    run_id = _insert_run(conn, "resume", "error", {}, error="Boom")
    conn.execute(
        """
        insert into agent_steps (run_id, node, status, summary, finished_at)
        values (%s, 'load_application', 'done', 'Done', now())
        """,
        (run_id,),
    )
    conn.execute(
        """
        insert into agent_steps (run_id, node, status, error, finished_at)
        values (%s, 'prepare_sections', 'error', 'Boom', now())
        """,
        (run_id,),
    )
    conn.commit()

    run = _card(client, "resume")["latest_run"]

    assert run["status"] == "error"
    assert run["summary"] is None
    assert run["error"] == "Boom"
    assert [step["status"] for step in run["steps"]] == ["done", "error"]


def test_a_run_whose_job_was_deleted_has_no_job(client, conn):
    _insert_run(conn, "resume", "ok", {"resume_id": "x"})

    response = client.get("/agents")

    assert response.status_code == 200
    assert _card_from(response.json(), "resume")["latest_run"]["job"] is None


def test_a_run_whose_job_has_no_company_shows_the_job_title_alone(
    client, conn, settings, ai, approve_without_queue
):
    run_id = _resume_run(client, conn, settings)
    conn.execute(
        """
        update jobs set company_id = null
        where id = (
            select a.job_id from graph_runs r
            join applications a on a.id = r.application_id
            where r.id = %s
        )
        """,
        (run_id,),
    )
    title = conn.execute(
        """
        select j.title from graph_runs r
        join applications a on a.id = r.application_id
        join jobs j on j.id = a.job_id
        where r.id = %s
        """,
        (run_id,),
    ).fetchone()["title"]
    conn.commit()

    run = _card(client, "resume")["latest_run"]

    assert run["job"] == title


def test_a_lead_run_started_two_hours_ago_shows_as_abandoned(client, conn):
    run_id = _insert_run(
        conn, "lead", "running", {}, hours_ago=2, finished=False
    )

    run = _card(client, "lead")["latest_run"]

    assert run["id"] == str(run_id)
    assert run["status"] == "error"
    assert run["error"] == ABANDONED
    assert run["finished_at"] is None
    assert run["summary"] is None
    stored = conn.execute("select status from graph_runs where id = %s", (run_id,)).fetchone()
    assert stored["status"] == "running"


def test_a_resume_run_started_five_minutes_ago_is_still_running(client, conn):
    _insert_run(conn, "resume", "running", {}, minutes_ago=5, finished=False)

    run = _card(client, "resume")["latest_run"]

    assert run["status"] == "running"
    assert run["error"] is None
    assert run["finished_at"] is None


def test_a_cut_off_resume_run_keeps_its_step_as_running(client, conn):
    run_id = _insert_run(conn, "resume", "running", {}, minutes_ago=20, finished=False)
    conn.execute(
        """
        insert into agent_steps (run_id, node, status)
        values (%s, 'prepare_sections', 'running')
        """,
        (run_id,),
    )
    conn.commit()

    run = _card(client, "resume")["latest_run"]

    assert run["status"] == "error"
    assert run["error"] == ABANDONED
    assert run["finished_at"] is None
    assert [(step["node"], step["status"]) for step in run["steps"]] == [
        ("prepare_sections", "running")
    ]


def test_a_run_already_swept_as_abandoned_has_no_finish_time(client, conn):
    _insert_run(conn, "lead", "error", {}, error=ABANDONED)

    run = _card(client, "lead")["latest_run"]

    assert run["status"] == "error"
    assert run["error"] == ABANDONED
    assert run["finished_at"] is None


def test_a_resumed_run_is_marked_as_resumed(client, conn):
    _insert_run(conn, "resume", "ok", {"resume_id": "x", "resumed": True})

    assert _card(client, "resume")["latest_run"]["resumed"] is True


def test_a_run_that_was_not_resumed_is_not_marked(client, conn):
    _insert_run(conn, "resume", "ok", {"resume_id": "x"})

    assert _card(client, "resume")["latest_run"]["resumed"] is False


def _card(client, name: str) -> dict:
    return _card_from(client.get("/agents").json(), name)


def _card_from(view: dict, name: str) -> dict:
    return next(card for card in view["agents"] if card["name"] == name)


def _insert_run(
    conn, graph, status, output, *, error=None, hours_ago=0, minutes_ago=0, finished=True
) -> UUID:
    row = conn.execute(
        """
        insert into graph_runs (graph, status, output, error, started_at, finished_at)
        values (
            %s, %s, %s, %s,
            now() - make_interval(hours => %s, mins => %s),
            case when %s then now() end
        )
        returning id
        """,
        (graph, status, Jsonb(output), error, hours_ago, minutes_ago, finished),
    ).fetchone()
    conn.commit()
    return row["id"]
