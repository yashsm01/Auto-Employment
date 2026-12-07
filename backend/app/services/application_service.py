"""The application lifecycle and the data behind the Pipeline and Shortlist screens."""

from collections.abc import Callable
from typing import Any
from urllib.parse import quote
from uuid import UUID

import psycopg

from app.chains.resume_sections_chain import ResumeSectionsChain
from app.core.errors import Conflict, NotFound
from app.core.normalize import contains_term
from app.core.urls import safe_url
from app.repositories import (
    applications_repo,
    companies_repo,
    events_repo,
    profiles_repo,
    runs_repo,
    skills_repo,
)
from app.schemas.application import (
    ApplicationDetail,
    BoardCard,
    BoardColumn,
    DecisionResponse,
    EmployerDetail,
    EmployerFact,
    Pipeline,
    PipelineStats,
    Shortlist,
    ShortlistItem,
    ShortlistQuery,
    TimelineEvent,
)
from app.schemas.contacts import EmployerContacts
from app.schemas.feedback import Decision
from app.schemas.job import ScoreResult, StoredJob
from app.schemas.jobs_list import (
    JobFilters,
    JobList,
    JobRow,
    ShortlistAnyway,
)
from app.schemas.list_page import ListOption
from app.schemas.tailoring import BaseSections
from app.services import contact_service, coverage_service, lead_service
from app.services.list_paging import Facet, filter_and_count, page_of

_COLUMNS = (
    ("shortlisted", "Shortlisted", ("shortlisted",)),
    ("resume_ready", "Resume ready", ("tailoring", "ready", "approved")),
    ("sent", "Sent", ("sent",)),
    ("followed_up", "Followed up", ("followed_up",)),
    ("replied", "Replied", ("replied",)),
)
_STATUS_META = {
    "tailoring": "Waiting for resume tailoring",
    "ready": "Ready for your review",
    "approved": "Approved to send",
    "sent": "Sent",
    "followed_up": "Followed up",
    "replied": "Replied",
}
SOURCE_LABELS = {
    "trademe": "Trade Me",
    "gmail_alert": "Job alert email",
    "ats": "Company site",
    "serpapi": "Google Jobs",
    "example": "Example",
    "nearby": "Google Maps",
}
_BOARD_LABELS = {
    "site": "Employer website via Google Maps",
    "greenhouse": "Greenhouse",
    "lever": "Lever",
    "ashby": "Ashby",
}
_DECISIONS = {"approve": ("tailoring", "approved"), "skip": ("closed", "skipped")}
_OUTSIDE_PLACES_NOTES = ("Outside your areas", "Outside your places")
NOT_SHORTLISTABLE_STATUS = "Only a turned-down or skipped job can be shortlisted."
NOT_SHORTLISTABLE_NZ = "A job outside New Zealand can't be shortlisted."


def record_rejected(conn: psycopg.Connection, profile_id: str, jobs: list[StoredJob]) -> None:
    result = ScoreResult(score=0, reason="No skills in common with your resume.")
    for job in jobs:
        applications_repo.record_score(
            conn, profile_id, job.job_id, result, "closed", job.similarity
        )


def record_scored(
    conn: psycopg.Connection,
    profile_id: str,
    job: StoredJob,
    result: ScoreResult,
    threshold: int,
) -> UUID | None:
    """Store a score. Returns the application id when the job passes the threshold."""
    passed = result.score >= threshold
    status = "found" if passed else "closed"
    application_id = applications_repo.record_score(
        conn, profile_id, job.job_id, result, status, job.similarity
    )
    events_repo.add(conn, "found", application_id=application_id, payload={"score": result.score})
    return application_id if passed else None


def load_decisions(conn: psycopg.Connection, profile_id: UUID | str) -> list[Decision]:
    return [Decision(**row) for row in applications_repo.recent_decisions(conn, profile_id)]


def shortlist(conn: psycopg.Connection, application_ids: list[UUID]) -> None:
    applications_repo.mark_shortlisted(conn, application_ids)
    for application_id in application_ids:
        events_repo.add(conn, "shortlisted", application_id=application_id)


