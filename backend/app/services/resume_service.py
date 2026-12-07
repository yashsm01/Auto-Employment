"""Resume upload and the editable profile."""

import logging
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path, PurePosixPath
from typing import Any
from uuid import UUID

import psycopg

from app.chains.resume_profile_chain import OfflineResumeChain, ResumeChain
from app.core.config import Settings
from app.core.documents import extract_contact_details, extract_resume_text, file_suffix
from app.core.errors import BadRequest, NotFound, ProviderError
from app.core.nz_places import fold_place, read_pick
from app.core.nz_region_data import REGIONS, RegionData
from app.repositories import applications_repo, events_repo, profiles_repo
from app.schemas.job import JobDraft
from app.schemas.resume import (
    PlaceAlias,
    PlaceRegion,
    ProfileUpdate,
    ProfileView,
    ResumeChoice,
    ResumeProfile,
    SearchSettingsUpdate,
)
from app.services import lead_service

logger = logging.getLogger(__name__)

REOPEN_WINDOW_DAYS = 14


@dataclass(frozen=True)
class ProfileChanges:
    closed_outside_areas: int = 0
    reopened: int = 0

_OFFLINE_WARNING = (
    "AI reading is not connected, so basic matching was used. Please check your titles and skills."
)
_FAILED_WARNING = (
    "AI reading failed ({reason}), so basic matching was used. "
    "Please check your titles and skills."
)


def read_profile(text: str, chain: ResumeChain | None) -> tuple[ResumeProfile, str | None]:
    """Read with AI when available. Any AI failure falls back to free matching."""
    if chain is None:
        return OfflineResumeChain().run(text), _OFFLINE_WARNING
    try:
        profile = chain.run(text)
    except ProviderError as error:
        logger.warning("Resume AI failed: %s", error)
        return OfflineResumeChain().run(text), _FAILED_WARNING.format(reason=error)
    if not profile.titles and not profile.skills:
        reason = "no titles or skills were found"
        return OfflineResumeChain().run(text), _FAILED_WARNING.format(reason=reason)
    return profile, None


def connections(settings: Settings) -> dict[str, bool]:
    """Which services have keys. Never includes the keys themselves."""
    return {
        "claude": bool(settings.anthropic_api_key.get_secret_value()),
        "gemini": bool(settings.google_api_key.get_secret_value()),
        "trademe": bool(
            settings.trademe_consumer_key and settings.trademe_consumer_secret.get_secret_value()
        ),
        "gmail": bool(
            settings.email_enabled
            and settings.email_address
            and settings.email_app_password.get_secret_value()
        ),
        "places": bool(settings.google_maps_api_key.get_secret_value()),
        "tavily": bool(settings.tavily_api_key.get_secret_value()),
    }


def get_view(
    conn: psycopg.Connection,
    profile_id: UUID,
    settings: Settings,
    warning: str | None = None,
) -> ProfileView:
    row = profiles_repo.load_view_row(conn, profile_id)
    if row is None:
        raise NotFound("No resume profile found.")
    content = row["content"]
    contact = content.get("contact") or (
        extract_contact_details(content["text"]).model_dump() if content.get("text") else {}
    )
    return ProfileView(
        is_example=content.get("example") is True,
        filename=content.get("filename"),
        titles=row["titles"],
        skills=row["skills"],
        tools=row["tools"],
        industries=row["industries"],
        seniority=row["seniority"],
        search_queries=row["search_queries"],
        regions=row["regions"],
        work_rights=row["work_rights"],
        salary_min=row["salary_min"],
        avoid_keywords=row["avoid_keywords"],
        shortlist_threshold=row["shortlist_threshold"],
        boards=row["boards"],
        connections=connections(settings),
        contact=contact,
        warning=warning,
    )


def _area_key(regions: list[str]) -> list[str]:
    return sorted(region.casefold() for region in regions)


_OUTSIDE_NOTES = {"outside_nz": "Outside New Zealand", "outside_places": "Outside your places"}


def _find_outside(
    conn: psycopg.Connection, profile_id: UUID, regions: list[str]
) -> list[tuple[dict[str, Any], str]]:
    """Open applications that fail the place check, with the reason. [] means all of NZ."""
    outside = []
    for row in applications_repo.open_with_places(conn, profile_id):
        problem = lead_service.place_problem(
            row["location"], row["region"], row["title"], row["source"], regions
        )
        if problem is not None:
            outside.append((row, problem))
    return outside


def _close_outside(conn: psycopg.Connection, outside: list[tuple[dict[str, Any], str]]) -> None:
    if not outside:
        return
    applications_repo.close_many(conn, [row["id"] for row, _ in outside])
    for row, problem in outside:
        events_repo.add(
            conn, "note", application_id=row["id"], payload={"text": _OUTSIDE_NOTES[problem]}
        )


def _close_outside_areas(
    conn: psycopg.Connection, profile_id: UUID, before: list[str], regions: list[str]
) -> int:
    if not regions or _area_key(before) == _area_key(regions):
        return 0
    outside = _find_outside(conn, profile_id, regions)
    _close_outside(conn, outside)
    return len(outside)


def close_outside_places(
    conn: psycopg.Connection, profile_id: UUID, apply: bool
) -> list[dict[str, Any]]:
    """Open jobs outside New Zealand or the saved places. With apply, close them with notes."""
    outside = _find_outside(conn, profile_id, profiles_repo.saved_regions(conn, profile_id))
    if apply:
        with conn.transaction():
            _close_outside(conn, outside)
    return [
        {
            "id": row["id"],
            "title": row["title"],
            "company": row["company"],
            "location": row["location"],
            "source": row["source"],
            "note": _OUTSIDE_NOTES[problem],
        }
        for row, problem in outside
    ]


