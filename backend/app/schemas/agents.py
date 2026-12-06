from datetime import datetime
from typing import Literal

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
