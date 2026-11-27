import pytest

from app.services.lead_service import build_queries, drop_unwanted, keywords_for
from tests.factories import NOW, make_job, make_prefs, make_resume


def _kept(jobs, regions) -> list[str]:
    return [job.location for job in drop_unwanted(jobs, make_prefs(regions=regions), NOW)]


def _at(location: str, source: str = "trademe", region: str = ""):
    return make_job(external_id=location, source=source, location=location, region=region)


def test_a_local_town_can_be_chosen():
    jobs = [_at("Timaru, Canterbury"), _at("Ashburton, Canterbury")]

    assert _kept(jobs, ["Timaru"]) == ["Timaru, Canterbury"]


def test_a_region_includes_its_towns():
    jobs = [_at("Timaru, Canterbury"), _at("Dunedin, Otago")]

    assert _kept(jobs, ["Canterbury"]) == ["Timaru, Canterbury"]


@pytest.mark.parametrize(
    ("chosen", "location"),
    [("Whangarei", "Whangārei, Northland"), ("Taupō", "Taupo, Waikato"), ("timaru", "TIMARU")],
)
def test_town_names_match_with_or_without_macrons_and_capitals(chosen, location):
    assert _kept([_at(location)], [chosen]) == [location]


def test_all_of_new_zealand_keeps_any_town():
    jobs = [_at("Kaitaia, Northland"), _at("Bluff, Southland")]

    assert _kept(jobs, []) == ["Kaitaia, Northland", "Bluff, Southland"]


@pytest.mark.parametrize(
    "location",
    ["London, United Kingdom", "Remote, United States", "Remote", "Sydney, Australia"],
)
def test_all_of_new_zealand_drops_overseas_jobs_from_global_boards(location):
    assert _kept([_at(location, source="ats")], []) == []


@pytest.mark.parametrize(
    "location",
    ["Auckland, New Zealand", "Remote - NZ", "Invercargill", "Hamilton, Waikato", "Whangārei"],
)
def test_all_of_new_zealand_keeps_nz_jobs_from_global_boards(location):
    assert _kept([_at(location, source="ats")], []) == [location]


@pytest.mark.parametrize(
    ("chosen", "location"),
    [
        ("Wellington", "Wellington, Florida"),
        ("Hamilton", "Hamilton, Ontario"),
        ("Christchurch", "Christchurch, Dorset"),
    ],
)
def test_a_same_named_overseas_place_is_not_matched(chosen, location):
    assert _kept([_at(location, source="ats")], [chosen]) == []


def test_a_board_job_in_a_chosen_small_town_is_kept():
    assert _kept([_at("Tokomaru Bay", source="ats")], ["Tokomaru Bay"]) == ["Tokomaru Bay"]


def test_a_board_job_offered_in_nz_or_overseas_is_kept():
    location = "Auckland / Sydney"

    assert _kept([_at(location, source="ats")], ["Auckland"]) == [location]


def test_all_of_new_zealand_searches_without_a_place_name():
    resume = make_resume(titles=["Python Developer"], skills=[])

    assert build_queries(resume, make_prefs(regions=[])) == ["Python Developer"]


def test_many_towns_do_not_crowd_out_job_titles():
    titles = ["Python Developer", "Backend Developer", "Automation Engineer"]
    towns = ["Timaru", "Oamaru", "Nelson", "Blenheim", "Gisborne", "Napier"]
    prefs = make_prefs(regions=towns)

    queries = build_queries(make_resume(titles=titles, skills=[]), prefs, limit=10)

    assert len(queries) == 10
    assert {keywords_for(query, towns) for query in queries} == set(titles)


@pytest.mark.parametrize("source", ["gmail_alert", "serpapi", "ats"])
def test_all_of_new_zealand_drops_an_indian_job_from_every_source(source):
    assert _kept([_at("Ponda, Goa", source=source)], []) == []


def test_all_of_new_zealand_keeps_an_auckland_alert_email_job():
    assert _kept([_at("Auckland", source="gmail_alert")], []) == ["Auckland"]


def test_all_of_new_zealand_keeps_nz_remote_wording_from_alert_emails():
    location = "Remote, New Zealand"

    assert _kept([_at(location, source="gmail_alert")], []) == [location]


def test_all_of_new_zealand_keeps_a_blank_location_only_for_nz_only_sources():
    trademe = _at("", source="trademe")
    alert = _at("", source="gmail_alert")

    assert _kept([trademe, alert], []) == [""]


def test_all_of_new_zealand_keeps_a_maps_address_in_new_zealand():
    from app.services.lead_service import place_in_regions

    assert place_in_regions("1 Main St, Timaru 7910, New Zealand", []) is True
    assert place_in_regions("Ponda, Goa, India", []) is False


def test_all_of_new_zealand_keeps_the_default_test_job():
    kept = drop_unwanted([make_job(source="trademe")], make_prefs(regions=[]), NOW)

    assert [job.external_id for job in kept] == ["1"]


def test_all_of_new_zealand_keeps_a_job_whose_region_is_new_zealand():
    job = _at("Auckland", source="gmail_alert", region="Auckland")

    assert _kept([job], []) == ["Auckland"]


def test_all_of_new_zealand_still_drops_a_goa_job_with_a_blank_region():
    job = _at("Ponda, Goa", source="gmail_alert", region="")

    assert _kept([job], []) == []


@pytest.mark.parametrize(
    ("source", "location"),
    [
        ("gmail_alert", "Parnell, Auckland"),
        ("gmail_alert", "Auckland City, Auckland"),
        ("gmail_alert", "Wellington Central, Wellington"),
        ("gmail_alert", "12 Queen Street, Auckland 1010"),
        ("gmail_alert", "Remote, New Zealand"),
        ("trademe", "Auckland City, Auckland"),
        ("nearby", "5 High Street, Timaru 7910"),
    ],
)
def test_all_of_new_zealand_keeps_nz_places_inside_a_location(source, location):
    assert _kept([_at(location, source=source)], []) == [location]


@pytest.mark.parametrize(
    ("source", "location"),
    [
        ("gmail_alert", "Ponda, Goa"),
        ("gmail_alert", "South Goa District, Goa"),
        ("gmail_alert", "Bengaluru, Karnataka"),
        ("gmail_alert", ""),
    ],
)
def test_all_of_new_zealand_drops_indian_or_blank_alert_locations(source, location):
    assert _kept([_at(location, source=source)], []) == []


def test_all_of_new_zealand_keeps_nz_sources_whatever_the_location():
    jobs = [_at("Ponda, Goa", source="trademe"), _at("Ponda, Goa", source="nearby")]

    assert _kept(jobs, []) == ["Ponda, Goa", "Ponda, Goa"]


def test_all_of_new_zealand_keeps_a_maps_address_without_new_zealand_in_it():
    from app.services.lead_service import place_in_regions

    assert place_in_regions("5 High Street, Timaru 7910", []) is True
    assert place_in_regions("Ponda, Goa, India", []) is False