def _reopen_by_score(
    conn: psycopg.Connection,
    profile_id: UUID,
    old_threshold: int | None,
    new_threshold: int,
    now: datetime,
) -> int:
    """Reopen jobs the search closed only for scoring below a threshold that is now lowered."""
    if old_threshold is None or new_threshold >= old_threshold:
        return 0
    context = profiles_repo.load_search_context(conn, profile_id)
    if context is None:
        return 0
    _, prefs = context

    reopen = []
    # Only recent finds: an old job that was never acted on must not be emailed about now.
    found_since = now - timedelta(days=REOPEN_WINDOW_DAYS)
    for row in applications_repo.closed_by_score(conn, profile_id, new_threshold, found_since):
        job = JobDraft(
            source=row["source"],
            external_id=row["external_id"],
            title=row["title"],
            company=row["company"],
            location=row["location"] or "",
            region=row["region"] or "",
            salary_min=row["salary_min"],
            salary_max=row["salary_max"],
            closes_at=row["closes_at"],
        )
        if lead_service.is_wanted(job, prefs, now):
            reopen.append(row["id"])
    if not reopen:
        return 0
    applications_repo.reopen(conn, reopen)
    for application_id in reopen:
        events_repo.add(
            conn,
            "note",
            application_id=application_id,
            payload={"text": "Reopened: passes your new shortlist score"},
        )
    return len(reopen)


def _save_and_react(
    conn: psycopg.Connection,
    profile_id: UUID,
    save: Callable[[], None],
    regions: list[str],
    threshold: int,
    now: datetime | None,
) -> ProfileChanges:
    """Save, then close jobs outside the areas and reopen jobs the new score admits."""
    with conn.transaction():
        before_regions = profiles_repo.saved_regions(conn, profile_id)
        before_threshold = profiles_repo.saved_threshold(conn, profile_id)
        save()
        closed = _close_outside_areas(conn, profile_id, before_regions, regions)
        reopened = _reopen_by_score(
            conn, profile_id, before_threshold, threshold, now or datetime.now(UTC)
        )
    return ProfileChanges(closed_outside_areas=closed, reopened=reopened)


def update(
    conn: psycopg.Connection, profile_id: UUID, body: ProfileUpdate, now: datetime | None = None
) -> ProfileChanges:
    return _save_and_react(
        conn,
        profile_id,
        lambda: profiles_repo.update_profile(conn, profile_id, body),
        body.regions,
        body.shortlist_threshold,
        now,
    )


def update_search(
    conn: psycopg.Connection,
    profile_id: UUID,
    body: SearchSettingsUpdate,
    now: datetime | None = None,
) -> ProfileChanges:
    return _save_and_react(
        conn,
        profile_id,
        lambda: profiles_repo.update_search_settings(conn, profile_id, body),
        body.regions,
        body.shortlist_threshold,
        now,
    )


def _hint(region: RegionData) -> str:
    """The first three towns, or the region's other names when it has no towns."""
    names = [town.name for town in region.towns] or list(region.also)
    if not names:
        return ""
    return f"{', '.join(names[:3])}…"


def _aliases(region: RegionData) -> list[PlaceAlias]:
    """The region's and its towns' other names, each read the way the matcher reads it."""
    names = [*region.also, *(name for town in region.towns for name in town.also)]
    aliases: dict[str, PlaceAlias] = {}
    for name in names:
        pick = read_pick(name)
        if pick.region != region.name or fold_place(name) in aliases:
            continue
        town = pick.town if pick.kind == "town" else None
        aliases[fold_place(name)] = PlaceAlias(name=name, town=town)
    return list(aliases.values())


def place_regions() -> list[PlaceRegion]:
    return [
        PlaceRegion(
            name=region.name,
            island=region.island,
            towns=[town.name for town in region.towns],
            hint=_hint(region),
            aliases=_aliases(region),
        )
        for region in REGIONS
    ]


def list_resumes(conn: psycopg.Connection, profile_id: UUID) -> list[ResumeChoice]:
    return [
        ResumeChoice(**row) for row in profiles_repo.list_base_resumes(conn, profile_id)
    ]


def choose_resume(conn: psycopg.Connection, profile_id: UUID, resume_id: UUID) -> None:
    if not profiles_repo.set_current_resume(conn, profile_id, resume_id):
        raise NotFound("CV not found")


def _display_name(filename: str) -> str:
    return PurePosixPath(filename.replace("\\", "/")).name[:120]


def upload_resume(
    conn: psycopg.Connection,
    profile_id: UUID,
    filename: str,
    data: bytes,
    chain: ResumeChain | None,
    settings: Settings,
) -> str | None:
    """Read and store a new base resume. The first real resume clears all example data."""
    if len(data) > settings.max_upload_mb * 1024 * 1024:
        raise BadRequest(f"This file is too large. The limit is {settings.max_upload_mb} MB.")

    text = extract_resume_text(filename, data)
    resume, warning = read_profile(text, chain)

    directory = Path(settings.upload_dir)
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{secrets.token_hex(16)}{file_suffix(filename)}"
    path.write_bytes(data)
    try:
        with conn.transaction():
            if profiles_repo.has_example_resume(conn, profile_id):
                profiles_repo.clear_example_data(conn, profile_id)
            content = {
                "filename": _display_name(filename),
                "text": text,
                "contact": extract_contact_details(text).model_dump(),
            }
            profiles_repo.add_base_resume(conn, profile_id, content, str(path), resume)
    except Exception:
        path.unlink(missing_ok=True)
        raise
    return warning
