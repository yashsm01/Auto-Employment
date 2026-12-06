"""Wraps a graph node so its database work and its step-log row commit together."""

import logging
from collections.abc import Callable
from typing import Any, Literal, NamedTuple

import psycopg
from langgraph.errors import GraphBubbleUp
from langgraph.runtime import Runtime

from app.repositories import agent_steps_repo

logger = logging.getLogger(__name__)

NodeFn = Callable[[dict[str, Any], Runtime], dict[str, Any]]


class StepInfo(NamedTuple):
    label: str
    kind: Literal["step", "ai", "check"]
    summary: Callable[[dict[str, Any]], str]


def logged_step(node: str, fn: NodeFn, info: StepInfo) -> NodeFn:
    """Return a LangGraph node that runs `fn` and logs it as one step.

    The context passed to the graph must have `.conn` and `.run_id`. With no run id
    the node runs and commits without logging. Otherwise a `running` row is committed
    first, so the Agents page can show the step while it works. On success the work
    and the `done` row commit together. On failure the work is rolled back, the step
    is marked `error`, and the original exception is re-raised. A LangGraph control-flow
    exception (`GraphBubbleUp`, e.g. an interrupt) rolls back the work and is re-raised
    unchanged, with no error row, because LangGraph re-runs the node on resume.
    """

    def step(state: dict[str, Any], runtime: Runtime) -> dict[str, Any]:
        conn = runtime.context.conn
        run_id = runtime.context.run_id

        if run_id is None:
            try:
                update = fn(state, runtime)
                conn.commit()
            except Exception:
                _rollback(conn)
                raise
            return update

        step_id = agent_steps_repo.start(conn, run_id, node)
        conn.commit()
        try:
            update = fn(state, runtime)
            agent_steps_repo.finish(conn, step_id, _summary(info, update))
            conn.commit()
        except GraphBubbleUp:
            _rollback(conn)
            raise
        except Exception as error:
            _rollback(conn)
            _mark_failed(conn, step_id, error)
            raise
        return update

    return step


def _summary(info: StepInfo, update: dict[str, Any]) -> str:
    try:
        return info.summary(update)
    except Exception:
        logger.warning("Step summary for %r failed; logging 'Done'", info.label, exc_info=True)
        return "Done"


def _rollback(conn: psycopg.Connection) -> None:
    """Drop the node's uncommitted work. Never raises, so the original error survives."""
    try:
        conn.rollback()
    except Exception:
        logger.exception("Rollback after a failed step also failed")


def _mark_failed(conn: psycopg.Connection, step_id: int, error: Exception) -> None:
    """Record the step as errored. Never raises, so the original error survives."""
    try:
        agent_steps_repo.fail(conn, step_id, f"{type(error).__name__}: {error}"[:500])
        conn.commit()
    except Exception:
        logger.exception("Could not mark step %s as failed", step_id)
