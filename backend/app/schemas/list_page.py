from typing import Literal

from pydantic import BaseModel

SortDir = Literal["asc", "desc"]


class ListOption(BaseModel):
    value: str
    label: str
    count: int
