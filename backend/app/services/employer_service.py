"""Finds employers on Google Maps and keeps the list whose websites each search checks."""

from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any, Protocol
from urllib.parse import quote
from uuid import UUID

import psycopg

from app.core.errors import Conflict, NotFound, ProviderError
from app.core.nz_places import locate, search_place
from app.core.urls import safe_url
from app.providers.company.places import PlaceMatch
from app.providers.company.website_reader import is_allowed_url
from app.providers.jobs.employer_sites import SiteEmployer
from app.repositories import companies_repo, employers_repo, outreach_repo
from app.schemas.contacts import EmployerContacts
from app.schemas.employer import (
    AddedBy,
    ContactState,
    EmployerQuery,
    NearbyEmployer,
    NearbyResults,
    SavedEmployer,
    SavedEmployers,
    SaveEmployer,
)
from app.schemas.resume import ResumeProfile, SearchPreferences
from app.services import contact_service
from app.services.list_paging import Facet, filter_and_count, page_of

MAPS_LABEL = "Google Maps"
MAX_DISCOVERY_TERMS = 3
NOT_RECORDED = "not_recorded"
CONTACT_LABELS = {
    "email": "Email found",
    "phone_only": "Phone only",
    "none_found": "None found",
    "not_looked_up": "Not looked up",
}
EMAILED_LABELS = {
    "no": "Not emailed",
    "emailed": "Emailed",
    "replied": "Replied",
    "do_not_contact": "Do not contact",
}
WEBSITE_LABELS = {"yes": "Has a website", "no": "No website"}


class PlaceSearch(Protocol):
    def search(self, query: str, limit: int = 20) -> list[PlaceMatch]: ...


def _map_url(name: str, address: str | None) -> str:
    place = address or f"{name} New Zealand"
    return f"https://www.google.com/maps/search/?api=1&query={quote(place)}"


def _used_today(data: dict[str, Any], today: date) -> int:
    usage = data.get("places_usage") or {}
    return usage.get("count", 0) if usage.get("date") == today.isoformat() else 0


def maps_searches_left(
    conn: psycopg.Connection, profile_id: UUID, today: date, daily_limit: int
) -> int:
    data = employers_repo.load_data(conn, profile_id)
    return max(daily_limit - _used_today(data, today), 0)


def _use_search(
    conn: psycopg.Connection, profile_id: UUID, today: date, daily_limit: int
) -> int | None:
    """Count one Maps search. Returns searches left, or None if the daily limit is reached."""
    data = employers_repo.load_data(conn, profile_id, lock=True)
    used = _used_today(data, today)
    if used >= daily_limit:
        return None
    employers_repo.update_data(
        conn, profile_id, {"places_usage": {"date": today.isoformat(), "count": used + 1}}
    )
    return daily_limit - used - 1


def _saved_entries(data: dict[str, Any]) -> list[dict[str, Any]]:
    return list(data.get("saved_employers") or [])


def search_nearby(
    conn: psycopg.Connection,
    profile_id: UUID,
    places: PlaceSearch,
    business: str,
    town: str,
    today: date,
    daily_limit: int,
) -> NearbyResults:
    # A failed Maps call rolls back this transaction, so it does not use up the limit.
    query = f"{business.strip()} in {town.strip()}"
    with conn.transaction():
        left = _use_search(conn, profile_id, today, daily_limit)
        if left is None:
            raise Conflict("The daily Google Maps search limit is reached. Try again tomorrow.")
        found = places.search(query)
        data = employers_repo.load_data(conn, profile_id)

    saved_ids = [entry["company_id"] for entry in _saved_entries(data)]
    companies = employers_repo.companies_by_id(conn, saved_ids)
    saved_places = {row["google_place_id"] for row in companies.values()}
    return NearbyResults(
        query=query,
        results=[
            NearbyEmployer(
                place_id=place.place_id,
                name=place.name,
                address=place.address,
                phone=place.phone,
                website=safe_url(place.website),
                lat=place.lat,
                lng=place.lng,
                map_url=place.maps_url or _map_url(place.name, place.address),
                saved=place.place_id in saved_places,
                rating=place.rating,
                rating_count=place.rating_count,
                hours=list(place.hours),
                business_type=place.business_type,
            )
            for place in found
        ],
        searches_left=left,
    )


