from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.contacts import EmployerContacts
from app.schemas.list_page import ListOption, SortDir


class BoardCard(BaseModel):
    id: UUID
    title: str
    company: str
    city: str
    score: int | None
    meta: str
    source: str
    is_example: bool


class BoardColumn(BaseModel):
    key: str
    name: str
    count: int
    cards: list[BoardCard]


class PipelineStats(BaseModel):
    found_today: int
    shortlisted: int
    ready_to_send: int
    replies_this_week: int


class SourceReport(BaseModel):
    source: str
    jobs: int
    status: str
    detail: str | None = None


class Pipeline(BaseModel):
    stats: PipelineStats
    columns: list[BoardColumn]
    last_run_at: datetime | None
    last_sources: list[SourceReport]


class ShortlistItem(BaseModel):
    id: UUID
    score: int
    title: str
    company: str
    city: str
    salary: str
    source: str
    source_group: str
    matched_skills: list[str]
    missing_skills: list[str]
    reason: str
    url: str | None
    is_example: bool
    required_covered: int
    required_total: int
    requirements_split: bool


class ShortlistQuery(BaseModel):
    q: str | None = Field(default=None, max_length=100)
    place: str | None = None
    source: str | None = None
    min_score: int | None = Field(default=None, ge=0, le=100)
    max_score: int | None = Field(default=None, ge=0, le=100)
    sort: Literal["score", "found"] = "score"
    dir: SortDir | None = None  # None: desc
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=25, ge=1, le=100)


class Shortlist(BaseModel):
    items: list[ShortlistItem]
    total: int
    page: int
    page_size: int
    options: dict[str, list[ListOption]]


class EmployerFact(BaseModel):
    field: str
    value: str
    source: str
    confidence: str
    source_url: str | None


class EmployerDetail(BaseModel):
    name: str
    website: str | None
    phone: str | None
    email: str | None
    address: str | None
    about: str | None
    map_url: str
    facts: list[EmployerFact]
    contacts: EmployerContacts = Field(default_factory=EmployerContacts)


class TimelineEvent(BaseModel):
    type: str
    created_at: datetime


class ApplicationDetail(BaseModel):
    id: UUID
    status: str
    score: int | None
    similarity: float | None
    title: str
    city: str
    location: str
    salary: str
    source: str
    url: str | None
    description: str
    matched_skills: list[str]
    missing_skills: list[str]
    reason: str
    is_example: bool
    employer: EmployerDetail
    timeline: list[TimelineEvent]


class DecisionRequest(BaseModel):
    action: Literal["approve", "skip"]
    reason: str | None = Field(default=None, max_length=500)


class DecisionResponse(BaseModel):
    id: UUID
    status: str


class RunResponse(BaseModel):
    id: UUID
    status: str
    output: dict[str, Any]
    error: str | None