def decide(
    conn: psycopg.Connection,
    profile_id: UUID,
    application_id: UUID,
    action: str,
    reason: str | None,
) -> DecisionResponse:
    """Apply the user's approve or skip. Only a shortlisted job can be decided."""
    with conn.transaction():
        row = applications_repo.lock(conn, profile_id, application_id)
        if row is None:
            raise NotFound("Application not found")
        if row["status"] != "shortlisted":
            raise Conflict(f"Application is already {row['status']}")

        status, event_type = _DECISIONS[action]
        applications_repo.set_status(conn, application_id, status)
        applications_repo.add_feedback(conn, application_id, action, reason)
        events_repo.add(
            conn, event_type, application_id=application_id, company_id=row["company_id"]
        )
    return DecisionResponse(id=application_id, status=status)


def shortlist_anyway(
    conn: psycopg.Connection, profile_id: UUID, application_id: UUID
) -> ShortlistAnyway:
    """Put a turned-down or skipped job back on the shortlist, if it is in New Zealand."""
    with conn.transaction():
        row = applications_repo.shortlist_check(conn, profile_id, application_id)
        if row is None:
            raise NotFound("Application not found")
        if row["status"] != "closed" or row["applied_at"] is not None:
            raise Conflict(NOT_SHORTLISTABLE_STATUS)
        regions = profiles_repo.saved_regions(conn, profile_id)
        problem = lead_service.place_problem(
            row["location"], row["region"], row["title"], row["source"], regions
        )
        if problem == "outside_nz":
            raise Conflict(NOT_SHORTLISTABLE_NZ)

        applications_repo.set_status(conn, application_id, "shortlisted")
        events_repo.add(
            conn,
            "shortlisted",
            application_id=application_id,
            company_id=row["company_id"],
            payload={"anyway": True},
        )
    return ShortlistAnyway(id=application_id, status="shortlisted")


JOB_STATUS_OPTIONS = [
    ("in_play", "In play"),
    ("shortlisted", "Shortlisted"),
    ("turned_down", "Turned down"),
    ("skipped", "Skipped by you"),
    ("closed_after_applying", "Closed after applying"),
]
FOUND_LABELS = {"7": "Last 7 days", "30": "Last 30 days"}


def job_list(
    conn: psycopg.Connection, profile_id: UUID, filters: JobFilters, page: int, page_size: int
) -> JobList:
    """One page of the Jobs page: the counts, the filter choices and a reason for each job."""
    rows, total, counts = applications_repo.job_list(conn, profile_id, filters, page, page_size)
    facets = applications_repo.job_filter_options(conn, profile_id, filters)
    regions = profiles_repo.saved_regions(conn, profile_id)
    threshold = profiles_repo.saved_threshold(conn, profile_id) or 0
    return JobList(
        items=[_job_row(row, regions, threshold) for row in rows],
        total=total,
        page=page,
        page_size=page_size,
        options={
            "status": [
                ListOption(value=value, label=label, count=counts[value])
                for value, label in JOB_STATUS_OPTIONS
            ],
            "source": [
                ListOption(
                    value=row["value"], label=SOURCE_LABELS.get(row["value"], row["value"]),
                    count=row["count"],
                )
                for row in facets["source"]
            ],
            "town": [
                ListOption(value=row["value"], label=row["value"], count=row["count"])
                for row in facets["town"]
            ],
            "found": [
                ListOption(value=row["value"], label=FOUND_LABELS[row["value"]], count=row["count"])
                for row in facets["found"]
            ],
        },
    )


def _job_row(row: dict[str, Any], regions: list[str], threshold: int) -> JobRow:
    unapplied_closed = row["status"] == "closed" and row["applied_at"] is None
    problem = (
        lead_service.place_problem(
            row["location"], row["region"], row["title"], row["source"], regions
        )
        if unapplied_closed
        else None
    )
    return JobRow(
        id=row["id"],
        title=row["title"],
        company=row["company"],
        town=row["town"],
        score=row["score"],
        source=row["source"],
        source_label=source_label(row["source"], row["external_id"]),
        source_group=SOURCE_LABELS.get(row["source"], row["source"]),
        url=safe_url(row["url"]),
        found_at=row["created_at"],
        group=row["group_key"],
        status=row["status"],
        reason=_job_reason(row, problem, threshold),
        can_shortlist=unapplied_closed and problem != "outside_nz",
    )


