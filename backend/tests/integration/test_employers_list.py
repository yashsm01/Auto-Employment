from uuid import UUID

import pytest

from app.repositories import companies_repo, contacts_repo, employers_repo, outreach_repo
from app.schemas.employer import EmployerQuery, SaveEmployer
from app.services import contact_service, employer_service
from app.services.contact_service import ContactTools
from app.services.employer_service import EmployerPlace, employer_place
from tests.factories import NOW, make_prefs, make_resume
from tests.integration.test_employers_api import PROFILE_ID, FakePlaces, FakeWebsite, _make_client

pytestmark = pytest.mark.postgres

SITE = "https://acme.co.nz/"
TIMARU = "1 Stafford St, Timaru 7910, New Zealand"
CHRISTCHURCH = "1 Colombo St, Christchurch 8011, New Zealand"
WELLINGTON = "10 Lambton Quay, Wellington City, New Zealand"


@pytest.fixture(autouse=True)
def no_background_lookup(monkeypatch):
    """Saving starts a contact lookup in the background. These tests do not need it."""
    monkeypatch.setattr("app.api.employers.refresh_contacts", lambda settings, company_id: None)


@pytest.fixture
def places():
    return FakePlaces()


@pytest.fixture
def website():
    return FakeWebsite()


@pytest.fixture
def client(database_url, tmp_path, places, website):
    contacts = ContactTools(reader=website, recruiter=None)
    with _make_client(database_url, tmp_path, places, contacts=contacts) as test_client:
        yield test_client


def _save(client, name="Acme Software", address=TIMARU, website=SITE, found_by=None):
    response = client.post(
        "/employers",
        json={
            "place_id": f"place-{name}",
            "name": name,
            "address": address,
            "phone": None,
            "website": website,
            "found_by": found_by,
        },
    )
    response.raise_for_status()
    return response.json()


def _listing(client, **params):
    return client.get("/employers", params=params).json()


def _seed(conn, name, address=TIMARU, website=SITE, phone=None):
    saved = employer_service.save(
        conn,
        UUID(PROFILE_ID),
        SaveEmployer(
            place_id=f"place-{name}",
            name=name,
            address=address,
            phone=phone,
            website=website,
        ),
    )
    conn.commit()
    return saved.id


class CountingConn:
    """Wraps a connection and counts the statements sent through it."""

    def __init__(self, conn) -> None:
        self.conn = conn
        self.count = 0

    def execute(self, *args, **kwargs):
        self.count += 1
        return self.conn.execute(*args, **kwargs)

    def __getattr__(self, name):
        return getattr(self.conn, name)


def test_a_search_records_what_found_the_employer(client):
    search = _search_query(client)

    assert search == "software company in Timaru"
    _save(client, found_by=search)

    listed = _listing(client)["items"][0]
    assert listed["found_by"] == "software company in Timaru"
    assert listed["added_by"] == "you"
    assert listed["saved_at"] is not None


def _search_query(client) -> str:
    response = client.post(
        "/employers/search", json={"business": "software company", "town": "Timaru"}
    )
    return response.json()["query"]


def test_the_first_search_that_found_an_employer_is_kept(client):
    _save(client, found_by="first search in Timaru")
    _save(client, found_by="second search in Timaru")

    assert _listing(client)["items"][0]["found_by"] == "first search in Timaru"


def test_daily_discovery_records_its_search(conn, places):
    employer_service.discover(
        conn,
        UUID(PROFILE_ID),
        places,
        make_resume(titles=["Data Analyst"], skills=[]),
        make_prefs(regions=["Timaru"]),
        NOW.date(),
        1,
        10,
        business_types=["software company"],
    )

    listed = employer_service.list_saved(conn, UUID(PROFILE_ID), EmployerQuery(), 0).items[0]
    assert listed.added_by == "daily search"
    assert listed.found_by == places.queries[0] == "software company in Timaru"


def test_an_employer_saved_before_shows_not_recorded(client, conn):
    company_id = employers_repo.upsert_company(
        conn,
        SaveEmployer(place_id="place-old", name="Old Co", address=TIMARU, website=None),
    )
    employers_repo.update_data(
        conn,
        UUID(PROFILE_ID),
        {"saved_employers": [{"company_id": str(company_id), "last_checked": None}]},
    )
    conn.commit()

    body = _listing(client)

    assert body["items"][0]["found_by"] is None
    assert {"value": "not_recorded", "label": "Not recorded", "count": 1} in body["options"][
        "found_by"
    ]


def test_place_is_a_town_a_region_or_unknown():
    assert employer_place("Timaru") == EmployerPlace(
        label="Timaru", region="Canterbury", town="Timaru"
    )
    assert employer_place("Canterbury").label == "Canterbury"
    assert employer_place(None).label == "Unknown"
    assert employer_place("12 Imaginary Road, Atlantis").label == "Unknown"


def test_a_region_filter_includes_its_towns(client, conn):
    _seed(conn, "Timaru Co")
    _seed(conn, "Christchurch Co", address=CHRISTCHURCH)
    _seed(conn, "Wellington Co", address=WELLINGTON)

    body = _listing(client, place="region:Canterbury")

    assert body["total"] == 2
    assert body["options"]["place"][0] == {
        "value": "region:Canterbury",
        "label": "All of Canterbury",
        "count": 2,
    }


