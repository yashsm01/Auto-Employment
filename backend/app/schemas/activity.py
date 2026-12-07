from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.list_page import ListOption

ActivityKind = Literal["all", "emails", "follow_ups", "whatsapp", "replies", "searches"]


class SearchSource(BaseModel):
    source: str
    jobs: int
    status: str
    detail: str | None = None


class ActivityItem(BaseModel):
    kind: Literal["email", "follow_up", "whatsapp", "whatsapp_employer", "reply", "step", "search"]
    at: datetime
    status: str
    application_id: UUID | None = None
    application_kind: Literal["advert", "speculative"] | None = None
    job_title: str | None = None
    company: str | None = None
    to: str | None = None
    subject: str | None = None
    job_source: str | None = None
    address_source: str | None = None
    invited_in: Literal["the advert", "their website"] | None = None
    approved_by: Literal["auto", "you"] | None = None
    follow_up_number: int | None = None
    text: str | None = None
    error: str | None = None
    sources: list[SearchSource] = Field(default_factory=list)
    shortlisted: int | None = None
    fetched: int | None = None
    dropped: dict[str, int] = Field(default_factory=dict)


class ActivitySummary(BaseModel):
    emails_sent: int
    follow_ups_sent: int
    replies: int
    bounces: int
    whatsapp_sent: int
    whatsapp_failed: int
    whatsapp_to_employers: int = 0


class UpcomingEmail(BaseModel):
    application_id: UUID
    job_title: str
    company: str
    to: str
    kind: str
    status: str
    scheduled_at: datetime


class UpcomingFollowUp(BaseModel):
    application_id: UUID
    job_title: str
    company: str
    due: date


class WaitingJob(BaseModel):
    application_id: UUID
    job_title: str
    company: str


class ComingUp(BaseModel):
    queued: list[UpcomingEmail]
    follow_ups_due: list[UpcomingFollowUp]
    waiting_for_email: list[WaitingJob]


class ActivityView(BaseModel):
    items: list[ActivityItem]
    total: int
    page: int
    page_size: int
    options: dict[str, list[ListOption]]
    summary: ActivitySummary
    coming_up: ComingUp
