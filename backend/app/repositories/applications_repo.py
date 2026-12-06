from datetime import datetime
from typing import Any
from uuid import UUID

import psycopg

from app.repositories import runs_repo
from app.schemas.job import ScoreResult

_CARD_COLUMNS = """
    a.id, a.status, a.score, a.matched_skills, a.missing_skills, a.score_reason,
    a.required_skills, a.preferred_skills, a.requirements_split,
    j.title, j.location, j.region, j.salary_min, j.salary_max, j.source, j.external_id,
    j.url,
    coalesce(c.name, 'Unknown employer') as company
"""
_CARD_JOIN = """
    from applications a
    join jobs j on j.id = a.job_id
    left join companies c on c.id = j.company_id
"""


def record_score(
    conn: psycopg.Connection,
    profile_id: UUID | str,
    job_id: UUID,
    result: ScoreResult,
    status: str,
    similarity: float | None = None,
) -> UUID:
    row = conn.execute(
        """
        insert into applications (
            profile_id, job_id, score, matched_skills, missing_skills, score_reason, status,
            similarity, required_skills, preferred_skills, requirements_split
        ) values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        returning id
        """,
        (profile_id, job_id, result.score, result.matched_skills, result.missing_skills,
         result.reason, status, similarity, result.required_skills, result.preferred_skills,
         result.requirements_split),
    ).fetchone()
    return row["id"]


def mark_shortlisted(conn: psycopg.Connection, application_ids: list[UUID]) -> None:
    conn.execute(
        """
        update applications set status = 'shortlisted', updated_at = now()
        where id = any(%s) and status = 'found'
        """,
        (application_ids,),
    )


def list_by_status(
    conn: psycopg.Connection, profile_id: UUID, statuses: list[str]
) -> list[dict[str, Any]]:
    return conn.execute(
        f"""
        select {_CARD_COLUMNS}
        {_CARD_JOIN}
        where a.profile_id = %s and a.status = any(%s)
        order by a.score desc nulls last, a.created_at, a.id
        """,
        (profile_id, statuses),
    ).fetchall()


def stats(conn: psycopg.Connection, profile_id: UUID) -> dict[str, int]:
    return conn.execute(
        """
        select
            count(*) filter (
                where created_at >= date_trunc('day', now() at time zone 'Pacific/Auckland')
                    at time zone 'Pacific/Auckland'
            ) as found_today,
            count(*) filter (where status = 'shortlisted') as shortlisted,
            count(*) filter (where status = 'ready') as ready_to_send,
            count(*) filter (
                where status = 'replied' and updated_at >= now() - interval '7 days'
            ) as replies_this_week
        from applications
        where profile_id = %s
        """,
        (profile_id,),
    ).fetchone()


def lock(
    conn: psycopg.Connection, profile_id: UUID, application_id: UUID
) -> dict[str, Any] | None:
    return conn.execute(
        """
        select a.id, a.status, j.company_id
        from applications a join jobs j on j.id = a.job_id
        where a.id = %s and a.profile_id = %s
        for update of a
        """,
        (application_id, profile_id),
    ).fetchone()


def company_of(conn: psycopg.Connection, application_id: UUID) -> UUID | None:
    row = conn.execute(
        "select j.company_id from applications a join jobs j on j.id = a.job_id "
        "where a.id = %s",
        (application_id,),
    ).fetchone()
    return row["company_id"] if row else None


def open_with_places(conn: psycopg.Connection, profile_id: UUID | str) -> list[dict[str, Any]]:
    """Found and shortlisted applications, with the job fields that decide area matching."""
    return conn.execute(
        """
        select a.id, j.source, j.title, j.location, j.region
        from applications a
        join jobs j on j.id = a.job_id
        where a.profile_id = %s and a.status in ('found', 'shortlisted')
        """,
        (profile_id,),
    ).fetchall()


def closed_by_score(
    conn: psycopg.Connection, profile_id: UUID | str, threshold: int, found_since: datetime
) -> list[dict[str, Any]]:
    """Closed applications found since a date that scored at least the threshold.

    Only jobs that never had an event besides 'found' qualify.
    """
    return conn.execute(
        """
        select a.id, j.source, j.external_id, j.title, j.location, j.region,
               j.salary_min, j.salary_max, j.closes_at,
               coalesce(c.name, 'Unknown employer') as company
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s and a.status = 'closed' and a.score >= %s
          and a.created_at >= %s
          and exists (select 1 from events e where e.application_id = a.id)
          and not exists (
              select 1 from events e where e.application_id = a.id and e.type <> 'found'
          )
        order by a.score desc, a.id
        """,
        (profile_id, threshold, found_since),
    ).fetchall()


def reopen(conn: psycopg.Connection, application_ids: list[UUID]) -> None:
    conn.execute(
        """
        update applications set status = 'shortlisted', updated_at = now()
        where id = any(%s) and status = 'closed'
        """,
        (application_ids,),
    )


