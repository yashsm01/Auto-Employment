from app.schemas.list_page import ListOption
from app.services.list_paging import Facet, filter_and_count, page_of


def _website(chosen: str | None) -> Facet[dict]:
    return Facet(
        name="website",
        chosen=chosen,
        values=lambda r: ["yes" if r["website"] else "no"],
        label=lambda value: value,
    )


def test_a_facets_counts_ignore_its_own_choice():
    rows = [
        {"town": "A", "website": True},
        {"town": "A", "website": False},
        {"town": "B", "website": True},
    ]
    town = Facet(
        name="town", chosen="A", values=lambda r: [r["town"]], label=lambda value: value
    )

    kept, options = filter_and_count(rows, [town, _website(None)], lambda row: True)

    assert kept == [rows[0], rows[1]]
    assert options["town"] == [
        ListOption(value="A", label="A", count=2),
        ListOption(value="B", label="B", count=1),
    ]
    assert options["website"] == [
        ListOption(value="no", label="no", count=1),
        ListOption(value="yes", label="yes", count=1),
    ]


def test_the_search_applies_to_every_count():
    rows = [
        {"town": "A", "website": True, "name": "keep"},
        {"town": "B", "website": True, "name": "drop"},
    ]
    town = Facet(
        name="town", chosen=None, values=lambda r: [r["town"]], label=lambda value: value
    )

    kept, options = filter_and_count(rows, [town], lambda row: row["name"] == "keep")

    assert kept == [rows[0]]
    assert options["town"] == [ListOption(value="A", label="A", count=1)]


def test_a_chosen_value_with_no_rows_is_still_listed():
    rows = [{"town": "A", "website": True}]
    town = Facet(
        name="town", chosen="C", values=lambda r: [r["town"]], label=lambda value: value
    )

    kept, options = filter_and_count(rows, [town], lambda row: True)

    assert kept == []
    assert options["town"] == [
        ListOption(value="A", label="A", count=1),
        ListOption(value="C", label="C", count=0),
    ]


def test_fixed_order_comes_first_then_label_order():
    rows = [{"town": "zeta"}, {"town": "Beta"}, {"town": "alpha"}, {"town": "gamma"}]
    town = Facet(
        name="town",
        chosen=None,
        values=lambda r: [r["town"]],
        label=lambda value: value.title(),
        order=["gamma"],
    )

    _, options = filter_and_count(rows, [town], lambda row: True)

    assert [option.value for option in options["town"]] == ["gamma", "alpha", "Beta", "zeta"]


def test_page_of_returns_the_requested_slice():
    rows = list(range(30))

    assert page_of(rows, 1, 25) == rows[:25]
    assert page_of(rows, 2, 25) == [25, 26, 27, 28, 29]
    assert page_of(rows, 3, 25) == []
