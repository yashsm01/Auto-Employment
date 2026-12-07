"""Filters, counts and pages a list. Shared by every list page: the rows and the filters
are given, and the counts follow the rules of the list pages."""

from collections.abc import Callable, Sequence
from dataclasses import dataclass

from app.schemas.list_page import ListOption


@dataclass(frozen=True)
class Facet[T]:
    name: str  # the filter's name in the reply's `options`
    chosen: str | None  # the picked value, or None for "Any"
    values: Callable[[T], Sequence[str]]  # the option values a row belongs to (may be several)
    label: Callable[[str], str]  # the text for a value
    order: Sequence[str] | None = None  # fixed order; values not in it follow, A-Z by label


def _fits(row, facet: Facet) -> bool:
    return facet.chosen is None or facet.chosen in facet.values(row)


def _ordered(options: list[ListOption], order: Sequence[str] | None) -> list[ListOption]:
    def key(option: ListOption) -> tuple[int, int, str]:
        if order and option.value in order:
            return (0, order.index(option.value), "")
        return (1, 0, option.label.casefold())

    return sorted(options, key=key)


def filter_and_count[T](
    rows: Sequence[T], facets: Sequence[Facet[T]], matches: Callable[[T], bool]
) -> tuple[list[T], dict[str, list[ListOption]]]:
    """The rows that pass the search and every filter, and the options of each filter.

    A filter's options count the rows you would see if you picked that value: the search and
    every other filter apply, the filter's own choice does not.
    """
    searched = [row for row in rows if matches(row)]
    kept = [row for row in searched if all(_fits(row, facet) for facet in facets)]

    options: dict[str, list[ListOption]] = {}
    for facet in facets:
        others = [other for other in facets if other is not facet]
        counts: dict[str, int] = {}
        for row in searched:
            if all(_fits(row, other) for other in others):
                for value in dict.fromkeys(facet.values(row)):
                    counts[value] = counts.get(value, 0) + 1
        if facet.chosen is not None:
            counts.setdefault(facet.chosen, 0)
        listed = [
            ListOption(value=value, label=facet.label(value), count=count)
            for value, count in counts.items()
            if count > 0 or value == facet.chosen
        ]
        options[facet.name] = _ordered(listed, facet.order)
    return kept, options


def page_of[T](rows: Sequence[T], page: int, page_size: int) -> list[T]:
    start = (page - 1) * page_size
    return list(rows[start : start + page_size])
