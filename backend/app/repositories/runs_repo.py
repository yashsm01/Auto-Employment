from datetime import datetime
from typing import Any
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

# A run still "running" after this long was cut off, for example by a restart.
STALE_AFTER = {"lead": "1 hour", "resume": "10 minutes", "prep": "10 minutes"}
DEFAULT_STALE_AFTER = "1 hour"
ABANDONED = "Abandoned: run did not finish"


def _stale_after(graph: str) -> str:
    return STALE_AFTER.get(graph, DEFAULT_STALE_AFTER)


def mark_abandoned(conn: psycopg.Connection, graph: str) -> int:
    """Mark runs left 'running' too long as cut off. Returns how many were marked."""
    return conn.execute(
        """
        update graph_runs
        set status = 'error', error = %s, finished_at = clock_timestamp()
        where graph = %s and status = 'running' and started_at < now() - %s::interval
        """,
        (ABANDONED, graph, _stale_after(graph)),
    ).rowcount


def start(
    conn: psycopg.Connection,
    graph: str,
    graph_input: dict[str, Any],
    application_id: str | None = None,
    thread_id: str | None = None,
) -> UUID | None:
    """Create a running row. Returns None if this graph is already running."""
    mark_abandoned(conn, graph)
    row = conn.execute(
        """
        insert into graph_runs (graph, status, input, application_id, thread_id)
        values (%s, 'running', %s, %s, %s)
        on conflict (graph) where status = 'running' do nothing
        returning id
        """,
        (graph, Jsonb(graph_input), application_id, thread_id),
    ).fetchone()
    return row["id"] if row else None


def finish(conn: psycopg.Connection, run_id: UUID, output: dict[str, Any]) -> None:
    conn.execute(
        "update graph_runs set status = 'ok', output = %s, finished_at = clock_timestamp() "
        "where id = %s",
        (Jsonb(output), run_id),
    )


def fail(
    conn: psycopg.Connection, run_id: UUID, error: str, failed_node: str | None
) -> None:
    conn.execute(
        """
        update graph_runs
        set status = 'error', error = %s, failed_node = %s, finished_at = clock_timestamp()
        where id = %s
        """,
        (error, failed_node, run_id),
    )


def last_finished_at(conn: psycopg.Connection, graph: str) -> datetime | None:
    row = conn.execute(
        "select max(finished_at) as at from graph_runs where graph = %s and status = 'ok'",
        (graph,),
    ).fetchone()
    return row["at"]


def last_sources(conn: psycopg.Connection, graph: str) -> list[dict[str, Any]]:
    row = conn.execute(
        """
        select output -> 'sources' as sources
        from graph_runs
        where graph = %s and status = 'ok'
        order by finished_at desc
        limit 1
        """,
        (graph,),
    ).fetchone()
    return (row["sources"] or []) if row else []


def latest_for_application(
    conn: psycopg.Connection, graph: str, application_id: UUID | str
) -> dict[str, Any] | None:
    return conn.execute(
        """
        select status, error, started_at
        from graph_runs
        where graph = %s and application_id = %s
        order by started_at desc
        limit 1
        """,
        (graph, application_id),
    ).fetchone()


def graph_of(conn: psycopg.Connection, run_id: UUID | str) -> str | None:
    """The graph a run belongs to, or None if there is no such run."""
    row = conn.execute("select graph from graph_runs where id = %s", (run_id,)).fetchone()
    return row["graph"] if row else None


def latest_runs(conn: psycopg.Connection, graphs: list[str]) -> dict[str, dict[str, Any]]:
    """The newest run of each graph, keyed by graph name, with its job and company if it has one.

    `stale` is true for a run still 'running' past its graph's STALE_AFTER limit. Read only:
    nothing is written here.
    """
    rows = conn.execute(
        """
        select distinct on (r.graph)
            r.id, r.graph, r.status, r.error, r.output, r.started_at, r.finished_at,
            j.title as job_title, c.name as company,
            (r.status = 'running' and r.started_at < now()
                - coalesce(%s::jsonb ->> r.graph, %s)::interval) as stale
        from graph_runs r
        left join applications a on a.id = r.application_id
        left join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where r.graph = any(%s)
        order by r.graph, r.started_at desc, r.id desc
        """,
        (Jsonb(STALE_AFTER), DEFAULT_STALE_AFTER, graphs),
    ).fetchall()
    return {row["graph"]: row for row in rows}
