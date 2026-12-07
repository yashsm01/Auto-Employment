from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.contacts import EmployerContacts
from app.schemas.list_page import ListOption, SortDir

ContactState = Literal["email", "phone_only", "none_found", "not_looked_up"]
AddedBy = Literal["you", "daily search"]


class NearbySearch(BaseModel):
    business: str = Field(min_length=1, max_length=80)
    town: str = Field(min_length=1, max_length=80)


class NearbyEmployer(BaseModel):
    place_id: str
    name: str
    address: str | None
    phone: str | None
    website: str | None
    lat: float | None
    lng: float | None
    map_url: str
    saved: bool
    rating: float | None = None
    rating_count: int | None = None
    hours: list[str] = Field(default_factory=list)
    business_type: str | None = None


class NearbyResults(BaseModel):
    query: str
    results: list[NearbyEmployer]
    searches_left: int


class SaveEmployer(BaseModel):
    place_id: str = Field(min_length=1, max_length=300)
    name: str = Field(min_length=1, max_length=200)
    address: str | None = Field(default=None, max_length=300)
    phone: str | None = Field(default=None, max_length=40)
    website: str | None = Field(default=None, max_length=500)
    lat: float | None = None
    lng: float | None = None
    rating: float | None = Field(default=None, ge=0, le=5, allow_inf_nan=False)
    rating_count: int | None = Field(default=None, ge=0)
    hours: list[Annotated[str, Field(max_length=120)]] = Field(default_factory=list, max_length=7)
    found_by: str | None = Field(default=None, max_length=200)


class EmployerQuery(BaseModel):
    q: str | None = Field(default=None, max_length=100)
    place: str | None = None  # "region:<Region>", "town:<Town>" or "unknown"
    found_by: str | None = None  # a search text, or "not_recorded"
    website: Literal["yes", "no"] | None = None
    contact: ContactState | None = None
    emailed: Literal["no", "emailed", "replied", "do_not_contact"] | None = None
    sort: Literal["name", "place", "checked", "saved"] = "name"
    dir: SortDir | None = None  # None: name and place A-Z; checked and saved newest first
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=25, ge=1, le=100)


class SavedEmployer(BaseModel):
    id: UUID
    name: str
    address: str | None
    place: str
    phone: str | None
    website: str | None
    map_url: str
    last_checked: datetime | None
    found_by: str | None
    added_by: AddedBy | None
    saved_at: datetime | None
    contact_state: ContactState
    contacts: EmployerContacts | None = None
    outreach_status: Literal["emailed", "replied", "blocked"] | None = None
    outreach_at: datetime | None = None


class SavedEmployers(BaseModel):
    items: list[SavedEmployer]
    total: int
    page: int
    page_size: int
    options: dict[str, list[ListOption]]
    searches_left: int