def _store(
    conn: psycopg.Connection,
    profile_id: UUID,
    body: SaveEmployer,
    added_by: AddedBy,
    found_by: str | None,
) -> UUID:
    clean = body.model_copy(update={"website": safe_url(body.website)})
    company_id = employers_repo.upsert_company(conn, clean)
    for field, value in (
        ("address", clean.address),
        ("phone", clean.phone),
        ("website", clean.website),
    ):
        if value:
            companies_repo.add_fact(conn, company_id, field, value, "places", "high")
    companies_repo.add_place_details(
        conn, company_id, clean.hours, clean.rating, clean.rating_count
    )

    data = employers_repo.load_data(conn, profile_id, lock=True)
    entries = _saved_entries(data)
    if str(company_id) not in {entry["company_id"] for entry in entries}:
        entries.append(
            {
                "company_id": str(company_id),
                "last_checked": None,
                "found_by": found_by,
                "added_by": added_by,
                "saved_at": datetime.now(UTC).isoformat(),
            }
        )
    hidden = [place for place in data.get("hidden_places") or [] if place != clean.place_id]
    employers_repo.update_data(
        conn, profile_id, {"saved_employers": entries, "hidden_places": hidden}
    )
    return company_id


def _outreach(conn: psycopg.Connection, profile_id: UUID) -> dict[str, tuple[str, datetime]]:
    """Each employer's outreach status and when it happened. A block outranks an email."""
    status: dict[str, tuple[str, datetime]] = {
        str(company_id): ("emailed", sent_at)
        for company_id, sent_at in outreach_repo.first_speculative_sends(conn, profile_id).items()
    }
    for row in outreach_repo.block_rows(conn, profile_id):
        label = "replied" if row["reason"] == "replied" else "blocked"
        status[str(row["company_id"])] = (label, row["created_at"])
    return status


@dataclass(frozen=True)
class EmployerPlace:
    label: str  # the town, else the region, else "Unknown"
    region: str | None
    town: str | None


def employer_place(address: str | None) -> EmployerPlace:
    found = locate(address or "")
    if len(found.towns) == 1:
        town = next(iter(found.towns))
        region = next(iter(found.regions)) if len(found.regions) == 1 else None
        return EmployerPlace(label=town, region=region, town=town)
    if len(found.regions) == 1:
        region = next(iter(found.regions))
        return EmployerPlace(label=region, region=region, town=None)
    return EmployerPlace(label="Unknown", region=None, town=None)


def contact_state(contacts: EmployerContacts) -> ContactState:
    if contacts.emails or contacts.hiring_emails:
        return "email"
    if contacts.phone:
        return "phone_only"
    if contacts.checked_at:
        return "none_found"
    return "not_looked_up"


def _to_saved(
    row: dict[str, Any],
    entry: dict[str, Any],
    contacts: EmployerContacts,
    outreach: tuple[str, datetime] | None = None,
) -> SavedEmployer:
    status, outreach_at = outreach or (None, None)
    last_checked = entry.get("last_checked")
    saved_at = entry.get("saved_at")
    return SavedEmployer(
        contacts=contacts,
        contact_state=contact_state(contacts),
        outreach_status=status,
        outreach_at=outreach_at,
        id=row["id"],
        name=row["name"],
        address=row["address"],
        place=employer_place(row["address"]).label,
        phone=row["phone"],
        website=safe_url(row["website"]),
        map_url=_map_url(row["name"], row["address"]),
        last_checked=datetime.fromisoformat(last_checked) if last_checked else None,
        found_by=entry.get("found_by"),
        added_by=entry.get("added_by"),
        saved_at=datetime.fromisoformat(saved_at) if saved_at else None,
    )


