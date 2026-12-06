from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.services.advert_contact import AdvertContact


class WhatsAppNumber(BaseModel):
    number: str
    label: str


class ContactRow(BaseModel):
    application_id: UUID
    title: str
    company: str
    kind: Literal["advert", "speculative"]
    status: str
    hiring_emails: list[str] = Field(default_factory=list)
    emails: list[str] = Field(default_factory=list)
    advert_contact: AdvertContact | None = None
    phone: str | None = None
    phone_source: str | None = None
    address_used: str | None = None
    missing_reason: str | None = None
    checked_at: datetime | None = None
    # The NZ mobiles in this row, in +64 form, that can be messaged on WhatsApp.
    whatsapp_numbers: list[WhatsAppNumber] = Field(default_factory=list)
    # Whether the application email was actually sent (not merely queued or waiting).
    emailed: bool = False


class WhatsAppOpenedRequest(BaseModel):
    number: str


class OutboxContacts(BaseModel):
    rows: list[ContactRow]
