"""The outbox queue, and how far each sent application has got."""

from datetime import date, datetime
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
from psycopg.types.json import Jsonb

# The error an employer WhatsApp row is failed with when the send may have happened, so it is
# not sent again. It counts as taken for the employer and toward the daily cap.
UNCONFIRMED_SEND = "Could not confirm the WhatsApp was sent; check your phone before trying again"

_JOB = """
    from applications a
    join jobs j on j.id = a.job_id
    left join companies c on c.id = j.company_id
"""


def application(
    conn: psycopg.Connection, profile_id: UUID | str, application_id: UUID | str
) -> dict[str, Any] | None:
    return conn.execute(
        f"""
        select a.id, a.status, a.kind, a.apply_method, a.resume_id, a.follow_ups, a.applied_at,
               j.title, j.description, j.url, j.company_id, c.email as company_email,
               coalesce(c.name, 'Unknown employer') as company
        {_JOB}
        where a.id = %s and a.profile_id = %s
        for update of a
        """,
        (application_id, profile_id),
    ).fetchone()


def contact_rows(
    conn: psycopg.Connection,
    profile_id: UUID | str,
    *,
    application_id: UUID | str | None = None,
    statuses: tuple[str, ...] | None = None,
) -> list[dict[str, Any]]:
    """This profile's applications, with what the employer's contact details need."""
    filters, params = ["a.profile_id = %s"], [profile_id]
    if application_id is not None:
        filters.append("a.id = %s")
        params.append(application_id)
    if statuses is not None:
        filters.append("a.status = any(%s)")
        params.append(list(statuses))
    return conn.execute(
        f"""
        select a.id, a.kind, a.status, j.title, j.description, j.url, j.company_id,
               c.name as company_name, coalesce(c.name, 'Unknown employer') as company,
               c.website, c.email as company_email,
               c.contacts_checked_at, c.contacts_attempted_at,
               exists (select 1 from company_facts f
                       where f.company_id = j.company_id
                         and f.field = 'site_unreadable') as site_unreadable
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where {" and ".join(filters)}
        order by a.updated_at desc, a.id
        """,
        params,
    ).fetchall()


def emailed_application_ids(conn: psycopg.Connection, application_ids: list[UUID]) -> set[UUID]:
    """The applications whose application email was sent (a queued or failed one does not count)."""
    if not application_ids:
        return set()
    rows = conn.execute(
        """
        select distinct application_id from outbox
        where application_id = any(%s) and kind = 'application' and channel = 'email'
          and status = 'sent'
        """,
        (application_ids,),
    ).fetchall()
    return {row["application_id"] for row in rows}


def first_application_addresses(
    conn: psycopg.Connection, application_ids: list[UUID]
) -> dict[UUID, str]:
    """The address of each application's first application email, newest row first.

    Cancelled emails do not count: they were never sent and will not be.
    """
    if not application_ids:
        return {}
    rows = conn.execute(
        """
        select application_id, to_address from outbox
        where application_id = any(%s) and kind = 'application' and channel = 'email'
          and status in ('queued', 'draft', 'sent', 'failed')
        order by scheduled_at desc, id
        """,
        (application_ids,),
    ).fetchall()
    found: dict[UUID, str] = {}
    for row in rows:
        found.setdefault(row["application_id"], row["to_address"])
    return found


def whatsapp_invite_fact(conn: psycopg.Connection, company_id: UUID) -> str | None:
    """The WhatsApp number the employer's own website invites applications to, if any."""
    row = conn.execute(
        "select value from company_facts where company_id = %s and field = 'whatsapp_invite' "
        "order by fetched_at desc limit 1",
        (company_id,),
    ).fetchone()
    return row["value"] if row else None


def company_emails(conn: psycopg.Connection, company_id: UUID | None) -> list[str]:
    if company_id is None:
        return []
    rows = conn.execute(
        "select value from company_facts where company_id = %s and field = 'email' "
        "order by fetched_at desc",
        (company_id,),
    ).fetchall()
    return [row["value"] for row in rows]