def test_region_only_places_sort_before_unknown(client, conn):
    _seed(conn, "Region Co", address="Canterbury")
    _seed(conn, "Unknown Co", address="12 Imaginary Road, Atlantis")

    body = _listing(client)

    assert body["options"]["place"] == [
        {"value": "region:Canterbury", "label": "All of Canterbury", "count": 1},
        {"value": "unknown", "label": "Unknown", "count": 1},
    ]


def test_filters_count_with_the_other_filters_kept(client, conn):
    _seed(conn, "Timaru Co")
    _seed(conn, "Christchurch Co", address=CHRISTCHURCH, website=None)
    _seed(conn, "Wellington Co", address=WELLINGTON, website=None)

    body = _listing(client, website="yes")

    assert body["total"] == 1
    assert body["options"]["website"] == [
        {"value": "yes", "label": "Has a website", "count": 1},
        {"value": "no", "label": "No website", "count": 2},
    ]
    assert body["options"]["place"] == [
        {"value": "region:Canterbury", "label": "All of Canterbury", "count": 1},
        {"value": "town:Timaru", "label": "Timaru", "count": 1},
    ]


def test_contact_and_emailed_states(client, conn, monkeypatch):
    email_id = _seed(conn, "Email Co")
    companies_repo.upsert_website_fact(
        conn, email_id, "email", "info@emailco.co.nz", SITE, NOW
    )
    _seed(conn, "Phone Co", phone="03 111 1111")
    checked_id = _seed(conn, "Checked Co")
    contacts_repo.set_checked(conn, checked_id, NOW)
    _seed(conn, "Unchecked Co")
    emailed_id = _seed(conn, "Emailed Co")
    blocked_id = _seed(conn, "Manual Co")
    replied_id = _seed(conn, "Replied Co")
    outreach_repo.block(conn, UUID(PROFILE_ID), blocked_id, "manual")
    outreach_repo.block(conn, UUID(PROFILE_ID), replied_id, "replied")
    conn.commit()
    # Speculative applications are made by the outbox flow; this test only needs the
    # first send time it reads.
    monkeypatch.setattr(
        outreach_repo,
        "first_speculative_sends",
        lambda conn, profile_id: {emailed_id: NOW},
    )

    body = _listing(client, page_size=100)

    assert body["options"]["contact"] == [
        {"value": "email", "label": "Email found", "count": 1},
        {"value": "phone_only", "label": "Phone only", "count": 1},
        {"value": "none_found", "label": "None found", "count": 1},
        {"value": "not_looked_up", "label": "Not looked up", "count": 4},
    ]
    assert body["options"]["emailed"] == [
        {"value": "no", "label": "Not emailed", "count": 4},
        {"value": "emailed", "label": "Emailed", "count": 1},
        {"value": "replied", "label": "Replied", "count": 1},
        {"value": "do_not_contact", "label": "Do not contact", "count": 1},
    ]
    assert _listing(client, emailed="do_not_contact")["total"] == 1


def test_sorting_and_pages(client, conn):
    ids = [_seed(conn, f"Employer {number:02d}") for number in range(1, 31)]
    employer_service.mark_checked(conn, UUID(PROFILE_ID), ids[:2], NOW)
    conn.commit()

    page_two = _listing(client, page=2)
    assert len(page_two["items"]) == 5
    assert page_two["total"] == 30

    assert _listing(client, sort="name", dir="desc")["items"][0]["name"] == "Employer 30"

    for direction in ("desc", "asc"):
        items = _listing(client, sort="checked", dir=direction, page_size=100)["items"]
        assert [item["last_checked"] is None for item in items] == [False, False] + [True] * 28


@pytest.mark.parametrize(
    "params",
    [
        {"website": "maybe"},
        {"sort": "bogus"},
        {"dir": "up"},
        {"page": 0},
        {"page_size": 101},
    ],
)
def test_bad_values_are_refused(client, params):
    assert client.get("/employers", params=params).status_code == 422


def test_searches_left_is_in_the_list_reply(database_url, tmp_path, places):
    with _make_client(database_url, tmp_path, places, max_nearby_searches_per_day=5) as client:
        _search_query(client)

        assert _listing(client)["searches_left"] == 4


def test_view_many_matches_view(conn):
    ids = [_seed(conn, f"Contact Co {number}") for number in range(3)]
    companies_repo.upsert_website_fact(conn, ids[0], "email", "info@contact.co.nz", SITE, NOW)
    companies_repo.upsert_website_fact(conn, ids[1], "phone", "03 222 2222", SITE, NOW)
    contacts_repo.add_recruiter(
        conn,
        ids[0],
        name="Ana Example",
        title="Recruiter",
        email="ana@contact.co.nz",
        phone=None,
        source_url=SITE,
        checked_at=NOW,
    )

    many = contact_service.view_many(conn, ids)

    assert many == {str(company_id): contact_service.view(conn, company_id) for company_id in ids}


def test_the_list_reads_contacts_in_a_fixed_number_of_queries(conn):
    profile_id = UUID(PROFILE_ID)
    for number in range(3):
        _seed(conn, f"Small Co {number}")

    def queries_to_list() -> int:
        counting = CountingConn(conn)
        employer_service.list_saved(counting, profile_id, EmployerQuery(), 0)
        return counting.count

    few = queries_to_list()
    for number in range(9):
        _seed(conn, f"Extra Co {number}")
    many = queries_to_list()

    assert few == many
