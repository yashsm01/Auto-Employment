from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel


class AgentStep(BaseModel):
    id: int
    node: str
    label: str
    kind: Literal["step", "ai", "check"]
    status: Literal["running", "done", "error"]
    summary: str | None
    error: str | None
    started_at: datetime
    finished_at: datetime | None


class StepPlan(BaseModel):
    """A step an agent will run, shown before any run has started."""

    node: str
    label: str
    kind: Literal["step", "ai", "check"]


class AgentRun(BaseModel):
    id: UUID
    status: Literal["running", "ok", "error"]
    started_at: datetime
    finished_at: datetime | None
    summary: str | None
    error: str | None
    job: str | None
    resumed: bool
    steps: list[AgentStep]


class AgentCard(BaseModel):
    name: Literal["lead", "resume", "outreach", "follow_up", "prep"]
    label: str
    steps: list[StepPlan]
    latest_run: AgentRun | None


class Timetable(BaseModel):
    search_hour: int
    scheduler_on: bool


class AgentsView(BaseModel):
    timetable: Timetable
    agents: list[AgentCard]
