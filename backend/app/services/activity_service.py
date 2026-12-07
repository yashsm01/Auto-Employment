"""The Activity feed: merges what the app already recorded into one newest-first list.

Ranges: "today" is the New Zealand day, from its midnight; "week" is the last seven days of 24
hours; "all" has no start. The summary counts the whole range, before the kind filter and the
item limit.
"""

import re
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import psycopg

from app.core.whatsapp_invite import invited_in_from_subject
from app.core.workdays import nz_day_start
from app.repositories import activity_repo, outbox_repo
from app.schemas.activity import (
    ActivityItem,
    ActivitySummary,
    ActivityView,
    ComingUp,
    SearchSource,
    UpcomingEmail,
    UpcomingFollowUp,
    WaitingJob,
)
from app.services.application_service import source_label
from app.services.lead_service import DROP_KEYS

MAX_ITEMS = activity_repo.ROW_LIMIT
_BOUNCE_PREFIX = "Bounced:"
# Where an address was found, in the order to prefer when several facts hold it.
_FACT_SOURCES = {
    "job_post": "the advert",
    "website": "their website",
    "places": "Google Maps",
    "nzbn": "NZ business register",
    "tavily": "web research",
    "manual": "typed by you",
}
_UUID_IN_TEXT = re.compile(
    r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"
)
_FILTER_KINDS = {
    "emails": {"email"},
    "follow_ups": {"follow_up"},
    "whatsapp": {"whatsapp", "whatsapp_employer"},
    "searches": {"search"},
}
# The email rows each filter needs (see activity_repo.EMAIL_SCOPES).
_EMAIL_SCOPE_FOR_KIND = {
    "all": "all",
    "emails": "emails",
    "follow_ups": "follow_ups",
    "replies": "bounced",
}


def _range_start(range_: str, now: datetime) -> datetime | None:
    if range_ == "today":
        return nz_day_start(now)
    if range_ == "week":
        return now - timedelta(days=7)
    return None


def _fact_index(rows: list[dict[str, Any]]) -> dict[tuple[Any, str], set[str]]:
    index: dict[tuple[Any, str], set[str]] = {}
    for row in rows:
        key = (row["company_id"], row["value"].strip().lower())
        index.setdefault(key, set()).add(row["source"])
    return index


def _address_source(row: dict[str, Any], facts: dict, recruiters: set, saved: set) -> str:
    address = (row["to_address"] or "").strip().lower()
    if address and address in (row["description"] or "").lower():
        return "the advert"
    sources = facts.get((row["company_id"], address), set())
    for source, label in _FACT_SOURCES.items():
        if source in sources:
            return label
    if (row["company_id"], address) in recruiters:
        return "their website"
    if (row["company_id"], address) in saved:
        return "the employer's saved details"
    return "typed by you"


def _email_item(row: dict[str, Any], facts: dict, recruiters: set,
                saved: set) -> ActivityItem:
    bounced = row["status"] == "failed" and (row["error"] or "").startswith(_BOUNCE_PREFIX)
    return ActivityItem(
        kind="follow_up" if row["kind"] == "follow_up" else "email",
        at=row["at"],
        status="bounced" if bounced else row["status"],
        application_id=row["application_id"],
        application_kind=row["application_kind"],
        job_title=row["job_title"],
        company=row["company"],
        to=row["to_address"],
        subject=row["subject"],
        job_source=source_label(row["job_source"], row["job_external_id"]),
        address_source=_address_source(row, facts, recruiters, saved),
        approved_by="auto" if row["auto_approved_at"] else "you",
        follow_up_number=row["follow_up_number"],
        error=row["error"],
    )


def _dedupe_application_id(dedupe_key: str | None) -> UUID | None:
    """The first UUID in a notification's dedupe key, such as auto-sent:{application id}."""
    match = _UUID_IN_TEXT.search(dedupe_key or "")
    return UUID(match.group(0)) if match else None


def _whatsapp_item(row: dict[str, Any], linked: dict[UUID, dict[str, Any]]) -> ActivityItem:
    application = linked.get(_dedupe_application_id(row["dedupe_key"]))
    # The user's phone number is never stored on a notification, so none is shown.
    return ActivityItem(
        kind="whatsapp",
        at=row["at"],
        status=row["status"],
        application_id=application["id"] if application else None,
        application_kind=application["kind"] if application else None,
        job_title=application["job_title"] if application else None,
        company=application["company"] if application else None,
        text=row["text"],
        error=row["error"],
    )


def _employer_whatsapp_item(row: dict[str, Any]) -> ActivityItem:
    return ActivityItem(
        kind="whatsapp_employer",
        at=row["at"],
        status=row["status"],
        application_id=row["application_id"],
        application_kind=row["application_kind"],
        job_title=row["job_title"],
        company=row["company"],
        to=row["to_address"],
        invited_in=invited_in_from_subject(row["subject"]),
        error=row["error"],
    )


