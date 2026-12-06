from dataclasses import dataclass, field
from typing import Any, TypedDict
from uuid import UUID

import psycopg
import pytest
from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from app.core.errors import Conflict
from app.graphs.agent_runner import AGENTS, Agent, run_agent, step_info
from app.graphs.step_log import StepInfo, logged_step
from app.repositories import agent_steps_repo, runs_repo

pytestmark = pytest.mark.postgres

FIRST = StepInfo(label="First", kind="step", summary=lambda update: f"First {update['text']}")
SECOND = StepInfo(label="Second", kind="step", summary=lambda update: f"Second {update['text']}")
GRAPH_INPUT = {"key": "a", "text": ""}


@dataclass
class Deps:
    conn: psycopg.Connection
    run_id: UUID | None = None
    fail: bool = False
    calls: list[str] = field(default_factory=list)


class State(TypedDict):
    key: str
    text: str


def _first(state: dict[str, Any], runtime: Runtime) -> dict[str, Any]:
    runtime.context.calls.append("first")
    return {"text": state["text"] + " first"}


def _second(state: dict[str, Any], runtime: Runtime) -> dict[str, Any]:
    if runtime.context.fail:
        raise RuntimeError("second broke")
    return {"text": state["text"] + " second"}


def _build(checkpointer):
    graph = StateGraph(State, context_schema=Deps)
    graph.add_node("first", logged_step("first", _first, FIRST))
    graph.add_node("second", logged_step("second", _second, SECOND))
    graph.add_edge(START, "first")
    graph.add_edge("first", "second")
    graph.add_edge("second", END)
    return graph.compile(checkpointer=checkpointer)


TOY = Agent(
    build=_build,
    thread_id=lambda graph_input: f"resume:{graph_input['key']}",
    summarise=lambda state: {"text": state["text"]},
    steps={"first": FIRST, "second": SECOND},
)


def _config() -> dict[str, Any]:
    return {"configurable": {"thread_id": "resume:a"}}


def _run_row(conn: psycopg.Connection, run_id: UUID) -> dict[str, Any]:
    return conn.execute(
        "select status, error, failed_node, started_at, finished_at from graph_runs where id = %s",
        (run_id,),
    ).fetchone()


@pytest.fixture
def toy(monkeypatch) -> Agent:
    monkeypatch.setitem(AGENTS, "resume", TOY)
    return TOY


def _fail_once(deps: Deps, saver) -> None:
    deps.fail = True
    result = run_agent("resume", GRAPH_INPUT, deps, saver)
    assert result.status == "error"
    deps.fail = False


def test_a_failed_run_keeps_its_thread(conn, saver, toy):
    result = run_agent("resume", GRAPH_INPUT, Deps(conn=conn, fail=True), saver)

    assert result.status == "error"
    assert result.error == "RuntimeError: second broke"
    assert _run_row(conn, result.id)["failed_node"] == "second"
    steps = agent_steps_repo.since(conn, result.id)
    assert [(step["node"], step["status"]) for step in steps] == [
        ("first", "done"),
        ("second", "error"),
    ]
    assert saver.get_tuple(_config()) is not None


def test_the_next_run_carries_on_from_the_failed_step(conn, saver, toy):
    deps = Deps(conn=conn)
    _fail_once(deps, saver)

    result = run_agent("resume", GRAPH_INPUT, deps, saver)

    assert result.status == "ok"
    assert result.output == {"text": " first second", "resumed": True}
    assert deps.calls == ["first"]
    assert saver.get_tuple(_config()) is None
    row = _run_row(conn, result.id)
    assert row["finished_at"] > row["started_at"]


def test_fresh_starts_over(conn, saver, toy):
    deps = Deps(conn=conn)
    _fail_once(deps, saver)

    result = run_agent("resume", GRAPH_INPUT, deps, saver, fresh=True)

    assert result.status == "ok"
    assert result.output["resumed"] is False
    assert deps.calls == ["first", "first"]


