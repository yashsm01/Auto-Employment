"""The Outbox: applications waiting to send, sent and waiting for a reply, and replies."""

from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field


class SendRequest(BaseModel):
    to: str = Field(max_length=254)


class OutcomeRequest(BaseModel):
    action: Literal["replied", "closed", "followed_up", "stop_follow_ups"]


class OutboxSettings(BaseModel):
    daily_send_limit: int = Field(ge=0, le=50)


class FollowUpSettings(BaseModel):
    """auto: follow-ups go out on their own. ask: each one waits as a draft for Send or Skip."""

    mode: Literal["auto", "ask"] = "auto"


class EmployerWhatsApp(BaseModel):
    """The WhatsApp the app queued or sent to the employer for this application."""

    status: str
    to: str | None = None
    invited_in: Literal["the advert", "their website"] | None = None
    error: str | None = None


class ToSendItem(BaseModel):
    application_id: UUID
    title: str
    company: str
    application_kind: Literal["advert", "speculative"] = "advert"
    suggested_to: str | None = None
    job_url: str | None = None
    pdf_url: str | None = None
    cover_note: str = ""
    employer_whatsapp: EmployerWhatsApp | None = None


class OutboxItem(BaseModel):
    id: UUID
    application_id: UUID
    title: str
    company: str
    kind: Literal["application", "follow_up", "after_call"]
    application_kind: Literal["advert", "speculative"] = "advert"
    to: str
    subject: str
    scheduled_at: datetime
    attempts: int
    error: str | None = None
    employer_whatsapp: EmployerWhatsApp | None = None


class WaitingItem(BaseModel):
    application_id: UUID
    title: str
    company: str
    # None when the only thing sent is the employer WhatsApp: no apply method was used.
    apply_method: Literal["email", "manual"] | None
    application_kind: Literal["advert", "speculative"] = "advert"
    to: str | None = None
    applied_at: datetime | None = None
    follow_ups: int
    next_follow_up: date | None = None
    follow_up_due: bool
    job_url: str | None = None
    call_status: str | None = None
    captured_email: str | None = None
    employer_whatsapp: EmployerWhatsApp | None = None


class DoneItem(BaseModel):
    application_id: UUID
    title: str
    company: str
    status: str
    updated_at: datetime


class OutboxView(BaseModel):
    sending_enabled: bool
    reading_enabled: bool
    daily_limit: int
    sent_today: int
    to_send: list[ToSendItem]
    queued: list[OutboxItem]
    failed: list[OutboxItem]
    waiting: list[WaitingItem]
    drafts: list[OutboxItem]
    replied: list[DoneItem]
