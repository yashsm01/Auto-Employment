"""Runs an agent graph with saved progress, so a failed run carries on from the failed step."""

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from langgraph.checkpoint.base import BaseCheckpointSaver

from app.core.errors import Conflict
from app.graphs.resume import graph as resume_graph
from app.graphs.resume import steps as resume_steps
from app.graphs.runner import GraphRunResult, failed_node
from app.graphs.step_log import StepInfo
from app.repositories import runs_repo

logger = logging.getLogger(__name__)

RECURSION_LIMIT = 50

# Threads being run by this process right now. The database only refuses a second running row
# until the queue's sweep marks a slow run 'error', so this guard stops a second run on the
# same thread from starting while the first is still going.
_RUNNING_THREADS: set[str] = set()
_RUNNING_LOCK = threading.Lock()


@dataclass(frozen=True)
class Agent:
    build: Callable[..., Any]
    thread_id: Callable[[dict[str, Any]], str]
    summarise: Callable[[dict[str, Any]], dict[str, Any]]
    steps: dict[str, StepInfo]


AGENTS: dict[str, Agent] = {}

AGENTS["resume"] = Agent(
    build=resume_graph.build,
    thread_id=lambda graph_input: f"resume:{graph_input['application_id']}",
    summarise=resume_steps.summarise,
    steps=resume_steps.STEPS,
)


def step_info(graph: str, node: str) -> StepInfo | None:
    agent = AGENTS.get(graph)
    return agent.steps.get(node) if agent else None


def run_agent(
    name: str,
    graph_input: dict[str, Any],
    deps: Any,
    saver: BaseCheckpointSaver,
    *,
    fresh: bool = False,
) -> GraphRunResult:
    """Run an agent. A failed run keeps its thread, so the next run resumes from the failed step.

    Progress is saved by the checkpointer, and each step commits its own work through
    `deps.conn`, so this function does not wrap the graph in a transaction.
    """
    agent = AGENTS[name]
    thread_id = agent.thread_id(graph_input)
    with _RUNNING_LOCK:
        if thread_id in _RUNNING_THREADS:
            raise Conflict(f"The {name} agent is already running")
        _RUNNING_THREADS.add(thread_id)
    try:
        return _run(name, agent, thread_id, graph_input, deps, saver, fresh=fresh)
    finally:
        with _RUNNING_LOCK:
            _RUNNING_THREADS.discard(thread_id)


def _run(
    name: str,
    agent: Agent,
    thread_id: str,
    graph_input: dict[str, Any],
    deps: Any,
    saver: BaseCheckpointSaver,
    *,
    fresh: bool,
) -> GraphRunResult:
    conn = deps.conn
    run_id = runs_repo.start(
        conn, name, graph_input, graph_input.get("application_id"), thread_id
    )
    conn.commit()
    if run_id is None:
        raise Conflict(f"The {name} agent is already running")
    deps.run_id = run_id

    config = {"configurable": {"thread_id": thread_id}, "recursion_limit": RECURSION_LIMIT}
    try:
        graph = agent.build(checkpointer=saver)
        resume = not fresh and _can_resume(graph, config)
        if not resume:
            saver.delete_thread(thread_id)
        final = graph.invoke(
            None if resume else graph_input, config, context=deps, durability="sync"
        )
        output = {**agent.summarise(final), "resumed": resume}
        runs_repo.finish(conn, run_id, output)
        conn.commit()
    except Exception as error:
        conn.rollback()
        logger.exception("Agent %s failed (run %s)", name, run_id)
        message = f"{type(error).__name__}: {error}"
        runs_repo.fail(conn, run_id, message, failed_node(error))
        conn.commit()
        return GraphRunResult(id=run_id, status="error", output={}, error=message)

    # The run is already recorded as ok, so a failure to clear the saved thread is only logged.
    try:
        saver.delete_thread(thread_id)
    except Exception:
        logger.exception(
            "Agent %s finished (run %s) but its thread could not be cleared", name, run_id
        )
    return GraphRunResult(id=run_id, status="ok", output=output)


def _can_resume(graph: Any, config: dict[str, Any]) -> bool:
    """True when the saved thread stopped at nodes this graph still has."""
    snapshot = graph.get_state(config)
    return bool(snapshot.next) and all(node in graph.nodes for node in snapshot.next)
