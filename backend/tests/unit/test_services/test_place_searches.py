from datetime import date

import pytest

from app.core.nz_places import origin_town, search_place
from app.schemas.resume import SkillEntry
from app.services.employer_service import discovery_queries
from app.services.lead_service import build_queries, search_words
from tests.factories import make_prefs, make_resume


def test_searches_use_titles_then_skills_without_places():
    resume = make_resume(titles=["Python Developer", "Backend Developer"],
                         skills=[SkillEntry(name="Python"), SkillEntry(name="FastAPI")])
    prefs = make_prefs(regions=["Auckland", "Wellington"])
    assert build_queries(resume, prefs) == [
        "Python Developer", "Backend Developer", "Python", "FastAPI"]
    assert build_queries(resume, prefs, limit=3) == [
        "Python Developer", "Backend Developer", "Python"]


def test_search_words_remove_a_trailing_place_and_repeats():
    queries = ["Python Developer Auckland", "python developer", "Data Engineer"]
    assert search_words(queries, ["Auckland"]) == ["Python Developer", "Data Engineer"]


def test_maps_searches_go_one_per_search_place():
    prefs = make_prefs(regions=["Canterbury", "Wellington City", "Remote NZ", "Tokomaru Bay"])
    assert discovery_queries(make_resume(), prefs, date(2026, 12, 7), 10, ["cafes"]) == [
        "cafes in Canterbury", "cafes in Wellington", "cafes in Tokomaru Bay"]


def test_with_only_remote_ticked_the_searches_cover_new_zealand():
    prefs = make_prefs(regions=["Remote NZ"])
    resume = make_resume(titles=["Python Developer"])

    assert discovery_queries(resume, prefs, date(2026, 12, 7), 10, ["cafes"]) == [
        "cafes in New Zealand"]
    assert discovery_queries(resume, prefs, date(2026, 12, 7), 10) == [
        "Python Developer company in New Zealand"]


def test_the_same_search_place_is_searched_once():
    prefs = make_prefs(regions=["Wellington", "Wellington City", "Canterbury"])
    assert discovery_queries(make_resume(), prefs, date(2026, 12, 7), 10, ["cafes"]) == [
        "cafes in Wellington", "cafes in Canterbury"]


@pytest.mark.parametrize(("saved", "origin"), [
    (["Remote NZ", "Canterbury", "Christchurch"], "Christchurch"),
    (["Canterbury", "Otago"], "Christchurch"),
    (["Wellington City"], "Wellington"),
    (["Wellington"], "Wellington"),
    (["Tokomaru Bay"], "Tokomaru Bay"),
    (["Tokomaru Bay", "Canterbury"], "Tokomaru Bay"),
    (["Remote NZ"], None),
    ([], None),
])
def test_prep_starts_from_the_first_town(saved, origin):
    assert origin_town(saved) == origin


@pytest.mark.parametrize(("saved", "search"), [
    ("Canterbury", "Canterbury"),
    ("Wellington City", "Wellington"),
    ("Christchurch", "Christchurch"),
    ("  Tokomaru Bay  ", "Tokomaru Bay"),
    ("Remote NZ", None),
])
def test_search_place_says_what_a_saved_place_searches_as(saved, search):
    assert search_place(saved) == search
