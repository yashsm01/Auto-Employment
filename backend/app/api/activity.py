from datetime import UTC, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Query

from app.core.deps import ConnDep, ProfileIdDep
from app.schemas.activity import ActivityKind, ActivityView
from app.schemas.list_page import SortDir
from app.services import activity_service

router = APIRouter(tags=["activity"])


@router.get("/activity")
def get_activity(
    conn: ConnDep,
    profile_id: ProfileIdDep,
    range_: Annotated[Literal["today", "week", "all"], Query(alias="range")] = "today",
    kind: ActivityKind = "all",
    q: Annotated[str | None, Query(max_length=100)] = None,
    status: Annotated[str | None, Query(pattern=r"^[a-z_]{1,30}$")] = None,
    dir_: Annotated[SortDir, Query(alias="dir")] = "desc",
    page: Annotated[int, Query(ge=1)] = 1,
    page_size: Annotated[int, Query(ge=1, le=100)] = 25,
) -> ActivityView:
    return activity_service.view(
        conn, profile_id, range_, kind, datetime.now(UTC),
        q=q, status=status, dir=dir_, page=page, page_size=page_size,
    )
