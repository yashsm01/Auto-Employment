from uuid import UUID

import psycopg
from fastapi import APIRouter, UploadFile

from app.chains.manager import get_resume_chain
from app.core.config import Settings
from app.core.deps import ConnDep, ProfileIdDep, SettingsDep
from app.schemas.resume import (
    PlaceRegion,
    ProfileUpdate,
    ProfileView,
    ResumeChoice,
    SearchSettingsUpdate,
)
from app.services import resume_service

router = APIRouter(prefix="/profile", tags=["profile"])


@router.get("")
def get_profile(conn: ConnDep, profile_id: ProfileIdDep, settings: SettingsDep) -> ProfileView:
    return resume_service.get_view(conn, profile_id, settings)


def _saved_view(
    conn: psycopg.Connection,
    profile_id: UUID,
    settings: Settings,
    changes: resume_service.ProfileChanges,
) -> ProfileView:
    conn.commit()
    view = resume_service.get_view(conn, profile_id, settings)
    view.closed_outside_areas = changes.closed_outside_areas
    view.reopened = changes.reopened
    return view


@router.put("")
def save_profile(
    body: ProfileUpdate, conn: ConnDep, profile_id: ProfileIdDep, settings: SettingsDep
) -> ProfileView:
    changes = resume_service.update(conn, profile_id, body)
    return _saved_view(conn, profile_id, settings, changes)


@router.put("/search")
def save_search(
    body: SearchSettingsUpdate, conn: ConnDep, profile_id: ProfileIdDep, settings: SettingsDep
) -> ProfileView:
    changes = resume_service.update_search(conn, profile_id, body)
    return _saved_view(conn, profile_id, settings, changes)


@router.get("/places")
def list_places() -> list[PlaceRegion]:
    return resume_service.place_regions()


@router.get("/resumes")
def list_resumes(conn: ConnDep, profile_id: ProfileIdDep) -> list[ResumeChoice]:
    return resume_service.list_resumes(conn, profile_id)


@router.put("/resumes/{resume_id}/current")
def choose_resume(
    resume_id: UUID, conn: ConnDep, profile_id: ProfileIdDep, settings: SettingsDep
) -> ProfileView:
    resume_service.choose_resume(conn, profile_id, resume_id)
    conn.commit()
    return resume_service.get_view(conn, profile_id, settings)


@router.post("/resume")
def upload_resume(
    file: UploadFile, conn: ConnDep, profile_id: ProfileIdDep, settings: SettingsDep
) -> ProfileView:
    # Read one byte past the limit, so an oversized file is detected without loading all of it.
    data = file.file.read(settings.max_upload_mb * 1024 * 1024 + 1)
    warning = resume_service.upload_resume(
        conn, profile_id, file.filename or "", data, get_resume_chain(settings), settings
    )
    conn.commit()
    return resume_service.get_view(conn, profile_id, settings, warning=warning)
