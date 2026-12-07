from datetime import UTC, date, datetime
from typing import Annotated
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, BackgroundTasks, Depends, Query

from app.core.deps import (
    ConnDep,
    ProfileIdDep,
    SettingsDep,
    get_contact_tools,
    get_places,
)
from app.schemas.contacts import EmployerContacts
from app.schemas.employer import (
    EmployerQuery,
    NearbyResults,
    NearbySearch,
    SavedEmployer,
    SavedEmployers,
    SaveEmployer,
)
from app.services import contact_service, employer_service
from app.services.contact_service import ContactTools
from app.services.employer_service import PlaceSearch
from app.workers.contacts_job import refresh_contacts

router = APIRouter(prefix="/employers", tags=["employers"])
PlacesDep = Annotated[PlaceSearch, Depends(get_places)]
ContactToolsDep = Annotated[ContactTools, Depends(get_contact_tools)]


def _today() -> date:
    return datetime.now(ZoneInfo("Pacific/Auckland")).date()


@router.post("/search")
def search_employers(
    body: NearbySearch,
    conn: ConnDep,
    profile_id: ProfileIdDep,
    settings: SettingsDep,
    places: PlacesDep,
) -> NearbyResults:
    results = employer_service.search_nearby(
        conn,
        profile_id,
        places,
        body.business,
        body.town,
        _today(),
        settings.max_nearby_searches_per_day,
    )
    conn.commit()
    return results


@router.get("")
def list_employers(
    query: Annotated[EmployerQuery, Query()],
    conn: ConnDep,
    profile_id: ProfileIdDep,
    settings: SettingsDep,
) -> SavedEmployers:
    searches_left = employer_service.maps_searches_left(
        conn, profile_id, _today(), settings.max_nearby_searches_per_day
    )
    result = employer_service.list_saved(conn, profile_id, query, searches_left)
    conn.commit()
    return result


@router.post("")
def save_employer(
    body: SaveEmployer,
    conn: ConnDep,
    profile_id: ProfileIdDep,
    settings: SettingsDep,
    background: BackgroundTasks,
) -> SavedEmployer:
    result = employer_service.save(conn, profile_id, body)
    conn.commit()
    background.add_task(refresh_contacts, settings, result.id)
    return result


@router.get("/{company_id}/contacts")
def get_contacts(company_id: UUID, conn: ConnDep, profile_id: ProfileIdDep) -> EmployerContacts:
    employer_service.require_access(conn, profile_id, company_id)
    return contact_service.view(conn, company_id)


@router.post("/{company_id}/contacts")
def look_up_contacts(
    company_id: UUID, conn: ConnDep, profile_id: ProfileIdDep, tools: ContactToolsDep
) -> EmployerContacts:
    """Read the employer's pages now, even if they were checked recently."""
    employer_service.require_access(conn, profile_id, company_id)
    result = contact_service.lookup(conn, company_id, tools, datetime.now(UTC), force=True)
    conn.commit()
    return result


@router.delete("/{company_id}")
def remove_employer(
    company_id: UUID, conn: ConnDep, profile_id: ProfileIdDep
) -> dict[str, bool]:
    employer_service.remove(conn, profile_id, company_id)
    conn.commit()
    return {"removed": True}