def _job_reason(row: dict[str, Any], problem: str | None, threshold: int) -> str:
    group = row["group_key"]
    if group == "shortlisted":
        return "Waiting for your decision"
    if row["status"] == "found":
        return "Found, not shortlisted yet"
    if group == "in_play":
        return _STATUS_META[row["status"]]
    if group == "skipped":
        return "Skipped by you"
    if group == "closed_after_applying":
        return "Closed after applying"
    return _turned_down_reason(row, problem, threshold)


def _turned_down_reason(row: dict[str, Any], problem: str | None, threshold: int) -> str:
    if problem == "outside_nz":
        return "Outside New Zealand"
    if problem == "outside_places":
        return "Outside your places"
    note = row["latest_note"]
    if note in _OUTSIDE_PLACES_NOTES:
        return "Closed when it was outside your places"
    if note == "Outside New Zealand" or (note or "").startswith("Closed"):
        return note
    score = row["score"]
    if score == 0:
        return "No skills in common with your CV"
    if score is not None and score < threshold:
        return f"Scored {score}, below your shortlist score of {threshold}"
    return "Closed by the app"


def company_of(conn: psycopg.Connection, application_id: UUID) -> UUID | None:
    """The employer of the job this application is for, if the job has one."""
    return applications_repo.company_of(conn, application_id)


def format_salary(low: int | None, high: int | None) -> str:
    if low is None and high is None:
        return "Not listed"
    low = low if low is not None else high
    high = high if high is not None else low
    if low == high:
        return f"NZ${low / 1000:g}k"
    return f"NZ${low / 1000:g}–{high / 1000:g}k"


def source_label(source: str, external_id: str) -> str:
    """Name exactly where a job came from."""
    if source == "ats":
        return _BOARD_LABELS.get(external_id.split(":", 1)[0], "Company site")
    return SOURCE_LABELS.get(source, source)


def _city(location: str, region: str) -> str:
    """The broad place to show and filter by, so suburbs do not split a city."""
    if contains_term(location, "remote"):
        return "Remote"
    return region.strip() or location.split(",")[0].strip() or "New Zealand"


def _card_meta(row: dict[str, Any]) -> str:
    if row["status"] != "shortlisted":
        return _STATUS_META[row["status"]]
    if row["missing_skills"]:
        return f"Missing: {', '.join(row['missing_skills'])}"
    return f"Matched: {', '.join(row['matched_skills'])}"


def _card(row: dict[str, Any]) -> BoardCard:
    return BoardCard(
        id=row["id"],
        title=row["title"],
        company=row["company"],
        city=_city(row["location"], row["region"]),
        score=row["score"],
        meta=_card_meta(row),
        source=source_label(row["source"], row["external_id"]),
        is_example=row["source"] == "example",
    )


def pipeline(conn: psycopg.Connection, profile_id: UUID) -> Pipeline:
    columns = []
    for key, name, statuses in _COLUMNS:
        rows = applications_repo.list_by_status(conn, profile_id, list(statuses))
        columns.append(
            BoardColumn(key=key, name=name, count=len(rows), cards=[_card(row) for row in rows])
        )
    return Pipeline(
        stats=PipelineStats(**applications_repo.stats(conn, profile_id)),
        columns=columns,
        last_run_at=runs_repo.last_finished_at(conn, "lead"),
        last_sources=runs_repo.last_sources(conn, "lead"),
    )


def shortlist_items(
    conn: psycopg.Connection, profile_id: UUID, sections_chain: ResumeSectionsChain | None = None
) -> list[ShortlistItem]:
    rows = applications_repo.list_by_status(conn, profile_id, ["shortlisted"])
    if not rows:
        return []
    sections = coverage_service.key_sections(conn, profile_id, sections_chain)
    decisions = skills_repo.decisions(conn, profile_id)
    return [_shortlist_item(row, sections, decisions) for row in rows]