def test_a_second_run_at_once_is_refused_and_keeps_the_thread(conn, saver, toy):
    _fail_once(Deps(conn=conn), saver)
    conn.execute(
        "insert into graph_runs (graph, status, input, started_at) "
        "values ('resume', 'running', '{}', clock_timestamp() - interval '1 minute')"
    )
    conn.commit()

    with pytest.raises(Conflict, match="already running"):
        run_agent("resume", GRAPH_INPUT, Deps(conn=conn), saver, fresh=True)

    assert saver.get_tuple(_config()) is not None


def test_a_thread_from_an_older_graph_starts_fresh(conn, saver, toy):
    def _gone_build(checkpointer):
        graph = StateGraph(State)
        graph.add_node("first", lambda state: {"text": state["text"] + " old"})
        graph.add_node("gone", lambda state: 1 / 0)
        graph.add_edge(START, "first")
        graph.add_edge("first", "gone")
        graph.add_edge("gone", END)
        return graph.compile(checkpointer=checkpointer)

    with pytest.raises(ZeroDivisionError):
        _gone_build(saver).invoke(GRAPH_INPUT, config=_config(), durability="sync")
    deps = Deps(conn=conn)

    result = run_agent("resume", GRAPH_INPUT, deps, saver)

    assert result.status == "ok"
    assert result.output["resumed"] is False
    assert deps.calls == ["first"]


def test_a_run_on_a_thread_already_being_run_is_refused(conn, saver, monkeypatch):
    # The queue's sweep can flip a live run to 'error' after 10 minutes. Then the database no
    # longer blocks a second row, so only the in-process guard keeps the thread safe.
    seen: dict[str, Any] = {}

    def _run_again_once(state, runtime: Runtime):
        if not seen.get("entered"):
            seen["entered"] = True
            conn_now = runtime.context.conn
            conn_now.execute(
                "update graph_runs set started_at = clock_timestamp() - interval '11 minutes' "
                "where status = 'running'"
            )
            runs_repo.mark_abandoned(conn_now, "resume")
            conn_now.commit()
            try:
                run_agent("resume", GRAPH_INPUT, Deps(conn=conn_now), saver)
            except Conflict as error:
                seen["refused"] = str(error)
                seen["thread_intact"] = saver.get_tuple(_config()) is not None
        return {"text": state["text"] + " second"}

    def _build(checkpointer):
        graph = StateGraph(State, context_schema=Deps)
        graph.add_node("first", logged_step("first", _first, FIRST))
        graph.add_node("second", _run_again_once)
        graph.add_edge(START, "first")
        graph.add_edge("first", "second")
        graph.add_edge("second", END)
        return graph.compile(checkpointer=checkpointer)

    monkeypatch.setitem(
        AGENTS, "resume", Agent(build=_build, thread_id=TOY.thread_id,
                                summarise=TOY.summarise, steps=TOY.steps),
    )

    result = run_agent("resume", GRAPH_INPUT, Deps(conn=conn), saver)

    assert seen["refused"] == "The resume agent is already running"
    assert seen["thread_intact"] is True
    assert result.status == "ok"
    count = conn.execute("select count(*) as n from graph_runs where graph = 'resume'").fetchone()
    assert count["n"] == 1
    assert run_agent("resume", GRAPH_INPUT, Deps(conn=conn), saver).status == "ok"


def test_the_guard_is_released_after_a_failed_run(conn, saver, toy):
    _fail_once(Deps(conn=conn), saver)

    result = run_agent("resume", GRAPH_INPUT, Deps(conn=conn), saver)

    assert result.status == "ok"


def test_a_finished_run_stays_ok_if_its_thread_cannot_be_cleared(conn, saver, toy, monkeypatch):
    _fail_once(Deps(conn=conn), saver)  # leaves a thread, so this run resumes and skips the clear
    monkeypatch.setattr(saver, "delete_thread", _raise_on_clear)

    result = run_agent("resume", GRAPH_INPUT, Deps(conn=conn), saver)

    assert result.status == "ok"
    assert _run_row(conn, result.id)["status"] == "ok"


def _raise_on_clear(thread_id: str) -> None:
    raise RuntimeError("cannot clear the thread")


def test_step_info_comes_from_the_registered_agent(toy):
    assert step_info("resume", "second") is SECOND
    assert step_info("resume", "missing") is None
    assert step_info("unknown", "first") is None
