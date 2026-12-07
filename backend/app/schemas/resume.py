from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field

from app.schemas.tailoring import ContactDetails

WorkRights = Literal["citizen", "resident", "open_visa", "needs_sponsorship"]


class SkillEntry(BaseModel):
    name: str
    years: float | None = None
    level: str | None = None


class ResumeProfile(BaseModel):
    """What was read from the base resume. It drives searching and scoring."""

    titles: list[str] = Field(default_factory=list)
    skills: list[SkillEntry] = Field(default_factory=list)
    tools: list[str] = Field(default_factory=list)
    industries: list[str] = Field(default_factory=list)
    seniority: str | None = None
    search_queries: list[str] = Field(default_factory=list)

    def all_skill_names(self) -> list[str]:
        """Skills then tools, each name once, ignoring case."""
        names: dict[str, str] = {}
        for name in [skill.name for skill in self.skills] + self.tools:
            names.setdefault(name.casefold(), name)
        return list(names.values())


class SearchPreferences(BaseModel):
    regions: list[str] = Field(default_factory=list)
    work_rights: WorkRights | None = None
    salary_min: int | None = None
    avoid_keywords: list[str] = Field(default_factory=list)
    shortlist_threshold: int = Field(default=70, ge=0, le=100)


class BoardEntry(BaseModel):
    """A company's public careers board."""

    platform: Literal["greenhouse", "lever", "ashby"]
    token: str = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$")
    company: str = Field(min_length=1, max_length=120)


class SearchSettingsUpdate(BaseModel):
    """The settings a search uses. Saving them leaves the CV as it is."""

    search_queries: list[str] = Field(max_length=20)
    regions: list[str]
    work_rights: WorkRights | None
    salary_min: int | None = Field(ge=0)
    avoid_keywords: list[str]
    shortlist_threshold: int = Field(ge=0, le=100)


class PlaceAlias(BaseModel):
    """Another name the map knows a place by, and the picker town it means (None: the region)."""

    name: str
    town: str | None


class PlaceRegion(BaseModel):
    """One region in the place picker. Towns are the names the user can tick."""

    name: str
    island: Literal["North", "South"]
    towns: list[str]
    hint: str
    aliases: list[PlaceAlias]


class ProfileUpdate(BaseModel):
    titles: list[str]
    skills: list[SkillEntry]
    tools: list[str]
    search_queries: list[str] = Field(max_length=20)
    regions: list[str]
    work_rights: WorkRights | None
    salary_min: int | None = Field(ge=0)
    avoid_keywords: list[str]
    shortlist_threshold: int = Field(ge=0, le=100)
    boards: list[BoardEntry] = Field(max_length=50)
    contact: ContactDetails | None = None


class ResumeChoice(BaseModel):
    """One base CV in the list the user chooses from."""

    id: UUID
    filename: str | None
    uploaded_at: datetime
    titles: list[str]
    current: bool


class ProfileView(ProfileUpdate):
    is_example: bool
    filename: str | None
    industries: list[str]
    seniority: str | None
    connections: dict[str, bool]
    contact: ContactDetails = ContactDetails()
    warning: str | None = None
    closed_outside_areas: int = 0
    reopened: int = 0