def close_many(conn: psycopg.Connection, application_ids: list[UUID]) -> None:
    conn.execute(
        "update applications set status = 'closed', updated_at = now() where id = any(%s)",
        (application_ids,),
    )


def set_status(conn: psycopg.Connection, application_id: UUID, status: str) -> None:
    conn.execute(
        "update applications set status = %s, updated_at = now() where id = %s",
        (status, application_id),
    )


def add_feedback(
    conn: psycopg.Connection, application_id: UUID, action: str, reason: str | None
) -> None:
    conn.execute(
        "insert into feedback (application_id, action, reason) values (%s, %s, %s)",
        (application_id, action, reason),
    )


def recent_decisions(
    conn: psycopg.Connection, profile_id: UUID | str, limit: int = 100
) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select f.action, j.title, coalesce(c.name, 'Unknown employer') as company
        from feedback f
        join applications a on a.id = f.application_id
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s
        order by f.created_at desc
        limit %s
        """,
        (profile_id, limit),
    ).fetchall()


def detail(
    conn: psycopg.Connection, profile_id: UUID, application_id: UUID
) -> dict[str, Any] | None:
    return conn.execute(
        """
        select a.id, a.status, a.score, a.similarity, a.matched_skills, a.missing_skills,
               a.score_reason, j.title, j.location, j.region, j.salary_min, j.salary_max,
               j.source, j.external_id, j.url, j.description, c.id as company_id,
               coalesce(c.name, 'Unknown employer') as company, c.website, c.phone, c.email,
               c.address, c.about
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.id = %s and a.profile_id = %s
        """,
        (application_id, profile_id),
    ).fetchone()


def requirement_row(
    conn: psycopg.Connection, profile_id: UUID | str, application_id: UUID | str
) -> dict[str, Any] | None:
    return conn.execute(
        """
        select a.required_skills, a.preferred_skills, a.requirements_split,
               a.matched_skills, a.missing_skills
        from applications a
        where a.id = %s and a.profile_id = %s
        """,
        (application_id, profile_id),
    ).fetchone()


def tailoring_context(conn: psycopg.Connection, application_id: str) -> dict[str, Any] | None:
    return conn.execute(
        """
        select a.id, a.profile_id, a.status, j.source, j.external_id, j.title, j.location,
               j.description, j.company_id, coalesce(c.name, 'Unknown employer') as company
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.id = %s
        """,
        (application_id,),
    ).fetchone()


def next_tailoring(
    conn: psycopg.Connection, skip: list[str], only_untried: bool
) -> dict[str, Any] | None:
    """The next job to tailor, with `resumable` when its cut-off run can carry on.

    Untried means no resume run has started since the job was last set to tailoring, except a
    run that was abandoned (cut off), which does not count as tried. `resumable` also requires
    the run to have started after the last CV change (`profiles.current_resume_set_at`); a run
    from before a switch or upload starts fresh instead.
    """
    return conn.execute(
        """
        select a.id,
               exists (
                   select 1 from graph_runs g
                   where g.graph = 'resume' and g.application_id = a.id
                     and g.error = %s and g.started_at >= a.updated_at
                     and g.started_at >= coalesce(p.current_resume_set_at, '-infinity')
               ) as resumable
        from applications a
        join profiles p on p.id = a.profile_id
        where a.status = 'tailoring'
          and a.id <> all(%s::uuid[])
          and (not %s or not exists (
              select 1 from graph_runs g
              where g.graph = 'resume' and g.application_id = a.id
                and g.error is distinct from %s and g.started_at >= a.updated_at
          ))
        order by a.updated_at, a.id
        limit 1
        """,
        (runs_repo.ABANDONED, skip, only_untried, runs_repo.ABANDONED),
    ).fetchone()


def resume_state(conn: psycopg.Connection, application_id: str) -> dict[str, Any] | None:
    return conn.execute(
        "select status, resume_id from applications where id = %s", (application_id,)
    ).fetchone()


def set_resume(
    conn: psycopg.Connection, application_id: str, resume_id: UUID, status: str
) -> None:
    conn.execute(
        "update applications set resume_id = %s, status = %s, updated_at = now() where id = %s",
        (resume_id, status, application_id),
    )


def review_rows(conn: psycopg.Connection, profile_id: UUID) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select a.id, a.status, a.resume_id, a.updated_at, j.title,
               coalesce(c.name, 'Unknown employer') as company
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s and a.status in ('tailoring', 'ready')
        order by a.updated_at desc, a.id
        """,
        (profile_id,),
    ).fetchall()


def review_row(
    conn: psycopg.Connection, profile_id: UUID, application_id: UUID
) -> dict[str, Any] | None:
    return conn.execute(
        """
        select a.id, a.status, a.resume_id, a.updated_at, j.title,
               coalesce(c.name, 'Unknown employer') as company
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s and a.id = %s
        """,
        (profile_id, application_id),
    ).fetchone()
