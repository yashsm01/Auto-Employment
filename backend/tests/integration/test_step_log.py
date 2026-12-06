from dataclasses import dataclass
from typing import Any, TypedDict
from uuid import UUID

import psycopg
import pytest
from langgraph.errors import GraphInterrupt
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app.db.client import connect
from app.graphs.step_log import StepInfo, logged_step
from app.repositories import agent_steps_repo, events_repo, runs_repo

pytestmark = pytest.mark.postgres


@dataclass
class Ctx:
    conn: psycopg.Connection
    run_id: UUID | None


class State(TypedDict):
    text: str
    result: str


def _info(summary=lambda update: f"Noted {update['result']}") -> StepInfo:
    return StepInfo(label="Write note", kind="step", summary=summary)


def _note_node(state: dict[str, Any], runtime: Runtime) -> dict[str, Any]:
    events_repo.add(runtime.context.conn, "note", payload={"text": state["text"]})
    return {"result": state["text"]}


def _run_in_graph(node, ctx: Ctx, text: str = "hello") -> dict[str, Any]:
    graph = StateGraph(State, context_schema=Ctx)
    graph.add_node("note", node)
    graph.add_edge(START, "note")
    graph.add_edge("note", END)
    return graph.compile().invoke({"text": text, "result": ""}, context=ctx)


def _new_run(conn: psycopg.Connection) -> UUID:
    run_id = runs_repo.start(conn, "resume", {})
    conn.commit()
    assert run_id is not None
    return run_id


def _event_texts(database_url: str) -> list[str]:
    with connect(database_url) as other:
        rows = other.execute("select payload from events where type = 'note'").fetchall()
    return [row["payload"]["text"] for row in rows]


def _steps(database_url: str, run_id: UUID) -> list[dict[str, Any]]:
    with connect(database_url) as other:
        return agent_steps_repo.since(other, run_id)


def test_a_step_commits_its_work_with_its_log_row(conn, database_url):
    run_id = _new_run(conn)
    node = logged_step("note", _note_node, _info())

    _run_in_graph(node, Ctx(conn=conn, run_id=run_id))

    assert _event_texts(database_url) == ["hello"]
    steps = _steps(database_url, run_id)
    assert len(steps) == 1
    assert steps[0]["node"] == "note"
    assert steps[0]["status"] == "done"
    assert steps[0]["summary"] == "Noted hello"
    assert steps[0]["finished_at"] is not None


def test_a_running_step_is_visible_while_it_works(conn, database_url):
    run_id = _new_run(conn)
    seen: list[str] = []

    def node(state, runtime: Runtime):
        seen.extend(step["status"] for step in _steps(database_url, run_id))
        return {"result": "ok"}

    _run_in_graph(logged_step("note", node, _info()), Ctx(conn=conn, run_id=run_id))

    assert seen == ["running"]
    assert [step["status"] for step in _steps(database_url, run_id)] == ["done"]


def test_a_failed_step_keeps_no_work_and_logs_the_error(conn, database_url):
    run_id = _new_run(conn)

    def failing_node(state, runtime: Runtime):
        events_repo.add(runtime.context.conn, "note", payload={"text": "lost"})
        raise RuntimeError("boom")

    node = logged_step("note", failing_node, _info())

    with pytest.raises(RuntimeError, match="boom"):
        _run_in_graph(node, Ctx(conn=conn, run_id=run_id))

    assert _event_texts(database_url) == []
    steps = _steps(database_url, run_id)
    assert len(steps) == 1
    assert steps[0]["status"] == "error"
    assert steps[0]["error"] == "RuntimeError: boom"
    assert steps[0]["finished_at"] is not None


def test_a_broken_summary_still_finishes_the_step(conn, database_url, caplog):
    run_id = _new_run(conn)
    node = logged_step("note", _note_node, _info(summary=lambda update: update["missing"]))

    _run_in_graph(node, Ctx(conn=conn, run_id=run_id))

    assert _event_texts(database_url) == ["hello"]
    steps = _steps(database_url, run_id)
    assert steps[0]["status"] == "done"
    assert steps[0]["summary"] == "Done"
    warnings = [r for r in caplog.records if r.levelname == "WARNING"]
    assert any("Step summary" in r.getMessage() for r in warnings)


def test_a_step_without_a_run_keeps_its_work_and_logs_nothing(conn, database_url):
    run_id = _new_run(conn)
    node = logged_step("note", _note_node, _info())

    _run_in_graph(node, Ctx(conn=conn, run_id=None))

    assert _event_texts(database_url) == ["hello"]
    assert _steps(database_url, run_id) == []


def test_a_failed_finish_rolls_back_the_work_and_marks_the_step_error(
    conn, database_url, monkeypatch
):
    run_id = _new_run(conn)

    def broken_finish(conn, step_id, summary):
        raise RuntimeError("finish failed")

    monkeypatch.setattr(agent_steps_repo, "finish", broken_finish)
    node = logged_step("note", _note_node, _info())

    with pytest.raises(RuntimeError, match="finish failed"):
        _run_in_graph(node, Ctx(conn=conn, run_id=run_id))

    assert _event_texts(database_url) == []
    steps = _steps(database_url, run_id)
    assert [(s["status"], s["error"]) for s in steps] == [
        ("error", "RuntimeError: finish failed")
    ]


def test_a_failed_cleanup_does_not_hide_the_original_error(conn, database_url, monkeypatch):
    run_id = _new_run(conn)

    def broken_fail(conn, step_id, error):
        raise OSError("cleanup failed")

    monkeypatch.setattr(agent_steps_repo, "fail", broken_fail)

    def failing_node(state, runtime: Runtime):
        events_repo.add(runtime.context.conn, "note", payload={"text": "lost"})
        raise RuntimeError("boom")

    node = logged_step("note", failing_node, _info())

    with pytest.raises(RuntimeError, match="boom"):
        _run_in_graph(node, Ctx(conn=conn, run_id=run_id))

    assert _event_texts(database_url) == []


def test_a_graph_interrupt_rolls_back_without_an_error_row(conn, database_url):
    run_id = _new_run(conn)

    def interrupting_node(state, runtime: Runtime):
        events_repo.add(runtime.context.conn, "note", payload={"text": "partial"})
        raise GraphInterrupt()

    node = logged_step("note", interrupting_node, _info())
    ctx = Ctx(conn=conn, run_id=run_id)

    with pytest.raises(GraphInterrupt) as raised:
        node({"text": "x", "result": ""}, Runtime(context=ctx))

    assert isinstance(raised.value, GraphInterrupt)
    assert _event_texts(database_url) == []
    assert all(step["status"] != "error" for step in _steps(database_url, run_id))


def test_since_returns_steps_after_an_id_oldest_first(conn):
    run_id = _new_run(conn)
    first = agent_steps_repo.start(conn, run_id, "fetch")
    agent_steps_repo.finish(conn, first, "Fetched 3 jobs")
    second = agent_steps_repo.start(conn, run_id, "score")
    agent_steps_repo.fail(conn, second, "ValueError: bad score")
    conn.commit()

    everything = agent_steps_repo.since(conn, run_id)
    assert [step["node"] for step in everything] == ["fetch", "score"]
    assert everything[0]["summary"] == "Fetched 3 jobs"
    assert everything[1]["error"] == "ValueError: bad score"

    later = agent_steps_repo.since(conn, run_id, after=first)
    assert [step["node"] for step in later] == ["score"]
