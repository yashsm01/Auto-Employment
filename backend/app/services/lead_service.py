"""Rules for turning a resume into searches and cleaning the jobs that come back."""

import hashlib
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

import psycopg

from app.core.errors import NotFound, ProviderError
from app.core.normalize import contains_term
from app.core.nz_places import Pick, Place, fold_place, locate, read_pick
from app.providers.jobs.base import JobSource
from app.repositories import jobs_repo, profiles_repo
from app.schemas.job import JobDraft
from app.schemas.resume import ResumeProfile, SearchPreferences

DEFAULT_QUERY_LIMIT = 10
# Why a fetched job is left out of a search, in the order the search reports them.
DROP_KEYS = (
    "already_seen", "repeat", "closed", "avoided_title", "low_pay", "outside_nz", "wrong_region",
)
NO_SOURCES_MESSAGE = (
    "No job sources are connected yet. Connect Google Maps, Gmail alerts or Trade Me, "
    "or add a company careers board on your profile."
)


def load_context(
    conn: psycopg.Connection, profile_id: UUID | str
) -> tuple[ResumeProfile, SearchPreferences]:
    context = profiles_repo.load_search_context(conn, profile_id)
    if context is None:
        raise NotFound("No resume profile found. Add a base resume first.")
    return context


def fetch_all(
    sources: Sequence[JobSource], queries: Iterable[str], regions: list[str]
) -> tuple[list[JobDraft], list[str], list[dict[str, Any]]]:
    """Search every source. A failing source is reported and the others continue."""
    if not sources:
        return [], [NO_SOURCES_MESSAGE], []
    keywords = search_words(queries, regions)
    jobs: list[JobDraft] = []
    errors: list[str] = []
    report: list[dict[str, Any]] = []
    for source in sources:
        found: set[tuple[str, str]] = set()
        problem: str | None = None
        for words in keywords:
            try:
                results = source.search(words)
            except ProviderError as error:
                problem = str(error)
                errors.append(problem)
                break
            jobs.extend(results)
            found.update((job.source, job.external_id) for job in results)
        report.append(
            {
                "source": getattr(source, "label", source.name),
                "jobs": len(found),
                "status": "error" if problem else "ok",
                "detail": problem,
            }
        )
    return jobs, errors, report


@dataclass
class CleanResult:
    jobs: list[JobDraft]
    dropped: dict[str, int]


def clean(
    conn: psycopg.Connection,
    jobs: Iterable[JobDraft],
    prefs: SearchPreferences,
    now: datetime,
) -> CleanResult:
    """Remove unwanted jobs, repeats, and anything already stored, counting each drop."""
    dropped = dict.fromkeys(DROP_KEYS, 0)
    wanted = []
    for job in jobs:
        reason = drop_reason(job, prefs, now)
        if reason is None:
            wanted.append(job)
        else:
            dropped[reason] += 1
    unique = dedupe_jobs(wanted)
    dropped["repeat"] = len(wanted) - len(unique)
    stored = jobs_repo.existing_hashes(conn, [job_hash(job) for job in unique])
    fresh = [job for job in unique if job_hash(job) not in stored]
    dropped["already_seen"] = len(unique) - len(fresh)
    return CleanResult(jobs=fresh, dropped=dropped)


def build_queries(
    resume: ResumeProfile, prefs: SearchPreferences, limit: int = DEFAULT_QUERY_LIMIT
) -> list[str]:
    """Use the queries the user saved, or the resume's titles then skills. Never adds a place."""
    if resume.search_queries:
        return resume.search_queries[:limit]

    terms = [*resume.titles, *(skill.name for skill in resume.skills)]
    unique: dict[str, str] = {}
    for term in terms:
        unique.setdefault(term.casefold(), term)
    return list(unique.values())[:limit]


def search_words(queries: Iterable[str], regions: list[str]) -> list[str]:
    """The search words for each query, without repeats (first spelling kept)."""
    unique: dict[str, str] = {}
    for query in queries:
        words = keywords_for(query, regions)
        unique.setdefault(words.casefold(), words)
    return list(unique.values())


def keywords_for(query: str, regions: Iterable[str]) -> str:
    """Remove a trailing region, because location is filtered after fetching."""
    for region in regions:
        if query.casefold().endswith(f" {region.casefold()}"):
            return query[: -len(region) - 1].strip()
    return query


