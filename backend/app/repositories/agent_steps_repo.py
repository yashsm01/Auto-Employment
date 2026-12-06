from typing import Any
from uuid import UUID

import psycopg


def start(conn: psycopg.Connection, run_id: UUID, node: str) -> int:
    """Log that a node has started. Returns the step id."""
    row = conn.execute(
        "insert into agent_steps (run_id, node, status) values (%s, %s, 'running') returning id",
        (run_id, node),
    ).fetchone()
    return row["id"]


def finish(conn: psycopg.Connection, step_id: int, summary: str) -> None:
    conn.execute(
        "update agent_steps set status = 'done', summary = %s, finished_at = clock_timestamp() "
        "where id = %s",
        (summary, step_id),
    )


def fail(conn: psycopg.Connection, step_id: int, error: str) -> None:
    conn.execute(
        "update agent_steps set status = 'error', error = %s, finished_at = clock_timestamp() "
        "where id = %s",
        (error, step_id),
    )


def since(conn: psycopg.Connection, run_id: UUID, after: int = 0) -> list[dict[str, Any]]:
    """Steps of a run with an id above `after`, oldest first."""
    return conn.execute(
        """
        select id, node, status, summary, error, started_at, finished_at
        from agent_steps
        where run_id = %s and id > %s
        order by id
        """,
        (run_id, after),
    ).fetchall()
