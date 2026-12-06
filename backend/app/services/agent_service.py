"""Reads an agent run's saved steps for the Agents page."""

from typing import Any
from uuid import UUID

import psycopg

from app.core.errors import NotFound
from app.repositories import agent_steps_repo, runs_repo


def steps_since(
    conn: psycopg.Connection, run_id: UUID, after: int
) -> tuple[str, list[dict[str, Any]]]:
    """The run's graph name and its steps newer than `after`. Raises NotFound for no such run."""
    graph = runs_repo.graph_of(conn, run_id)
    if graph is None:
        raise NotFound("Run not found")
    return graph, agent_steps_repo.since(conn, run_id, after)


def latest_runs(conn: psycopg.Connection, names: list[str]) -> dict[str, dict[str, Any]]:
    """The newest run of each agent, each with its saved steps under `steps`.

    A run cut off while still 'running' shows as an error. A run swept as abandoned has no
    finish time, because the sweep time is not when it stopped. Nothing is written here.
    """
    runs = runs_repo.latest_runs(conn, names)
    for run in runs.values():
        if run.pop("stale"):
            run["status"] = "error"
            run["error"] = runs_repo.ABANDONED
        if run["error"] == runs_repo.ABANDONED:
            run["finished_at"] = None
        run["steps"] = agent_steps_repo.since(conn, run["id"], 0)
    return runs
