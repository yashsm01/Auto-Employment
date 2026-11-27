from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Query

from app.core.deps import ConnDep, ProfileIdDep
from app.schemas.activity import ActivityView
from app.services import activity_service

router = APIRouter(tags=["activity"])


@router.get("/activity")
def get_activity(
    conn: ConnDep,
    profile_id: ProfileIdDep,
    range_: Annotated[Literal["today", "week", "all"], Query(alias="range")] = "today",
    kind: Literal["all", "emails", "follow_ups", "whatsapp", "replies", "searches"] = "all",
) -> ActivityView:
    return activity_service.view(conn, profile_id, range_, kind, datetime.now(UTC))