def shortlist_page(
    conn: psycopg.Connection,
    profile_id: UUID,
    sections_chain: ResumeSectionsChain | None,
    query: ShortlistQuery,
) -> Shortlist:
    """One page of the Shortlist. Skill coverage is worked out for the rows on the page only."""
    rows = applications_repo.list_by_status(conn, profile_id, ["shortlisted"])
    facets = [
        Facet(
            name="place",
            chosen=query.place,
            values=lambda row: [_city(row["location"], row["region"])],
            label=lambda value: value,
        ),
        Facet(
            name="source",
            chosen=query.source,
            values=lambda row: [row["source"]],
            label=lambda value: SOURCE_LABELS.get(value, value),
        ),
    ]
    kept, options = filter_and_count(rows, facets, _shortlist_matches(query))
    ordered = _shortlist_ordered(kept, query)
    page_rows = page_of(ordered, query.page, query.page_size)
    items: list[ShortlistItem] = []
    if page_rows:
        sections = coverage_service.key_sections(conn, profile_id, sections_chain)
        decisions = skills_repo.decisions(conn, profile_id)
        items = [_shortlist_item(row, sections, decisions) for row in page_rows]
    return Shortlist(
        items=items,
        total=len(ordered),
        page=query.page,
        page_size=query.page_size,
        options=options,
    )


def _shortlist_matches(query: ShortlistQuery) -> Callable[[dict[str, Any]], bool]:
    needle = (query.q or "").strip().casefold()

    def matches(row: dict[str, Any]) -> bool:
        if needle not in row["title"].casefold() and needle not in row["company"].casefold():
            return False
        if query.min_score is not None and row["score"] < query.min_score:
            return False
        return query.max_score is None or row["score"] <= query.max_score

    return matches


def _shortlist_ordered(rows: list[dict[str, Any]], query: ShortlistQuery) -> list[dict[str, Any]]:
    descending = query.dir != "asc"  # None means newest or highest first
    if query.sort == "found":
        return sorted(rows, key=lambda row: row["created_at"], reverse=descending)
    return sorted(rows, key=lambda row: (row["score"], row["created_at"]), reverse=descending)


def _shortlist_item(
    row: dict[str, Any], sections: BaseSections, decisions: dict[str, str]
) -> ShortlistItem:
    required, preferred, split = coverage_service.requirements(row)
    result = coverage_service.coverage(sections, required, preferred, split, decisions)
    return ShortlistItem(
        id=row["id"],
        score=row["score"],
        title=row["title"],
        company=row["company"],
        city=_city(row["location"], row["region"]),
        salary=format_salary(row["salary_min"], row["salary_max"]),
        source=source_label(row["source"], row["external_id"]),
        source_group=SOURCE_LABELS.get(row["source"], row["source"]),
        matched_skills=row["matched_skills"],
        missing_skills=row["missing_skills"],
        reason=row["score_reason"] or "",
        url=safe_url(row["url"]),
        is_example=row["source"] == "example",
        required_covered=coverage_service.covered(result.required),
        required_total=len(result.required),
        requirements_split=split,
    )


def detail(
    conn: psycopg.Connection, profile_id: UUID, application_id: UUID
) -> ApplicationDetail:
    row = applications_repo.detail(conn, profile_id, application_id)
    if row is None:
        raise NotFound("Application not found")

    city = _city(row["location"], row["region"])
    place = row["address"] or f"{row['company']} {city} New Zealand"
    facts = companies_repo.list_facts(conn, row["company_id"]) if row["company_id"] else []
    contacts = (
        contact_service.view(conn, row["company_id"]) if row["company_id"] else EmployerContacts()
    )
    employer = EmployerDetail(
        name=row["company"],
        website=safe_url(row["website"]),
        phone=row["phone"],
        email=row["email"],
        address=row["address"],
        about=row["about"],
        map_url=f"https://www.google.com/maps/search/?api=1&query={quote(place)}",
        facts=[
            EmployerFact(**{**fact, "source_url": safe_url(fact["source_url"])}) for fact in facts
        ],
        contacts=contacts,
    )
    return ApplicationDetail(
        id=row["id"],
        status=row["status"],
        score=row["score"],
        similarity=row["similarity"],
        title=row["title"],
        city=city,
        location=row["location"],
        salary=format_salary(row["salary_min"], row["salary_max"]),
        source=source_label(row["source"], row["external_id"]),
        url=safe_url(row["url"]),
        description=row["description"],
        matched_skills=row["matched_skills"],
        missing_skills=row["missing_skills"],
        reason=row["score_reason"] or "",
        is_example=row["source"] == "example",
        employer=employer,
        timeline=[
            TimelineEvent(type=event["type"], created_at=event["created_at"])
            for event in events_repo.for_application(conn, application_id)
        ],
    )
