from datetime import datetime

from fastapi import APIRouter

from app.core.deps import ConnDep, ProfileIdDep, SettingsDep
from app.core.workdays import NZ_TIME
from app.schemas.application import RunResponse
from app.schemas.search_plan import SearchPlan
from app.services import search_plan_service
from app.workers.lead_job import run_lead_search

router = APIRouter(prefix="/runs", tags=["runs"])


@router.get("/lead/plan")
def lead_plan(conn: ConnDep, profile_id: ProfileIdDep, settings: SettingsDep) -> SearchPlan:
    today = datetime.now(NZ_TIME).date()
    return search_plan_service.plan(conn, profile_id, settings, today)


@router.post("/lead")
def start_lead_search(
    conn: ConnDep, profile_id: ProfileIdDep, settings: SettingsDep
) -> RunResponse:
    result = run_lead_search(conn, settings, profile_id)
    return RunResponse(id=result.id, status=result.status, output=result.output, error=result.error)
