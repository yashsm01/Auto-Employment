"""Rows for the Activity feed. Each query is scoped to one profile, and to the range start when
one is given (None means all time). graph_runs has no profile column, so search runs are not
scoped: the app has one profile today, and every lead run belongs to it."""

from datetime import datetime
from typing import Any
from uuid import UUID

import psycopg

# Each list is read newest first and capped here, so a long history is never loaded whole.
ROW_LIMIT = 1000
# Which emails a feed filter needs, decided in SQL so the cap applies to the right rows.
EMAIL_SCOPES = {
    "all": "true",
    "emails": "e.kind <> 'follow_up'",
    "follow_ups": "e.kind = 'follow_up'",
    "bounced": "e.status = 'failed' and left(e.error, 8) = 'Bounced:'",
}
_OUTBOX_JOB = """
    from outbox o
    join applications a on a.id = o.application_id
    join jobs j on j.id = a.job_id
    left join companies c on c.id = j.company_id
"""


def email_rows(conn: psycopg.Connection, profile_id: UUID | str,
               start: datetime | None, scope: str = "all") -> list[dict[str, Any]]:
    """The newest outbox emails of this profile, within the scope and the row limit.
    Follow-up numbers count all of an application's follow-ups, so the range and scope filters
    are applied after the numbering."""
    return conn.execute(
        f"""
        select * from (
            select o.id as outbox_id, o.application_id, o.kind, o.status, o.to_address,
                   o.subject, o.error,
                   coalesce(o.sent_at, o.scheduled_at) as at,
                   case when o.kind = 'follow_up' then row_number() over (
                       partition by o.application_id, o.kind
                       order by coalesce(o.sent_at, o.scheduled_at), o.id
                   ) end as follow_up_number,
                   a.kind as application_kind, a.auto_approved_at,
                   j.title as job_title, j.description, j.source as job_source,
                   j.external_id as job_external_id,
                   j.company_id, coalesce(c.name, 'Unknown employer') as company
            {_OUTBOX_JOB}
            where a.profile_id = %s and o.channel = 'email'
        ) e
        where (%s::timestamptz is null or e.at >= %s) and ({EMAIL_SCOPES[scope]})
        order by e.at desc, e.outbox_id
        limit %s
        """,
        (profile_id, start, start, ROW_LIMIT),
    ).fetchall()


def address_facts(conn: psycopg.Connection, company_ids: list[UUID]) -> list[dict[str, Any]]:
    if not company_ids:
        return []
    return conn.execute(
        "select company_id, value, source from company_facts "
        "where company_id = any(%s) and field in ('email', 'hiring_email')",
        (company_ids,),
    ).fetchall()


def recruiter_addresses(conn: psycopg.Connection, company_ids: list[UUID]) -> list[dict[str, Any]]:
    if not company_ids:
        return []
    return conn.execute(
        "select company_id, email from contacts "
        "where company_id = any(%s) and role = 'recruiter' and source = 'website' "
        "and email is not null",
        (company_ids,),
    ).fetchall()


def company_saved_emails(conn: psycopg.Connection, company_ids: list[UUID]) -> list[dict[str, Any]]:
    """The employer's own email as saved on the company record."""
    if not company_ids:
        return []
    return conn.execute(
        "select id as company_id, email from companies "
        "where id = any(%s) and email is not null",
        (company_ids,),
    ).fetchall()


def notification_rows(conn: psycopg.Connection, profile_id: UUID | str,
                      start: datetime | None) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select * from (
            select id, kind, text, status, error, dedupe_key,
                   coalesce(sent_at, created_at) as at
            from notifications
            where profile_id = %s
        ) n
        where %s::timestamptz is null or n.at >= %s
        order by n.at desc, n.id
        limit %s
        """,
        (profile_id, start, start, ROW_LIMIT),
    ).fetchall()


def applications_for_profile(conn: psycopg.Connection, profile_id: UUID | str,
                             application_ids: list[UUID]) -> dict[UUID, dict[str, Any]]:
    if not application_ids:
        return {}
    rows = conn.execute(
        """
        select a.id, a.kind, j.title as job_title,
               coalesce(c.name, 'Unknown employer') as company
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s and a.id = any(%s)
        """,
        (profile_id, application_ids),
    ).fetchall()
    return {row["id"]: row for row in rows}


def event_rows(conn: psycopg.Connection, profile_id: UUID | str, types: tuple[str, ...],
               start: datetime | None) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select * from (
            select e.id, e.type, e.payload, e.created_at as at, a.id as application_id,
                   a.kind as application_kind, j.title as job_title,
                   coalesce(c.name, 'Unknown employer') as company
            from events e
            join applications a on a.id = e.application_id
            join jobs j on j.id = a.job_id
            left join companies c on c.id = j.company_id
            where a.profile_id = %s and e.type = any(%s)
        ) ev
        where %s::timestamptz is null or ev.at >= %s
        order by ev.at desc, ev.id
        limit %s
        """,
        (profile_id, list(types), start, start, ROW_LIMIT),
    ).fetchall()