def hiring_emails(conn: psycopg.Connection, company_id: UUID | None) -> list[str]:
    if company_id is None:
        return []
    rows = conn.execute(
        "select value from company_facts where company_id = %s and field = 'hiring_email' "
        "order by fetched_at desc",
        (company_id,),
    ).fetchall()
    return [row["value"] for row in rows]


def recruiter_emails(conn: psycopg.Connection, company_id: UUID | None) -> list[str]:
    if company_id is None:
        return []
    rows = conn.execute(
        "select email from contacts where company_id = %s and role = 'recruiter' "
        "and source = 'website' and email is not null order by name",
        (company_id,),
    ).fetchall()
    return [row["email"] for row in rows]


def queue(
    conn: psycopg.Connection,
    *,
    application_id: UUID | str,
    kind: str,
    to: str,
    subject: str,
    body: str,
    attachment_path: Path | None,
    attachment_name: str | None,
    reply_to_message_id: str | None,
    scheduled_at: datetime,
    status: str = "queued",
    channel: str = "email",
) -> UUID:
    return conn.execute(
        """
        insert into outbox (application_id, channel, kind, to_address, subject, body,
                            attachment_path, attachment_name, reply_to_message_id, scheduled_at,
                            status)
        values (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        returning id
        """,
        (application_id, channel, kind, to, subject, body,
         str(attachment_path) if attachment_path else None, attachment_name,
         reply_to_message_id, scheduled_at, status),
    ).fetchone()["id"]


def pending(conn: psycopg.Connection, application_id: UUID | str, kind: str) -> dict | None:
    """A queued, failed or waiting draft email of this kind that has not been dealt with yet."""
    return conn.execute(
        "select * from outbox where application_id = %s and kind = %s "
        "and status in ('queued', 'failed', 'draft') order by scheduled_at desc limit 1",
        (application_id, kind),
    ).fetchone()


def get(conn: psycopg.Connection, profile_id: UUID | str, outbox_id: UUID | str) -> dict | None:
    return conn.execute(
        """
        select o.* from outbox o join applications a on a.id = o.application_id
        where o.id = %s and a.profile_id = %s
        """,
        (outbox_id, profile_id),
    ).fetchone()


def application_kind(conn: psycopg.Connection, application_id: UUID | str) -> str | None:
    row = conn.execute(
        "select kind from applications where id = %s", (application_id,)
    ).fetchone()
    return row["kind"] if row else None


def set_status(conn: psycopg.Connection, outbox_id: UUID | str, status: str) -> None:
    conn.execute("update outbox set status = %s where id = %s", (status, outbox_id))


def retry(conn: psycopg.Connection, outbox_id: UUID | str, now: datetime) -> None:
    conn.execute(
        "update outbox set status = 'queued', attempts = 0, error = null, scheduled_at = %s "
        "where id = %s",
        (now, outbox_id),
    )


def next_due(conn: psycopg.Connection, now: datetime, skip: list[str]) -> dict | None:
    return conn.execute(
        """
        select o.*, a.profile_id, a.kind as application_kind, j.title
        from outbox o
        join applications a on a.id = o.application_id
        join jobs j on j.id = a.job_id
        where o.status = 'queued' and o.channel = 'email'
          and o.scheduled_at <= %s and o.id <> all(%s::uuid[])
        order by case when a.kind = 'speculative' then 1 else 0 end, o.scheduled_at, o.id
        limit 1
        """,
        (now, skip),
    ).fetchone()


def cancel_speculative_pending(conn: psycopg.Connection, profile_id: UUID | str) -> None:
    """Google Maps outreach is off: this profile's enquiries that are not sent yet are cancelled."""
    conn.execute(
        """
        update outbox o set status = 'cancelled' from applications a
        where a.id = o.application_id and a.profile_id = %s and a.kind = 'speculative'
          and o.kind in ('application', 'follow_up') and o.status in ('queued', 'failed', 'draft')
        """,
        (profile_id,),
    )