def _event_item(row: dict[str, Any], kind: str) -> ActivityItem:
    return ActivityItem(
        kind=kind,
        at=row["at"],
        status="replied" if kind == "reply" else row["type"],
        application_id=row["application_id"],
        application_kind=row["application_kind"],
        job_title=row["job_title"],
        company=row["company"],
        text=(row["payload"] or {}).get("text"),
    )


def _count(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _search_item(row: dict[str, Any]) -> ActivityItem:
    # The stored output is written by the search graph, but a bad record must not fail the feed.
    output = row["output"] if isinstance(row["output"], dict) else {}
    raw_sources = output.get("sources")
    sources = [
        SearchSource(
            source=str(source.get("source", "")),
            jobs=_count(source.get("jobs")) or 0,
            status=str(source.get("status") or ""),
            detail=source.get("detail") if isinstance(source.get("detail"), str) else None,
        )
        for source in (raw_sources if isinstance(raw_sources, list) else [])
        if isinstance(source, dict)
    ]
    raw_dropped = output.get("dropped")
    dropped: dict[str, int] = {}
    for key in DROP_KEYS if isinstance(raw_dropped, dict) else ():
        count = _count(raw_dropped.get(key))
        if count is not None:
            dropped[key] = count
    return ActivityItem(
        kind="search",
        at=row["at"],
        status=row["status"],
        sources=sources,
        shortlisted=_count(output.get("shortlisted")),
        fetched=_count(output.get("fetched")),
        dropped=dropped,
        error=row["error"],
    )


def _keep(item: ActivityItem, kind: str) -> bool:
    if kind == "all":
        return True
    if kind == "replies":
        return item.kind == "reply" or (
            item.kind in {"email", "follow_up"} and item.status == "bounced"
        )
    return item.kind in _FILTER_KINDS[kind]


def _coming_up(conn: psycopg.Connection, profile_id: UUID | str) -> ComingUp:
    return ComingUp(
        queued=[
            UpcomingEmail(
                application_id=row["application_id"], job_title=row["job_title"],
                company=row["company"], to=row["to_address"], kind=row["kind"],
                status=row["status"], scheduled_at=row["scheduled_at"],
            )
            for row in activity_repo.queued_emails(conn, profile_id)
        ],
        follow_ups_due=[
            UpcomingFollowUp(
                application_id=row["application_id"], job_title=row["job_title"],
                company=row["company"], due=row["due"],
            )
            for row in activity_repo.follow_ups_due(conn, profile_id)
        ],
        waiting_for_email=[
            WaitingJob(application_id=row["id"], job_title=row["title"], company=row["company"])
            for row in outbox_repo.to_send_rows(conn, profile_id)
        ],
    )


def view(conn: psycopg.Connection, profile_id: UUID | str, range_: str, kind: str,
         now: datetime) -> ActivityView:
    start = _range_start(range_, now)
    items: list[ActivityItem] = []

    if kind in _EMAIL_SCOPE_FOR_KIND:
        email_rows = activity_repo.email_rows(
            conn, profile_id, start, _EMAIL_SCOPE_FOR_KIND[kind]
        )
        company_ids = list({row["company_id"] for row in email_rows if row["company_id"]})
        facts = _fact_index(activity_repo.address_facts(conn, company_ids))
        recruiters = {
            (row["company_id"], row["email"].strip().lower())
            for row in activity_repo.recruiter_addresses(conn, company_ids)
        }
        saved = {
            (row["company_id"], row["email"].strip().lower())
            for row in activity_repo.company_saved_emails(conn, company_ids)
        }
        items += [_email_item(row, facts, recruiters, saved) for row in email_rows]

    if kind in ("all", "whatsapp"):
        notifications = activity_repo.notification_rows(conn, profile_id, start)
        linked_ids = {_dedupe_application_id(row["dedupe_key"]) for row in notifications}
        linked = activity_repo.applications_for_profile(
            conn, profile_id, [app_id for app_id in linked_ids if app_id]
        )
        items += [_whatsapp_item(row, linked) for row in notifications]
        items += [
            _employer_whatsapp_item(row)
            for row in activity_repo.employer_whatsapp_rows(conn, profile_id, start)
        ]

    if kind in ("all", "replies"):
        items += [
            _event_item(row, "reply")
            for row in activity_repo.event_rows(conn, profile_id, ("replied",), start)
        ]
    if kind == "all":
        items += [
            _event_item(row, "step")
            for row in activity_repo.event_rows(
                conn, profile_id, ("approved", "skipped", "note"), start
            )
        ]
    if kind in ("all", "searches"):
        items += [_search_item(row) for row in activity_repo.search_rows(conn, start)]

    summary = ActivitySummary(**activity_repo.summary_counts(conn, profile_id, start))
    kept = [item for item in items if _keep(item, kind)]
    kept.sort(
        key=lambda item: (item.at, item.kind, str(item.application_id or ""), item.text or ""),
        reverse=True,
    )
    return ActivityView(
        items=kept[:MAX_ITEMS], summary=summary, coming_up=_coming_up(conn, profile_id)
    )
