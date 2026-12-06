from dataclasses import dataclass
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.chains.resume_sections_chain import ResumeSectionsChain
from app.chains.tailor_chain import FactCheckChain, FactCheckResult, TailorChain
from app.core.config import Settings
from app.core.deps import get_settings
from app.main import create_app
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