def speculative_ids(conn: psycopg.Connection, profile_id: UUID | str,
                    statuses: list[str]) -> list[UUID]:
    rows = conn.execute(
        "select id from applications where profile_id = %s and kind = 'speculative' "
        "and status = any(%s)",
        (profile_id, statuses),
    ).fetchall()
    return [row["id"] for row in rows]


def mark_sent(conn: psycopg.Connection, outbox_id: UUID | str, message_id: str,
              now: datetime) -> None:
    conn.execute(
        "update outbox set status = 'sent', message_id = %s, sent_at = %s, "
        "attempts = attempts + 1, error = null where id = %s",
        (message_id, now, outbox_id),
    )


def record_failure(conn: psycopg.Connection, outbox_id: UUID | str, error: str,
                   max_attempts: int, retry_at: datetime) -> str:
    return conn.execute(
        """
        update outbox set
            attempts = attempts + 1,
            error = %s,
            scheduled_at = %s,
            status = case when attempts + 1 >= %s then 'failed' else 'queued' end
        where id = %s
        returning status
        """,
        (error, retry_at, max_attempts, outbox_id),
    ).fetchone()["status"]


def sent_since(conn: psycopg.Connection, profile_id: UUID | str, since: datetime) -> int:
    return conn.execute(
        """
        select count(*) as n from outbox o join applications a on a.id = o.application_id
        where a.profile_id = %s and o.channel = 'email' and o.status = 'sent' and o.sent_at >= %s
        """,
        (profile_id, since),
    ).fetchone()["n"]


def first_sent(conn: psycopg.Connection, application_id: UUID | str) -> dict | None:
    return conn.execute(
        "select * from outbox where application_id = %s and kind = 'application' "
        "and channel = 'email' and status = 'sent' order by sent_at limit 1",
        (application_id,),
    ).fetchone()


def cancel_pending_follow_ups(conn: psycopg.Connection, application_id: UUID | str) -> None:
    conn.execute(
        "update outbox set status = 'cancelled' where application_id = %s "
        "and kind = 'follow_up' and status in ('queued', 'failed', 'draft')",
        (application_id,),
    )


def release_draft(conn: psycopg.Connection, outbox_id: UUID | str, now: datetime) -> None:
    """The user approved a waiting follow-up: it is queued and goes out on the next run."""
    conn.execute(
        "update outbox set status = 'queued', scheduled_at = %s "
        "where id = %s and status = 'draft'",
        (now, outbox_id),
    )


def follow_up_settings(conn: psycopg.Connection, profile_id: UUID | str) -> dict[str, Any]:
    row = conn.execute(
        "select ai -> 'follow_ups' as follow_ups from settings where profile_id = %s",
        (profile_id,),
    ).fetchone()
    return (row["follow_ups"] if row else None) or {}


def save_follow_up_settings(conn: psycopg.Connection, profile_id: UUID | str,
                            value: dict[str, Any]) -> None:
    conn.execute(
        """
        insert into settings (profile_id, ai) values (%s, %s)
        on conflict (profile_id) do update set ai = settings.ai || excluded.ai, updated_at = now()
        """,
        (profile_id, Jsonb({"follow_ups": value})),
    )


def daily_limit(conn: psycopg.Connection, profile_id: UUID | str) -> int:
    return conn.execute(
        "select daily_send_limit from profiles where id = %s", (profile_id,)
    ).fetchone()["daily_send_limit"]


def set_daily_limit(conn: psycopg.Connection, profile_id: UUID | str, limit: int) -> None:
    conn.execute("update profiles set daily_send_limit = %s where id = %s", (limit, profile_id))


# How far each application has got.

def set_method(conn: psycopg.Connection, application_id: UUID | str, method: str | None) -> None:
    conn.execute(
        "update applications set apply_method = %s, updated_at = now() where id = %s",
        (method, application_id),
    )


def mark_applied(conn: psycopg.Connection, application_id: UUID | str, method: str,
                 now: datetime, next_follow_up: date) -> None:
    conn.execute(
        """
        update applications set status = 'sent', apply_method = %s, applied_at = %s,
            follow_ups = 0, next_follow_up = %s, updated_at = now()
        where id = %s
        """,
        (method, now, next_follow_up, application_id),
    )


