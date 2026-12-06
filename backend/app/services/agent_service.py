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
