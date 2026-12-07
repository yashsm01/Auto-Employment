import pytest

from app.core.nz_places import NZ_PLACES, Pick, fold_place, locate, read_pick
from app.core.nz_region_data import REGIONS
from app.services.lead_service import place_in_regions, place_problem

# The 70 names the old matcher knew. Every one must still count as NZ.
OLD_NZ_PLACES = frozenset(
    {
        "ashburton", "auckland", "bay of plenty", "blenheim", "bluff",
        "canterbury", "christchurch", "dargaville", "dunedin", "feilding", "gisborne",
        "greymouth", "hamilton", "havelock north", "hawera", "hawke's bay", "hawkes bay",
        "hokitika", "invercargill", "kaitaia", "kapiti", "kapiti coast", "kerikeri", "levin",
        "lower hutt", "manawatu", "manawatu-whanganui", "manukau", "marlborough", "masterton",
        "matamata", "motueka", "mount maunganui", "napier", "nelson", "new plymouth",
        "north shore", "northland", "oamaru", "otago", "palmerston north", "papakura",
        "paraparaumu", "porirua", "pukekohe", "queenstown", "rangiora", "rolleston", "rotorua",
        "southland", "taranaki", "tasman", "taupo", "tauranga", "te awamutu", "timaru",
        "tokoroa", "upper hutt", "waikato", "waitakere", "wanaka", "wanganui", "wellington",
        "west coast", "westport", "whakatane", "whanganui", "whangarei",
    }
)

SEFTON = "2 Sefton Street East, Timaru Central, Timaru 7910, New Zealand"

DESIGN_TABLE = [  # (location, source, region field, places, kept)
    (SEFTON, "ats", "", ["Canterbury"], True),
    (SEFTON, "ats", "", ["Christchurch"], False),
    ("Christchurch, New Zealand", "ats", "", ["Canterbury"], True),
    ("Albany", "gmail_alert", "", ["Auckland"], True),
    ("Mount Wellington, Auckland, New Zealand", "ats", "", ["Wellington"], False),
    ("Mount Wellington, Auckland, New Zealand", "ats", "", ["Auckland"], True),
    ("Lower Hutt", "gmail_alert", "", ["Wellington"], True),
    ("Lower Hutt", "gmail_alert", "", ["Wellington City"], False),
    ("Wellington Central, Wellington 6011, New Zealand", "ats", "", ["Wellington City"], True),
    ("Hamilton, New Zealand", "ats", "", ["Waikato"], True),
    ("Richmond", "trademe", "Nelson / Tasman", ["Tasman"], True),
    ("Remote", "gmail_alert", "", ["Remote NZ"], False),
    ("Remote", "trademe", "", ["Remote NZ"], True),
    ("Remote, New Zealand", "ats", "", ["Remote NZ"], True),
    ("Panaji, Goa", "gmail_alert", "", [], False),
    ("Hastings, East Sussex", "gmail_alert", "", ["Hawke's Bay"], False),
    ("Auckland CBD, Auckland", "gmail_alert", "", ["Auckland"], True),
    ("Wellington Central, Wellington", "gmail_alert", "", ["Wellington City"], True),
    ("12 Queen Street, Auckland 1010", "gmail_alert", "", ["Auckland"], True),
    ("Richmond, Christchurch", "gmail_alert", "", ["Tasman"], False),
    ("Richmond, Christchurch", "gmail_alert", "", ["Christchurch"], True),
    ("Lower Hutt, Wellington", "gmail_alert", "", ["Lower Hutt"], True),
    ("Taupo", "gmail_alert", "", ["Taupō"], True),
]


@pytest.mark.parametrize(("location", "source", "region", "places", "kept"), DESIGN_TABLE)
def test_the_design_table(location, source, region, places, kept):
    assert (place_problem(location, region, "Warehouse Operator", source, places) is None) is kept


