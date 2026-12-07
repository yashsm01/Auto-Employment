"""The Jobs page: every job a search found, grouped, filtered, paged and explained."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from app.schemas.list_page import ListOption, SortDir

StatusFilter = Literal[
    "all", "in_play", "shortlisted", "turned_down", "skipped", "closed_after_applying"
]
StatusGroup = Literal["in_play", "shortlisted", "turned_down", "skipped", "closed_after_applying"]


class JobFilters(BaseModel):
    status: StatusFilter = "all"
    min_score: int | None = None
    max_score: int | None = None
    source: str | None = None
    town: str | None = None
    found_within_days: Literal[7, 30] | None = None
    q: str | None = None
    sort: Literal["newest", "score"] = "newest"
    dir: SortDir | None = None


class JobRow(BaseModel):
    id: UUID
    title: str
    company: str
    town: str
    score: int | None
    source: str
    source_group: str
    source_label: str
    url: str | None
    found_at: datetime
    group: StatusGroup
    status: str
    reason: str
    can_shortlist: bool


class JobList(BaseModel):
    items: list[JobRow]
    total: int
    page: int
    page_size: int
    options: dict[str, list[ListOption]]


class ShortlistAnyway(BaseModel):
    id: UUID
    status: Literal["shortlisted"]