def mark_followed_up(conn: psycopg.Connection, application_id: UUID | str,
                     next_follow_up: date | None) -> None:
    conn.execute(
        """
        update applications set status = 'followed_up', follow_ups = follow_ups + 1,
            next_follow_up = %s, updated_at = now()
        where id = %s
        """,
        (next_follow_up, application_id),
    )


def set_outcome(conn: psycopg.Connection, application_id: UUID | str, status: str) -> None:
    conn.execute(
        "update applications set status = %s, next_follow_up = null, updated_at = now() "
        "where id = %s",
        (status, application_id),
    )


def stop_follow_ups(conn: psycopg.Connection, application_id: UUID | str) -> None:
    conn.execute(
        "update applications set next_follow_up = null, updated_at = now() where id = %s",
        (application_id,),
    )


def awaiting_reply(conn: psycopg.Connection) -> list[dict[str, Any]]:
    """Emailed applications with no reply yet, and the address they went to."""
    return conn.execute(
        """
        select a.id, a.profile_id, a.kind, a.applied_at, o.to_address, o.id as outbox_id,
               j.title, j.company_id, coalesce(c.name, 'The employer') as company
        from applications a
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        join lateral (
            select id, to_address from outbox
            where application_id = a.id and kind = 'application' and channel = 'email'
              and status = 'sent'
            order by sent_at limit 1
        ) o on true
        where a.apply_method = 'email' and a.status in ('sent', 'followed_up')
        """
    ).fetchall()


def follow_ups_due(conn: psycopg.Connection, today: date) -> list[dict[str, Any]]:
    return conn.execute(
        f"""
        select a.id, a.profile_id, a.kind, a.follow_ups, a.applied_at, a.next_follow_up, j.title,
               coalesce(c.name, 'the employer') as company
        {_JOB}
        where a.apply_method = 'email' and a.status in ('sent', 'followed_up')
          and a.next_follow_up is not null and a.next_follow_up <= %s
        """,
        (today,),
    ).fetchall()


def to_send_rows(conn: psycopg.Connection, profile_id: UUID | str) -> list[dict[str, Any]]:
    return conn.execute(
        f"""
        select a.id, a.kind, j.title, j.description, j.url, j.company_id, c.email as company_email,
               coalesce(c.name, 'Unknown employer') as company, r.id as resume_id,
               coalesce(r.content ->> 'cover_note', '') as cover_note
        {_JOB}
        left join resumes r on r.id = a.resume_id
        where a.profile_id = %s and a.status = 'approved' and a.apply_method is null
        order by a.updated_at desc
        """,
        (profile_id,),
    ).fetchall()


def employer_whatsapp_by_application(conn: psycopg.Connection,
                                      profile_id: UUID | str) -> dict[UUID, dict[str, Any]]:
    """The newest employer WhatsApp row of each application, whatever its status."""
    rows = conn.execute(
        """
        select distinct on (o.application_id) o.application_id, o.status, o.to_address,
               o.subject, o.error
        from outbox o
        join applications a on a.id = o.application_id
        where a.profile_id = %s and o.channel = 'whatsapp'
        order by o.application_id, o.scheduled_at desc, o.id desc
        """,
        (profile_id,),
    ).fetchall()
    return {row["application_id"]: row for row in rows}


