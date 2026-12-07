from typing import Literal

from pydantic import BaseModel


class PlanSource(BaseModel):
    """One place a search looks, and whether it is ready to be searched."""

    key: Literal["boards", "trademe", "gmail", "employer_sites", "maps", "examples"]
    label: str
    state: Literal["ready", "not_connected", "off"]
    detail: str | None = None


class SearchPlan(BaseModel):
    """What a search would use, shown before it runs. Nothing is searched to build it."""

    cv_name: str
    search_words: list[str]
    words_from: Literal["saved", "cv"]
    place_labels: list[str]
    salary_min: int | None
    avoid_keywords: list[str]
    shortlist_threshold: int
    sources: list[PlanSource]
    problems: list[str]
