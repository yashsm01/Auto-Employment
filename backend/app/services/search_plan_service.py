"""The search plan: the settings a search would use, read without searching or writing."""

from datetime import date
from uuid import UUID

import psycopg

from app.core.config import Settings
from app.core.nz_places import read_pick
from app.repositories import profiles_repo
from app.schemas.search_plan import PlanSource, SearchPlan
from app.services import employer_service, lead_service, resume_service

EXAMPLE_CV_NAME = "Example CV"
ALL_NEW_ZEALAND = "All of New Zealand"
REMOTE_LABEL = "Remote jobs in New Zealand"
NOT_CONNECTED_DETAIL = "Connect it in Settings"
NO_WORDS_PROBLEM = "No search words: add job titles or skills to your CV, or type search words"
NO_SOURCES_PROBLEM = "No job sources are connected"
# The sources that must be ready before the example jobs stand in for a real search.
REAL_SOURCES = frozenset({"boards", "trademe", "gmail", "employer_sites"})


def _plural(count: int, noun: str) -> str:
    return f"{count} {noun}" if count == 1 else f"{count} {noun}s"


def _place_label(saved: str) -> str:
    pick = read_pick(saved)
    if pick.kind == "region":
        return f"{pick.region} (region)"
    if pick.kind == "town":
        return pick.town or saved
    if pick.kind == "remote":
        return REMOTE_LABEL
    return saved


def _sources(
    conn: psycopg.Connection,
    profile_id: UUID,
    settings: Settings,
    today: date,
    connected: dict[str, bool],
) -> list[PlanSource]:
    boards = profiles_repo.load_boards(conn, profile_id)
    employers = employer_service.employers_to_check(
        conn, profile_id, settings.max_employer_sites_per_run
    )
    sources = [
        PlanSource(
            key="boards",
            label="Company job boards",
            state="ready" if boards else "off",
            detail=_plural(len(boards), "board") if boards else "None added",
        ),
        PlanSource(
            key="trademe",
            label="Trade Me",
            state="ready" if connected["trademe"] else "not_connected",
            detail=None if connected["trademe"] else NOT_CONNECTED_DETAIL,
        ),
        _gmail_source(connected),
        PlanSource(
            key="employer_sites",
            label="Employer websites",
            state="ready" if employers else "off",
            detail=(
                _plural(len(employers), "employer website")
                if employers
                else "No employer websites saved yet"
            ),
        ),
        _maps_source(conn, profile_id, settings, today, connected["places"]),
    ]
    if profiles_repo.has_example_resume(conn, profile_id) and not any(
        source.key in REAL_SOURCES and source.state == "ready" for source in sources
    ):
        sources.append(
            PlanSource(
                key="examples",
                label="Example jobs",
                state="ready",
                detail="Shown until you connect a job source",
            )
        )
    return sources


def _gmail_source(connected: dict[str, bool]) -> PlanSource:
    if connected["gmail"] and connected["claude"]:
        return PlanSource(key="gmail", label="Gmail job alerts", state="ready")
    detail = (
        "Reading alert emails needs a Claude key"
        if connected["gmail"]
        else NOT_CONNECTED_DETAIL
    )
    return PlanSource(
        key="gmail", label="Gmail job alerts", state="not_connected", detail=detail
    )


def _maps_source(
    conn: psycopg.Connection,
    profile_id: UUID,
    settings: Settings,
    today: date,
    connected: bool,
) -> PlanSource:
    label = employer_service.MAPS_LABEL
    if not connected:
        return PlanSource(
            key="maps", label=label, state="not_connected", detail=NOT_CONNECTED_DETAIL
        )
    limit = settings.max_nearby_searches_per_day
    left = employer_service.maps_searches_left(conn, profile_id, today, limit)
    return PlanSource(
        key="maps",
        label=label,
        state="ready",
        detail=f"{left} of {limit} searches left today",
    )


def plan(
    conn: psycopg.Connection, profile_id: UUID, settings: Settings, today: date
) -> SearchPlan:
    view = resume_service.get_view(conn, profile_id, settings)
    resume, prefs = lead_service.load_context(conn, profile_id)
    words = lead_service.search_words(lead_service.build_queries(resume, prefs), prefs.regions)
    sources = _sources(
        conn, profile_id, settings, today, resume_service.connections(settings)
    )

    problems = []
    if not words:
        problems.append(NO_WORDS_PROBLEM)
    if not any(source.state == "ready" for source in sources):
        problems.append(NO_SOURCES_PROBLEM)

    return SearchPlan(
        cv_name=view.filename or EXAMPLE_CV_NAME,
        search_words=words,
        words_from="saved" if resume.search_queries else "cv",
        place_labels=[_place_label(saved) for saved in prefs.regions] or [ALL_NEW_ZEALAND],
        salary_min=prefs.salary_min,
        avoid_keywords=prefs.avoid_keywords,
        shortlist_threshold=prefs.shortlist_threshold,
        sources=sources,
        problems=problems,
    )