def outbox_rows(conn: psycopg.Connection, profile_id: UUID | str,
                status: str) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select o.*, a.kind as application_kind, j.title,
               coalesce(c.name, 'Unknown employer') as company
        from outbox o
        join applications a on a.id = o.application_id
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where a.profile_id = %s and o.channel = 'email' and o.status = %s
        order by o.scheduled_at
        """,
        (profile_id, status),
    ).fetchall()


def waiting_rows(conn: psycopg.Connection, profile_id: UUID | str) -> list[dict[str, Any]]:
    return conn.execute(
        f"""
        select a.id, a.kind as application_kind, a.apply_method, a.applied_at, a.follow_ups,
               a.next_follow_up, j.title,
               j.url, coalesce(c.name, 'Unknown employer') as company,
               (select to_address from outbox
                where application_id = a.id and kind = 'application' and channel = 'email'
                  and status = 'sent'
                order by sent_at limit 1) as to_address
        {_JOB}
        where a.profile_id = %s and a.status in ('sent', 'followed_up')
        order by a.next_follow_up nulls last, a.applied_at
        """,
        (profile_id,),
    ).fetchall()


def replied_rows(conn: psycopg.Connection, profile_id: UUID | str) -> list[dict[str, Any]]:
    return conn.execute(
        f"""
        select a.id, a.status, a.updated_at, j.title,
               coalesce(c.name, 'Unknown employer') as company
        {_JOB}
        where a.profile_id = %s and a.status = 'replied'
        order by a.updated_at desc
        limit 20
        """,
        (profile_id,),
    ).fetchall()


def manual_follow_ups_due(conn: psycopg.Connection, today: date) -> list[dict[str, Any]]:
    return conn.execute(
        f"""
        select a.id, a.profile_id, a.next_follow_up, j.title,
               coalesce(c.name, 'the employer') as company
        {_JOB}
        where a.apply_method = 'manual' and a.status in ('sent', 'followed_up')
          and a.next_follow_up is not null and a.next_follow_up <= %s
        """,
        (today,),
    ).fetchall()


def employer_candidates(conn: psycopg.Connection, profile_id: UUID | str,
                        since: datetime) -> list[dict[str, Any]]:
    """Applications auto-approved since the given time that could carry an employer WhatsApp: the
    advert's description and the employer, and the tailored resume the CV is taken from."""
    return conn.execute(
        f"""
        select a.id, a.kind, j.description, j.company_id, a.resume_id,
               coalesce(c.name, 'Unknown employer') as company, j.title
        {_JOB}
        where a.profile_id = %s and a.auto_approved_at >= %s
          and a.status in ('approved', 'sent', 'followed_up')
        order by a.updated_at desc, a.id
        """,
        (profile_id, since),
    ).fetchall()


def has_employer_whatsapp(conn: psycopg.Connection, application_id: UUID | str) -> bool:
    """Whether this application already has an employer WhatsApp row, whatever its status."""
    row = conn.execute(
        "select exists (select 1 from outbox where application_id = %s and channel = 'whatsapp') "
        "as found",
        (application_id,),
    ).fetchone()
    return bool(row["found"])


def employer_whatsapp_taken(conn: psycopg.Connection, profile_id: UUID | str,
                            company_id: UUID) -> bool:
    """Whether this employer already has a WhatsApp queued or sent, or one that may have been sent
    and could not be confirmed. Other failed and cancelled ones do not count."""
    row = conn.execute(
        """
        select exists (
            select 1 from outbox o
            join applications a on a.id = o.application_id
            join jobs j on j.id = a.job_id
            where a.profile_id = %s and j.company_id = %s and o.channel = 'whatsapp'
              and (o.status in ('queued', 'sent')
                   or (o.status = 'failed' and o.error = %s))
        ) as found
        """,
        (profile_id, company_id, UNCONFIRMED_SEND),
    ).fetchone()
    return bool(row["found"])


def employer_whatsapp_on_day(conn: psycopg.Connection, profile_id: UUID | str,
                             start: datetime, end: datetime) -> int:
    """The employer WhatsApps that count toward the daily cap on the NZ day from start to end:
    queued ones by when they are scheduled, sent ones by when they were sent, and ones failed as
    "could not confirm" by when they failed (outbox has no attempt time, so scheduled_at is it).
    Other failed and cancelled rows do not count."""
    return conn.execute(
        """
        select count(*) as n from outbox o join applications a on a.id = o.application_id
        where a.profile_id = %(profile)s and o.channel = 'whatsapp'
          and (
            (o.status = 'queued' and o.scheduled_at >= %(start)s and o.scheduled_at < %(end)s)
            or (o.status = 'sent' and o.sent_at >= %(start)s and o.sent_at < %(end)s)
            or (o.status = 'failed' and o.error = %(unconfirmed)s
                and o.scheduled_at >= %(start)s and o.scheduled_at < %(end)s)
          )
        """,
        {"profile": profile_id, "start": start, "end": end, "unconfirmed": UNCONFIRMED_SEND},
    ).fetchone()["n"]


