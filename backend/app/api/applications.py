from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, Query

from app.core.deps import ConnDep, ProfileIdDep, SettingsDep
from app.schemas.application import ApplicationDetail, DecisionRequest, DecisionResponse
from app.schemas.jobs_list import JobFilters, JobList, ShortlistAnyway, StatusFilter
from app.schemas.list_page import SortDir
from app.services import application_service, prep_service
from app.workers.contacts_job import refresh_contacts
from app.workers.prep_job import process_prep_queue
from app.workers.tailor_job import process_tailoring_queue

router = APIRouter(prefix="/applications", tags=["applications"])


@router.get("")
def list_jobs(
    conn: ConnDep,
    profile_id: ProfileIdDep,
    status: StatusFilter = "all",
    min_score: Annotated[int | None, Query(ge=0, le=100)] = None,
    max_score: Annotated[int | None, Query(ge=0, le=100)] = None,
    source: str | None = None,
    town: str | None = None,
    found_within_days: Literal["7", "30"] | None = None,
    q: Annotated[str | None, Query(max_length=100)] = None,
    sort: Literal["newest", "score"] = "newest",
    dir: SortDir | None = None,
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
) -> JobList:
    filters = JobFilters(
        status=status,
        min_score=min_score,
        max_score=max_score,
        source=source,
        town=town,
        found_within_days=int(found_within_days) if found_within_days else None,
        q=q,
        sort=sort,
        dir=dir,
    )
    return application_service.job_list(conn, profile_id, filters, page, page_size)


@router.get("/{application_id}")
def get_application(
    application_id: UUID, conn: ConnDep, profile_id: ProfileIdDep
) -> ApplicationDetail:
    return application_service.detail(conn, profile_id, application_id)


@router.post("/{application_id}/shortlist")
def shortlist_anyway(
    application_id: UUID, conn: ConnDep, profile_id: ProfileIdDep
) -> ShortlistAnyway:
    result = application_service.shortlist_anyway(conn, profile_id, application_id)
    conn.commit()
    return result


@router.post("/{application_id}/decision")
def decide(
    application_id: UUID,
    body: DecisionRequest,
    conn: ConnDep,
    profile_id: ProfileIdDep,
    settings: SettingsDep,
    background: BackgroundTasks,
) -> DecisionResponse:
    result = application_service.decide(conn, profile_id, application_id, body.action, body.reason)
    conn.commit()
    if body.action == "approve":
        background.add_task(process_tailoring_queue, settings)  # tailor the resume next
        company_id = application_service.company_of(conn, application_id)
        if company_id is not None:
            background.add_task(refresh_contacts, settings, company_id)  # find their contacts
        now = datetime.now(UTC)
        if prep_service.on_approved(conn, profile_id, application_id, settings, now):
            conn.commit()
            background.add_task(process_prep_queue, settings)  # and prepare for it
    return result