@dataclass(frozen=True)
class _ListRow:
    saved: SavedEmployer
    place: EmployerPlace


def list_saved(
    conn: psycopg.Connection, profile_id: UUID, query: EmployerQuery, searches_left: int
) -> SavedEmployers:
    entries = _saved_entries(employers_repo.load_data(conn, profile_id))
    rows = employers_repo.companies_by_id(conn, [entry["company_id"] for entry in entries])
    entries = [entry for entry in entries if entry["company_id"] in rows]
    contacts = contact_service.view_many(conn, [UUID(entry["company_id"]) for entry in entries])
    outreach = _outreach(conn, profile_id)
    listed = [
        _ListRow(
            saved=_to_saved(
                rows[entry["company_id"]],
                entry,
                contacts[entry["company_id"]],
                outreach.get(entry["company_id"]),
            ),
            place=employer_place(rows[entry["company_id"]]["address"]),
        )
        for entry in entries
    ]
    kept, options = filter_and_count(
        listed, _facets(listed, query), lambda row: _matches(row.saved, query.q)
    )
    ordered = _sorted(kept, query)
    return SavedEmployers(
        items=[row.saved for row in page_of(ordered, query.page, query.page_size)],
        total=len(ordered),
        page=query.page,
        page_size=query.page_size,
        options=options,
        searches_left=searches_left,
    )


def _matches(saved: SavedEmployer, q: str | None) -> bool:
    needle = (q or "").strip().casefold()
    return needle in saved.name.casefold() or needle in (saved.address or "").casefold()


def _facets(listed: list[_ListRow], query: EmployerQuery) -> list[Facet[_ListRow]]:
    found_by = _sorted_text(row.saved.found_by for row in listed if row.saved.found_by)
    return [
        Facet(
            name="place",
            chosen=query.place,
            values=lambda row: _place_values(row.place),
            label=_place_label,
            order=_place_order(row.place for row in listed),
        ),
        Facet(
            name="found_by",
            chosen=query.found_by,
            values=lambda row: [row.saved.found_by or NOT_RECORDED],
            label=lambda value: "Not recorded" if value == NOT_RECORDED else value,
            order=[*found_by, NOT_RECORDED],
        ),
        Facet(
            name="website",
            chosen=query.website,
            values=lambda row: ["yes" if row.saved.website else "no"],
            label=_labels(WEBSITE_LABELS),
            order=list(WEBSITE_LABELS),
        ),
        Facet(
            name="contact",
            chosen=query.contact,
            values=lambda row: [row.saved.contact_state],
            label=_labels(CONTACT_LABELS),
            order=list(CONTACT_LABELS),
        ),
        Facet(
            name="emailed",
            chosen=query.emailed,
            values=lambda row: [_emailed(row.saved)],
            label=_labels(EMAILED_LABELS),
            order=list(EMAILED_LABELS),
        ),
    ]


def _labels(labels: dict[str, str]) -> Callable[[str], str]:
    return lambda value: labels.get(value, value)


def _sorted_text(values: Iterable[str]) -> list[str]:
    return sorted(set(values), key=str.casefold)


def _place_values(place: EmployerPlace) -> list[str]:
    values = []
    if place.region:
        values.append(f"region:{place.region}")
    if place.town:
        values.append(f"town:{place.town}")
    return values or ["unknown"]


def _place_label(value: str) -> str:
    if value == "unknown":
        return "Unknown"
    kind, _, name = value.partition(":")
    if kind == "region":
        return f"All of {name}"
    if kind == "town":
        return name
    return value


def _place_order(places: Iterable[EmployerPlace]) -> list[str]:
    """Each region A-Z, then its towns A-Z; towns with no region after them; Unknown last."""
    places = list(places)
    pairs = {(place.region, place.town) for place in places if place.town}
    order: list[str] = []
    for region in _sorted_text(place.region for place in places if place.region):
        order.append(f"region:{region}")
        order += [f"town:{town}" for town in _sorted_text(t for r, t in pairs if r == region)]
    order += [f"town:{town}" for town in _sorted_text(t for r, t in pairs if r is None)]
    return [*order, "unknown"]