def has_open_employer_whatsapp(conn: psycopg.Connection, application_id: UUID | str) -> bool:
    """Whether this application has an employer WhatsApp queued or sent: one that carries the
    application, so no apply-yourself update is needed. Failed and cancelled rows do not."""
    row = conn.execute(
        "select exists (select 1 from outbox where application_id = %s and channel = 'whatsapp' "
        "and status in ('queued', 'sent')) as found",
        (application_id,),
    ).fetchone()
    return bool(row["found"])


def cancel_employer_whatsapp(conn: psycopg.Connection, outbox_id: UUID | str, reason: str) -> None:
    """The employer WhatsApp is not sent after all; the reason says why, in plain words. Only a
    row still queued is changed, so a cancel made by the user is never overwritten."""
    conn.execute(
        "update outbox set status = 'cancelled', error = %s "
        "where id = %s and status = 'queued'",
        (reason, outbox_id),
    )


def mark_employer_applied(conn: psycopg.Connection, application_id: UUID | str,
                         now: datetime) -> None:
    """An employer WhatsApp went out, so the application is sent. Only an approved application
    with no email or other apply method moves, so a queued email keeps its normal behaviour.
    apply_method is left alone: the employer WhatsApp is not an apply method."""
    conn.execute(
        "update applications set status = 'sent', applied_at = %s, updated_at = now() "
        "where id = %s and status = 'approved' and apply_method is null",
        (now, application_id),
    )


def mark_sent_without_cv(conn: psycopg.Connection, outbox_id: UUID | str, note: str,
                         now: datetime) -> None:
    """The employer got the text but WhatsApp refused the CV. The employer counts as messaged."""
    conn.execute(
        "update outbox set status = 'sent', sent_at = %s, attempts = attempts + 1, error = %s "
        "where id = %s",
        (now, note, outbox_id),
    )


def employer_whatsapp_state(conn: psycopg.Connection,
                              outbox_id: UUID | str) -> dict[str, Any] | None:
    """The current state that decides whether an employer WhatsApp may still be sent: read fresh
    just before each send, not from the start of the pass. None when the row is no longer queued."""
    return conn.execute(
        """
        select a.status as application_status, p.auto_mode,
               exists (select 1 from outreach_blocks b
                       where b.profile_id = a.profile_id and b.company_id = j.company_id) as blocked
        from outbox o
        join applications a on a.id = o.application_id
        join jobs j on j.id = a.job_id
        join profiles p on p.id = a.profile_id
        where o.id = %s and o.status = 'queued'
        """,
        (outbox_id,),
    ).fetchone()


def due_employer_whatsapp(conn: psycopg.Connection, now: datetime) -> list[dict[str, Any]]:
    return conn.execute(
        """
        select o.id, o.application_id, a.profile_id, o.to_address, o.body, o.attachment_path,
               o.attachment_name, o.subject,
               coalesce(c.name, 'Unknown employer') as company
        from outbox o
        join applications a on a.id = o.application_id
        join jobs j on j.id = a.job_id
        left join companies c on c.id = j.company_id
        where o.channel = 'whatsapp' and o.status = 'queued' and o.scheduled_at <= %s
        order by o.scheduled_at, o.id
        """,
        (now,),
    ).fetchall()


def mark_bounced(conn: psycopg.Connection, outbox_id: UUID | str, application_id: UUID | str,
                 error: str) -> None:
    """The email never arrived: the job goes back to "Ready to apply" for another address."""
    conn.execute("update outbox set status = 'failed', error = %s where id = %s",
                 (error, outbox_id))
    conn.execute(
        """
        update applications set status = 'approved', apply_method = null, applied_at = null,
            follow_ups = 0, next_follow_up = null, updated_at = now()
        where id = %s
        """,
        (application_id,),
    )