def test_saved_names_keep_their_meaning():
    assert read_pick("Christchurch") == Pick("town", "Christchurch", "Canterbury", "Christchurch")
    assert read_pick("Wellington") == Pick("region", "Wellington", "Wellington", None)
    assert read_pick("Wellington City") == Pick(
        "town", "Wellington City", "Wellington", "Wellington City"
    )
    assert read_pick("Auckland") == Pick("region", "Auckland", "Auckland", None)
    assert read_pick("Nelson") == Pick("region", "Nelson", "Nelson", None)
    assert read_pick("Gisborne") == Pick("region", "Gisborne", "Gisborne", None)
    assert read_pick("Remote NZ") == Pick("remote", "Remote NZ", None, None)
    assert read_pick("Tokomaru Bay") == Pick("custom", "Tokomaru Bay", None, None)
    assert read_pick("taupo") == Pick("town", "taupo", "Waikato", "Taupō")
    assert read_pick("Hawkes Bay") == Pick("region", "Hawkes Bay", "Hawke's Bay", None)


def test_every_old_place_name_is_still_known():
    for name in OLD_NZ_PLACES:
        assert locate(name).in_nz is True, name
        assert fold_place(name) in NZ_PLACES, name


def test_the_map_has_sixteen_regions_with_unique_town_names():
    assert len(REGIONS) == 16

    town_regions: dict[str, str] = {}
    for region in REGIONS:
        for town in region.towns:
            key = fold_place(town.name)
            assert key not in town_regions, town.name
            town_regions[key] = region.name

        if region.towns:
            assert region.main_town == region.towns[0].name, region.name
        else:
            assert region.main_town == region.name, region.name

    by_name = {region.name: region for region in REGIONS}
    assert by_name["Wellington"].main_town == "Wellington City"
    assert len(by_name["Canterbury"].towns) == 9


def test_a_location_names_the_town_and_region():
    lower_hutt = locate("Lower Hutt, Wellington")
    assert lower_hutt.regions == {"Wellington"}
    assert lower_hutt.towns == {"Lower Hutt"}

    assert locate("Wellington").towns == {"Wellington City"}
    assert locate("Richmond, Christchurch").regions == {"Canterbury"}


def test_place_problem_names_the_reason():
    assert place_problem("Ponda, Goa", "", "", "gmail_alert", ["Auckland"]) == "outside_nz"
    assert place_problem("Dunedin", "Otago", "", "trademe", ["Auckland"]) == "outside_places"
    assert place_problem("Dunedin", "Otago", "", "trademe", ["Otago"]) is None


def test_a_typed_place_is_known_and_matched():
    assert place_problem("Tokomaru Bay", "", "x", "ats", ["Tokomaru Bay"]) is None


def test_a_blank_saved_place_is_not_a_place():
    # A blank pick used to match every text, so [""] and [" "] now mean all of New Zealand.
    assert place_in_regions("Melbourne, Australia", [""]) is False
    assert place_in_regions("Melbourne, Australia", [" "]) is False
    assert place_in_regions("Auckland City, Auckland", [""]) is True
    assert place_problem("Auckland City, Auckland", "Auckland", "x", "trademe", [""]) is None
    assert place_problem("Dunedin, Otago", "Otago", "x", "gmail_alert", [""]) is None


def test_a_blank_pick_beside_real_places_is_ignored():
    assert place_problem("Dunedin, Otago", "Otago", "x", "trademe", [" ", "Auckland"]) == (
        "outside_places"
    )
    assert place_problem("Auckland City, Auckland", "", "x", "trademe", ["", "Auckland"]) is None


def test_a_maps_address_is_kept_only_in_a_ticked_town_or_region():
    assert place_in_regions("Timaru 7910, New Zealand", ["Timaru"]) is True
    assert place_in_regions("Dunedin, New Zealand", ["Timaru"]) is False
    assert place_in_regions("Timaru 7910, New Zealand", ["Canterbury"]) is True
    assert place_in_regions("Dunedin, New Zealand", ["Canterbury"]) is False


@pytest.mark.parametrize("source", ["nearby", "example"])
def test_unchecked_sources_skip_the_nz_check_when_places_are_chosen(source):
    # Not in NZ and not in the chosen place, so only the place check can reject it.
    assert place_problem("Ponda, Goa", "", "x", source, ["Auckland"]) == "outside_places"


def test_a_blank_location_on_a_checked_source_is_outside_nz_for_all_of_nz():
    assert place_problem("", "", "x", "gmail_alert", []) == "outside_nz"
    assert place_problem("  ", "", "x", "ats", []) == "outside_nz"
