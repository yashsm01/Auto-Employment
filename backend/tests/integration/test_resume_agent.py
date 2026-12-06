from dataclasses import dataclass
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from langgraph.runtime import Runtime

from app.chains.resume_sections_chain import ResumeSectionsChain
from app.chains.tailor_chain import FactCheckChain, FactCheckResult, TailorChain
from app.core.config import Settings
from app.core.deps import get_settings
from app.graphs.resume.deps import ResumeDeps
from app.graphs.resume.nodes import render_pdf, save_resume
from app.main import create_app
from app.repositories import agent_steps_repo, runs_repo
from app.schemas.tailoring import ContactDetails
from app.workers import tailor_job
from app.workers.tailor_job import process_tailoring_queue, tailor_one
from tests.factories import NOW
from tests.fakes import ScriptedLLM
from tests.integration.test_tailoring_flow import (
    PROFILE_ID,
    _approve,
    _draft,
    _sections,
    _shortlist_job,
    _upload_resume,
)

pytestmark = pytest.mark.postgres

STEP_NODES = [
    "load_application",
    "prepare_sections",
    "tailor",
    "check_facts",
    "render_pdf",
    "save_resume",
]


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
    """Fake chains for the queue. Every draft is queued, so a run never runs out of answers."""
    fakes = AI(
        sections=ScriptedLLM(*(_sections() for _ in range(5))),
        tailor=ScriptedLLM(*(_draft() for _ in range(5))),
    )
    check = FactCheckChain(ScriptedLLM(*(FactCheckResult() for _ in range(5))))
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


def _approved_job(client, conn) -> str:
    _upload_resume(client)
    application_id = _shortlist_job(conn)
    _approve(client, application_id)
    return application_id


def _break_pdf_once(monkeypatch) -> None:
    """The first PDF render raises, as if the PDF engine crashed. Later renders work."""
    real_render = render_pdf.render_resume_pdf
    calls: list[int] = []

    def flaky(*args, **kwargs):
        calls.append(1)
        if len(calls) == 1:
            raise OSError("pdf engine crashed")
        return real_render(*args, **kwargs)

    monkeypatch.setattr(render_pdf, "render_resume_pdf", flaky)


def _latest_run(conn) -> dict:
    return conn.execute(
        "select id, status, error, output from graph_runs where graph = 'resume' "
        "order by started_at desc limit 1"
    ).fetchone()


def _status(conn, application_id: str) -> str:
    return conn.execute(
        "select status from applications where id = %s", (application_id,)
    ).fetchone()["status"]


def _cut_off(conn, application_id: str) -> None:
    """Make the newest run look like a process that died 11 minutes ago, after the job moved on.

    The CV change (the upload) also moves back, so the run is not from before a CV change.
    """
    conn.execute(
        "update graph_runs set status = 'running', error = null, finished_at = null, "
        "started_at = now() - interval '11 minutes' where id = %s",
        (_latest_run(conn)["id"],),
    )
    conn.execute(
        "update applications set updated_at = now() - interval '12 minutes' where id = %s",
        (application_id,),
    )
    conn.execute(
        "update profiles set current_resume_set_at = now() - interval '20 minutes' "
        "where id = (select profile_id from applications where id = %s) "
        "and current_resume_set_at is not null",
        (application_id,),
    )
    conn.commit()


def test_a_cut_off_run_carries_on_without_tailoring_again(
    client, conn, settings, ai, approve_without_queue, monkeypatch
):
    application_id = _approved_job(client, conn)
    _break_pdf_once(monkeypatch)
    assert process_tailoring_queue(settings) == 1
    assert _latest_run(conn)["status"] == "error"
    assert len(ai.tailor.calls) == 1

    _cut_off(conn, application_id)
    assert process_tailoring_queue(settings) == 1

    assert _status(conn, application_id) == "ready"
    assert len(ai.tailor.calls) == 1  # the saved tailoring is reused, not paid for again
    assert _latest_run(conn)["output"]["resumed"] is True


def test_regenerate_starts_fresh(
    client, conn, settings, saver, ai, approve_without_queue, monkeypatch
):
    application_id = _approved_job(client, conn)
    _break_pdf_once(monkeypatch)
    process_tailoring_queue(settings)
    thread = {"configurable": {"thread_id": f"resume:{application_id}"}}
    assert saver.get_tuple(thread) is not None  # the failed run kept its thread
    assert len(ai.tailor.calls) == 1

    tailor_one(settings, application_id)

    assert len(ai.tailor.calls) == 2
    assert _status(conn, application_id) == "ready"


def test_a_job_approved_again_starts_fresh(
    client, conn, settings, ai, approve_without_queue, monkeypatch
):
    application_id = _approved_job(client, conn)
    _break_pdf_once(monkeypatch)
    process_tailoring_queue(settings)
    _cut_off(conn, application_id)
    assert runs_repo.mark_abandoned(conn, "resume") == 1
    conn.commit()

    conn.execute("update applications set status = 'closed' where id = %s", (application_id,))
    conn.commit()
    conn.execute(
        "update applications set status = 'tailoring', updated_at = clock_timestamp() "
        "where id = %s",
        (application_id,),
    )
    conn.commit()

    assert process_tailoring_queue(settings) == 1

    assert len(ai.tailor.calls) == 2
    assert _latest_run(conn)["output"]["resumed"] is False
    assert _status(conn, application_id) == "ready"


def test_every_resume_step_is_logged(client, conn, settings, ai, approve_without_queue):
    _approved_job(client, conn)
    assert process_tailoring_queue(settings) == 1

    steps = agent_steps_repo.since(conn, _latest_run(conn)["id"])

    assert [step["node"] for step in steps] == STEP_NODES
    assert all(step["status"] == "done" for step in steps)
    assert all(step["summary"] and step["summary"] != "Done" for step in steps)


def test_saving_twice_keeps_one_resume(client, conn, settings):
    _upload_resume(client)
    application_id = _shortlist_job(conn)
    conn.execute("update applications set status = 'tailoring' where id = %s", (application_id,))
    conn.commit()
    deps = ResumeDeps(
        conn=conn,
        sections_chain=None,
        tailor_chain=None,
        check_chain=None,
        upload_dir=settings.upload_dir,
        now=NOW,
    )
    state = {
        "application_id": application_id,
        "profile_id": PROFILE_ID,
        "company_id": None,
        "contact": ContactDetails(name="Sample Person"),
        "cover_note": "Kia ora,\n\nI build data pipelines.\n\nSample Person",
        "facts": [],
        "notes": [],
        "ai_used": False,
        "template": "classic",
        "tailored": None,
        "sections": None,
        "pdf_path": str(settings.upload_dir / "tailored.pdf"),
    }

    first = save_resume.run(state, Runtime(context=deps))["resume_id"]
    second = save_resume.run(state, Runtime(context=deps))["resume_id"]

    assert second == first
    assert isinstance(first, UUID)
    count = conn.execute(
        "select count(*) as n from resumes where application_id = %s", (application_id,)
    ).fetchone()["n"]
    assert count == 1