def search_rows(conn: psycopg.Connection, start: datetime | None) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select * from (
            select id, status, output, error, coalesce(finished_at, started_at) as at
            from graph_runs
            where graph = 'lead'
        ) r
        where %s::timestamptz is null or r.at >= %s
        order by r.at desc, r.id
        limit %s
        """,
        (start, start, ROW_LIMIT),
    ).fetchall()


def summary_counts(conn: psycopg.Connection, profile_id: UUID | str,
                   start: datetime | None) -> dict[str, int]:
    """The feed summary, counted in SQL over the whole range, not from the rows shown."""
    row = conn.execute(
        """
        select
          (select count(*) from outbox o join applications a on a.id = o.application_id
            where a.profile_id = %(profile)s and o.channel = 'email'
              and o.kind <> 'follow_up' and o.status = 'sent'
              and (%(start)s::timestamptz is null
                   or coalesce(o.sent_at, o.scheduled_at) >= %(start)s)) as emails_sent,
          (select count(*) from outbox o join applications a on a.id = o.application_id
            where a.profile_id = %(profile)s and o.kind = 'follow_up' and o.status = 'sent'
              and (%(start)s::timestamptz is null
                   or coalesce(o.sent_at, o.scheduled_at) >= %(start)s)) as follow_ups_sent,
          (select count(*) from outbox o join applications a on a.id = o.application_id
            where a.profile_id = %(profile)s and o.channel = 'email' and o.status = 'failed'
              and left(o.error, 8) = 'Bounced:'
              and (%(start)s::timestamptz is null
                   or coalesce(o.sent_at, o.scheduled_at) >= %(start)s)) as bounces,
          (select count(*) from events e join applications a on a.id = e.application_id
            where a.profile_id = %(profile)s and e.type = 'replied'
              and (%(start)s::timestamptz is null or e.created_at >= %(start)s)) as replies,
          (select count(*) from notifications n
            where n.profile_id = %(profile)s and n.status = 'sent'
              and (%(start)s::timestamptz is null
                   or coalesce(n.sent_at, n.created_at) >= %(start)s)) as whatsapp_sent,
          (select count(*) from notifications n
            where n.profile_id = %(profile)s and n.status = 'failed'
              and (%(start)s::timestamptz is null
                   or coalesce(n.sent_at, n.created_at) >= %(start)s))
          + (select count(*) from outbox o join applications a on a.id = o.application_id
            where a.profile_id = %(profile)s and o.channel = 'whatsapp' and o.status = 'failed'
              and (%(start)s::timestamptz is null
                   or coalesce(o.sent_at, o.scheduled_at) >= %(start)s)) as whatsapp_failed,
          (select count(*) from outbox o join applications a on a.id = o.application_id
            where a.profile_id = %(profile)s and o.channel = 'whatsapp' and o.status = 'sent'
              and (%(start)s::timestamptz is null
                   or coalesce(o.sent_at, o.scheduled_at) >= %(start)s)) as whatsapp_to_employers
        """,
        {"profile": profile_id, "start": start},
    ).fetchone()
    return dict(row)


def employer_whatsapp_rows(conn: psycopg.Connection, profile_id: UUID | str,
                           start: datetime | None) -> list[dict[str, Any]]:
    """The WhatsApp messages the app queued or sent to employers, newest first."""
    return conn.execute(
        """
        select o.application_id, o.status, o.to_address, o.subject, o.error,
               coalesce(o.sent_at, o.scheduled_at) as at,
               a.kind as application_kind, j.title as job_title,
               coalesce(c.name, 'Unknown employer') as company
        from outbox o
        join applications a on a.id = o.application_id
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s and o.channel = 'whatsapp'
          and (%s::timestamptz is null or coalesce(o.sent_at, o.scheduled_at) >= %s)
        order by coalesce(o.sent_at, o.scheduled_at) desc, o.id
        limit %s
        """,
        (profile_id, start, start, ROW_LIMIT),
    ).fetchall()


def queued_emails(conn: psycopg.Connection, profile_id: UUID | str) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select o.application_id, o.kind, o.status, o.to_address, o.scheduled_at,
               j.title as job_title, coalesce(c.name, 'Unknown employer') as company
        from outbox o
        join applications a on a.id = o.application_id
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s and o.channel = 'email' and o.status = 'queued'
        order by o.scheduled_at, o.id
        """,
        (profile_id,),
    ).fetchall()


def follow_ups_due(conn: psycopg.Connection, profile_id: UUID | str) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select a.id as application_id, a.next_follow_up as due, j.title as job_title,
               coalesce(c.name, 'Unknown employer') as company
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s and a.status in ('sent', 'followed_up')
          and a.next_follow_up is not null
        order by a.next_follow_up, a.id
        """,
        (profile_id,),
    ).fetchall()