def _emailed(saved: SavedEmployer) -> str:
    if saved.outreach_status is None:
        return "no"
    return "do_not_contact" if saved.outreach_status == "blocked" else saved.outreach_status


def _sorted(rows: list[_ListRow], query: EmployerQuery) -> list[_ListRow]:
    descending = query.dir == "desc" or (
        query.dir is None and query.sort in ("checked", "saved")
    )
    if query.sort == "checked":
        return _dated_last(rows, lambda row: row.saved.last_checked, descending)
    if query.sort == "saved":
        return _dated_last(rows, lambda row: row.saved.saved_at, descending)
    if query.sort == "place":
        return sorted(
            rows,
            key=lambda row: (row.place.label.casefold(), row.saved.name.casefold()),
            reverse=descending,
        )
    return sorted(rows, key=lambda row: row.saved.name.casefold(), reverse=descending)


def _dated_last(
    rows: list[_ListRow], when: Callable[[_ListRow], datetime | None], descending: bool
) -> list[_ListRow]:
    """Rows with a date in order of it, then the rows without one, whatever the direction."""
    dated = [row for row in rows if when(row) is not None]
    undated = [row for row in rows if when(row) is None]
    dated.sort(key=lambda row: when(row), reverse=descending)
    return dated + undated


def save(conn: psycopg.Connection, profile_id: UUID, body: SaveEmployer) -> SavedEmployer:
    with conn.transaction():
        company_id = _store(conn, profile_id, body, "you", body.found_by)
        entries = _saved_entries(employers_repo.load_data(conn, profile_id))
        row = employers_repo.companies_by_id(conn, [str(company_id)])[str(company_id)]
    entry = next(e for e in entries if e["company_id"] == str(company_id))
    outreach = _outreach(conn, profile_id).get(str(company_id))
    return _to_saved(row, entry, contact_service.view(conn, company_id), outreach)


def require_access(conn: psycopg.Connection, profile_id: UUID, company_id: UUID) -> None:
    """Contacts are shown for saved employers and for employers of this profile's applications."""
    entries = _saved_entries(employers_repo.load_data(conn, profile_id))
    if str(company_id) in {entry["company_id"] for entry in entries}:
        return
    if not employers_repo.applies_to_company(conn, profile_id, company_id):
        raise NotFound("employer not found")


def remove(conn: psycopg.Connection, profile_id: UUID, company_id: UUID) -> None:
    """Stop checking an employer, and stop later searches adding it back."""
    with conn.transaction():
        data = employers_repo.load_data(conn, profile_id, lock=True)
        entries = [e for e in _saved_entries(data) if e["company_id"] != str(company_id)]
        hidden = list(data.get("hidden_places") or [])
        row = employers_repo.companies_by_id(conn, [str(company_id)]).get(str(company_id))
        if row and row["google_place_id"] and row["google_place_id"] not in hidden:
            hidden.append(row["google_place_id"])
        employers_repo.update_data(
            conn, profile_id, {"saved_employers": entries, "hidden_places": hidden}
        )


def employers_to_check(
    conn: psycopg.Connection, profile_id: UUID, limit: int
) -> list[SiteEmployer]:
    """Employers with a readable website, longest unchecked first."""
    entries = _saved_entries(employers_repo.load_data(conn, profile_id))
    rows = employers_repo.companies_by_id(conn, [entry["company_id"] for entry in entries])
    ordered = sorted(entries, key=lambda entry: entry.get("last_checked") or "")
    chosen: list[SiteEmployer] = []
    for entry in ordered:
        row = rows.get(entry["company_id"])
        if row and row["website"] and is_allowed_url(row["website"]):
            chosen.append(
                SiteEmployer(
                    company_id=row["id"],
                    name=row["name"],
                    website=row["website"],
                    address=row["address"],
                )
            )
        if len(chosen) >= limit:
            break
    return chosen


