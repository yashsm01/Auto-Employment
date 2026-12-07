"""Reads place names from job locations and saved settings, and finds the NZ places they name.

The map of regions and towns is in nz_region_data. Global careers boards list jobs worldwide,
and many NZ place names also exist overseas, so a location is only NZ when its last named
place is a known NZ place (or the text says New Zealand or NZ).
"""

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

from app.core.normalize import contains_term
from app.core.nz_region_data import REGIONS

# A place known from the map: (region name, town name). Either may be None.
_Entry = tuple[str | None, str | None]

_QUALIFIER_WORDS = frozenset(
    {
        "central", "cbd", "city", "north", "south", "east", "west",
        "remote", "hybrid", "onsite", "on-site",
    }
)
_NEW_ZEALAND_WORDS = frozenset({"new zealand", "nz"})
_ALTERNATIVES = re.compile(r"\s*(?:/|;|\||\bor\b)\s*")
_PARTS = re.compile(r"\s*,\s*|\s+[-–—]\s+")


def fold_place(value: str) -> str:
    """Compare place names without capitals, macrons or extra spaces."""
    decomposed = unicodedata.normalize("NFKD", value)
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(plain.replace("’", "'").casefold().split())


def _build_index() -> dict[str, list[_Entry]]:
    index: dict[str, list[_Entry]] = {}

    def add(name: str, entry: _Entry) -> None:
        entries = index.setdefault(fold_place(name), [])
        if entry not in entries:
            entries.append(entry)

    for region in REGIONS:
        add(region.name, (region.name, None))
        for also in region.also:
            add(also, (region.name, None))
        for town in region.towns:
            add(town.name, (region.name, town.name))
            for also in town.also:
                add(also, (region.name, town.name))
    return index


_INDEX = _build_index()
NZ_PLACES: frozenset[str] = frozenset(_INDEX)


@dataclass(frozen=True)
class Pick:
    kind: Literal["region", "town", "remote", "custom"]
    saved: str
    region: str | None
    town: str | None


@dataclass(frozen=True)
class Place:
    regions: frozenset[str]
    towns: frozenset[str]
    in_nz: bool


def read_pick(saved: str) -> Pick:
    """Say what a saved setting means: a region, a town, remote jobs, or plain text."""
    name = fold_place(saved)
    if name.startswith("remote"):
        return Pick("remote", saved, None, None)

    entries = _INDEX.get(name, [])
    for region, town in entries:
        if town is None:
            return Pick("region", saved, region, None)

    towns = [(region, town) for region, town in entries if town is not None]
    if towns:
        region, town = next(
            (pair for pair in towns if fold_place(pair[1] or "") == name), towns[0]
        )
        return Pick("town", saved, region, town)
    return Pick("custom", saved, None, None)


def _without_qualifiers(name: str) -> str:
    words = [
        word
        for word in name.split()
        if word not in _QUALIFIER_WORDS and not (len(word) == 4 and word.isdigit())
    ]
    return " ".join(words)


def _is_neutral(part: str) -> bool:
    """A street, a postcode, an empty part, or a bare country word says nothing about the town."""
    return (
        not part
        or part[0].isdigit()
        or part in _NEW_ZEALAND_WORDS
        or not _without_qualifiers(part)
    )


def _lookup(name: str, known: frozenset[str]) -> tuple[tuple[_Entry, ...], bool]:
    """The map entries for a name and whether it is known. Tries the whole name first."""
    for candidate in dict.fromkeys((name, _without_qualifiers(name))):
        if candidate in _INDEX:
            return tuple(_INDEX[candidate]), True
        if candidate in known:
            return (), True
    return (), False


def _resolve(names: tuple[str, ...], known: frozenset[str]) -> tuple[tuple[_Entry, ...], bool]:
    """Combine the map entries and the known flag of every name in one part."""
    entries: list[_Entry] = []
    is_known = False
    for name in names:
        found, name_known = _lookup(name, known)
        entries.extend(found)
        is_known = is_known or name_known
    return tuple(entries), is_known


def _town_in_region(resolved: list[tuple[tuple[_Entry, ...], bool]], region: str) -> str | None:
    for entries, _ in resolved:
        for entry_region, town in entries:
            if entry_region == region and town is not None:
                return town
    return None


def locate(location: str, region_field: str = "", known_places: Iterable[str] = ()) -> Place:
    """Find the regions and towns a location names, and whether it is in New Zealand."""
    text = fold_place(location)
    known = frozenset(fold_place(place) for place in known_places)
    field_names = [name for name in map(fold_place, region_field.split("/")) if name]

    in_nz = contains_term(text, "new zealand") or contains_term(text, "nz")
    regions: set[str] = set()
    towns: set[str] = set()
    for alternative in _ALTERNATIVES.split(text):
        # Each part is a tuple of names. The region field is one last part with all its names.
        parts = [((part,), _is_neutral(part)) for part in _PARTS.split(alternative) if part]
        if field_names:
            parts.append((tuple(field_names), False))

        resolved = [_resolve(names, known) for names, neutral in parts if not neutral]
        if not resolved:
            continue
        if resolved[-1][1]:
            in_nz = True

        known_parts = [entries for entries, is_known in resolved if is_known]
        if not known_parts:
            continue
        alternative_regions = {region for region, _ in known_parts[-1] if region is not None}
        regions |= alternative_regions
        for region in alternative_regions:
            town = _town_in_region(resolved, region)
            if town is not None:
                towns.add(town)

    return Place(frozenset(regions), frozenset(towns), in_nz)


def is_nz_location(location: str, chosen_places: Iterable[str] = ()) -> bool:
    """True if the location is in New Zealand. Chosen places you typed count as known."""
    return locate(location, known_places=chosen_places).in_nz


_SEARCH_NAMES: dict[str, str] = {
    town.name: town.search_as or town.name for region in REGIONS for town in region.towns
}


def search_place(saved: str) -> str | None:
    """The text a search uses for one ticked place. None for remote jobs."""
    pick = read_pick(saved)
    if pick.kind == "remote":
        return None
    if pick.kind == "region":
        return pick.region
    if pick.kind == "town" and pick.town is not None:
        return _SEARCH_NAMES[pick.town]
    return saved.strip()


def origin_town(saved: list[str]) -> str | None:
    """The town Prep starts from: the first ticked town or custom place, else the first
    region's main town."""
    for value in saved:
        if read_pick(value).kind in ("town", "custom"):
            return search_place(value)
    for value in saved:
        pick = read_pick(value)
        if pick.kind == "region":
            region = next(r for r in REGIONS if r.name == pick.region)
            return search_place(region.main_town)
    return None