def _normalise(value: str) -> str:
    return " ".join(value.casefold().split())


def dedupe_hash(title: str, company: str, location: str) -> str:
    """Same title, company and city counts as one job."""
    city = location.split(",")[0]
    key = "|".join(_normalise(part) for part in (title, company, city))
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def job_hash(job: JobDraft) -> str:
    return dedupe_hash(job.title, job.company, job.location)


def dedupe_jobs(jobs: Iterable[JobDraft], seen: Iterable[str] = ()) -> list[JobDraft]:
    known = set(seen)
    kept = []
    for job in jobs:
        key = job_hash(job)
        if key not in known:
            known.add(key)
            kept.append(job)
    return kept


# Sources that are never checked against NZ: trademe and nearby only list NZ jobs, and
# example is test data.
UNCHECKED_SOURCES = frozenset({"trademe", "nearby", "example"})


def _picked(picks: list[Pick], place: Place, location: str, region: str, title: str) -> bool:
    """True if the place matches one of the chosen places (regions, towns, custom text, remote)."""
    text = fold_place(f"{location} {region}")
    remote_text = fold_place(f"{location} {title}")
    for pick in picks:
        if pick.kind == "region" and pick.region in place.regions:
            return True
        if pick.kind == "town" and pick.town in place.towns:
            return True
        if pick.kind == "custom" and contains_term(text, fold_place(pick.saved)):
            return True
        if pick.kind == "remote" and contains_term(remote_text, "remote"):
            return True
    return False


def _picks(regions: list[str]) -> tuple[list[Pick], list[str]]:
    """The chosen places that count, and the typed ones. A blank pick is not a place."""
    picks = [read_pick(saved) for saved in regions if saved.strip()]
    return picks, [pick.saved for pick in picks if pick.kind == "custom"]


def place_problem(
    location: str, region: str, title: str, source: str, regions: list[str]
) -> Literal["outside_nz", "outside_places"] | None:
    """Why a job is outside the search, or None if it is kept.

    No places chosen (an empty list, or only blank ones) means all of New Zealand.
    """
    picks, custom = _picks(regions)
    if not picks:
        if source in UNCHECKED_SOURCES:
            return None
        if not location.strip():
            return "outside_nz"
        return None if locate(location, region).in_nz else "outside_nz"

    place = locate(location, region, custom)
    # Global company boards list jobs in other countries, some in same-named places.
    if source not in UNCHECKED_SOURCES and not place.in_nz:
        return "outside_nz"
    if _picked(picks, place, location, region, title):
        return None
    return "outside_places"


def place_in_regions(place_text: str, regions: list[str], title: str = "") -> bool:
    """True if a Google Maps address (or a remote job's title) matches the chosen places.

    With no places chosen the address must be in New Zealand. With places chosen, the NZ check
    is not applied.
    """
    picks, custom = _picks(regions)
    if not picks:
        return locate(place_text).in_nz
    return _picked(picks, locate(place_text, known_places=custom), place_text, "", title)


def drop_reason(job: JobDraft, prefs: SearchPreferences, now: datetime) -> str | None:
    """The first reason a job is left out (a DROP_KEYS entry), or None if it is wanted."""
    if job.closes_at is not None and job.closes_at <= now:
        return "closed"
    if any(contains_term(job.title, word) for word in prefs.avoid_keywords):
        return "avoided_title"
    if prefs.salary_min is not None:
        top_pay = job.salary_max if job.salary_max is not None else job.salary_min
        if top_pay is not None and top_pay < prefs.salary_min:
            return "low_pay"
    problem = place_problem(job.location, job.region, job.title, job.source, prefs.regions)
    if problem is None:
        return None
    return "outside_nz" if problem == "outside_nz" else "wrong_region"


def is_wanted(job: JobDraft, prefs: SearchPreferences, now: datetime) -> bool:
    return drop_reason(job, prefs, now) is None


def drop_unwanted(
    jobs: Iterable[JobDraft], prefs: SearchPreferences, now: datetime
) -> list[JobDraft]:
    """Remove expired jobs, avoided titles, low pay and jobs outside preferred regions."""
    return [job for job in jobs if is_wanted(job, prefs, now)]