def mark_checked(
    conn: psycopg.Connection, profile_id: UUID, company_ids: Sequence[UUID], when: datetime
) -> None:
    checked = {str(company_id) for company_id in company_ids}
    with conn.transaction():
        data = employers_repo.load_data(conn, profile_id, lock=True)
        entries = [
            {**entry, "last_checked": when.isoformat()}
            if entry["company_id"] in checked
            else entry
            for entry in _saved_entries(data)
        ]
        employers_repo.update_data(conn, profile_id, {"saved_employers": entries})


def _search_terms(
    resume: ResumeProfile, prefs: SearchPreferences, business_types: Sequence[str]
) -> list[str]:
    """Every search, town by town. The business types chosen by the user replace the titles."""
    places = [search_place(saved) for saved in prefs.regions]
    towns = list(dict.fromkeys(place for place in places if place)) or ["New Zealand"]
    if business_types:
        return [f"{kind} in {town}" for town in towns for kind in business_types]
    terms = resume.titles[:MAX_DISCOVERY_TERMS] or [
        skill.name for skill in resume.skills[:MAX_DISCOVERY_TERMS]
    ]
    return [f"{term} company in {town}" for town in towns for term in terms]


def discovery_queries(
    resume: ResumeProfile,
    prefs: SearchPreferences,
    today: date,
    limit: int,
    business_types: Sequence[str] = (),
    start: int = 0,
) -> list[str]:
    """The next searches, going round every town and term from `start` (the saved cursor).

    `today` is kept for the callers' signature; the rotation no longer depends on the day.
    """
    combos = _search_terms(resume, prefs, business_types)
    if not combos:
        return []
    first = start % len(combos)
    rotated = combos[first:] + combos[:first]
    return rotated[:limit]


def discover(
    conn: psycopg.Connection,
    profile_id: UUID,
    places: PlaceSearch,
    resume: ResumeProfile,
    prefs: SearchPreferences,
    today: date,
    per_run: int,
    daily_limit: int,
    business_types: Sequence[str] = (),
) -> dict[str, Any]:
    """Find employers for these towns and terms, and add them to the checked list.

    The saved cursor says which search is next. It moves on by one for each search made, in
    the same transaction. A search that fails also moves it on, and the run stops there.
    """
    found = 0
    try:
        cursor = int(employers_repo.load_data(conn, profile_id).get("discovery_cursor") or 0)
        queries = discovery_queries(resume, prefs, today, per_run, business_types, cursor)
        for query in queries:
            with conn.transaction():
                if _use_search(conn, profile_id, today, daily_limit) is None:
                    break
                results = places.search(query)
                cursor += 1
                employers_repo.update_data(conn, profile_id, {"discovery_cursor": cursor})
                hidden = set(employers_repo.load_data(conn, profile_id).get("hidden_places") or [])
                for place in results:
                    if place.place_id in hidden or not place.name:
                        continue
                    _store(
                        conn,
                        profile_id,
                        SaveEmployer(
                            place_id=place.place_id,
                            name=place.name[:200],
                            address=(place.address or "")[:300] or None,
                            phone=(place.phone or "")[:40] or None,
                            website=(place.website or "")[:500] or None,
                            lat=place.lat,
                            lng=place.lng,
                        ),
                        "daily search",
                        query,
                    )
                    found += 1
    except ProviderError as error:
        # The failed query is passed over: the search that failed is not counted, but the
        # cursor moves past it, so the next run goes on to the next town or term. The round
        # comes back to it later. Otherwise a query that always fails would stall discovery.
        with conn.transaction():
            employers_repo.update_data(conn, profile_id, {"discovery_cursor": cursor + 1})
        return {"source": MAPS_LABEL, "jobs": 0, "status": "error", "detail": str(error)}
    return {
        "source": MAPS_LABEL,
        "jobs": 0,
        "status": "ok",
        "detail": f"Found {found} employers to check",
    }
