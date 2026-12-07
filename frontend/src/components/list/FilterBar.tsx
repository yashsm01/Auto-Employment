import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from "react";

import type { components } from "../../types/api";

export type ListOption = components["schemas"]["ListOption"];
export type FilterDef = { name: string; label: string; options: ListOption[] };
export type ExtraChip = { key: string; label: string; onRemove: () => void };

type Props = {
  searchLabel: string;
  search: string;
  onSearch: (q: string) => void;
  filters: FilterDef[];
  values: Record<string, string>;
  onFilter: (name: string, value: string) => void;
  extraChips?: ExtraChip[];
  total: number;
  updating: boolean;
  onClear: () => void;
  children?: ReactNode;
};

const SEARCH_MAX_LENGTH = 100;
const SEARCH_PAUSE_MS = 400;

// A chosen value the API did not list still needs an option, so the select can show it.
function optionsWithChosen(filter: FilterDef, chosen: string): ListOption[] {
  if (!chosen || filter.options.some((option) => option.value === chosen)) return filter.options;
  return [...filter.options, { value: chosen, label: chosen, count: 0 }];
}

export default function FilterBar({
  searchLabel,
  search,
  onSearch,
  filters,
  values,
  onFilter,
  extraChips = [],
  total,
  updating,
  onClear,
  children,
}: Props): JSX.Element {
  const id = useId();
  // The draft lets typing run ahead of the debounced address update.
  const [draft, setDraft] = useState(search);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The last search text this box sent. When the page echoes it back, the draft is already right.
  const lastRequested = useRef<string | undefined>(undefined);
  // The timer must call the latest onSearch, not the one from the render that typed the text.
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  const cancelPending = () => clearTimeout(timer.current);

  const requestSearch = (q: string) => {
    lastRequested.current = q;
    onSearchRef.current(q);
  };

  useEffect(() => {
    const echo = search === lastRequested.current;
    lastRequested.current = undefined;
    if (echo) return;
    // An outside change (Clear filters, a link, the back button) replaces whatever was typed.
    cancelPending();
    setDraft(search);
  }, [search]);

  useEffect(() => cancelPending, []);

  const changeSearch = (value: string) => {
    setDraft(value);
    cancelPending();
    const q = value.trim();
    timer.current = setTimeout(() => requestSearch(q), SEARCH_PAUSE_MS);
  };

  const searchNow = () => {
    cancelPending();
    requestSearch(draft.trim());
  };

  const removeSearch = () => {
    setDraft("");
    cancelPending();
    requestSearch("");
  };

  const clearAll = () => {
    cancelPending();
    setDraft("");
    onClear();
  };

  const filterChips = filters.flatMap((filter) => {
    const chosen = values[filter.name] ?? "";
    if (!chosen) return [];
    const option = optionsWithChosen(filter, chosen).find((item) => item.value === chosen);
    return [
      {
        key: `filter-${filter.name}`,
        text: `${filter.label}: ${option?.label ?? chosen}`,
        removeLabel: `Remove ${filter.label} filter`,
        remove: () => onFilter(filter.name, ""),
      },
    ];
  });
  const chips = [
    ...(search
      ? [{ key: "search", text: `Search: ${search}`, removeLabel: "Remove search", remove: removeSearch }]
      : []),
    ...filterChips,
    ...extraChips.map((chip) => ({
      key: `extra-${chip.key}`,
      text: chip.label,
      removeLabel: `Remove ${chip.label}`,
      remove: chip.onRemove,
    })),
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label className="label" htmlFor={`${id}-search`}>
            {searchLabel}
          </label>
          <input
            id={`${id}-search`}
            type="search"
            maxLength={SEARCH_MAX_LENGTH}
            value={draft}
            onChange={(event) => changeSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                searchNow();
              }
            }}
            className="input min-w-64"
          />
        </div>
        {filters.map((filter) => {
          const chosen = values[filter.name] ?? "";
          return (
            <div key={filter.name} className="flex flex-col gap-1">
              <label className="label" htmlFor={`${id}-${filter.name}`}>
                {filter.label}
              </label>
              <select
                id={`${id}-${filter.name}`}
                value={chosen}
                onChange={(event) => onFilter(filter.name, event.target.value)}
                className="input"
              >
                <option value="">Any</option>
                {optionsWithChosen(filter, chosen).map((option) => (
                  <option key={option.value} value={option.value}>
                    {`${option.label} (${option.count})`}
                  </option>
                ))}
              </select>
            </div>
          );
        })}
        {children}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
        {chips.map((chip) => (
          <button
            key={chip.key}
            type="button"
            aria-label={chip.removeLabel}
            className="chip chip-on"
            onClick={chip.remove}
          >
            <span>{chip.text}</span> <span aria-hidden="true">×</span>
          </button>
        ))}
        {chips.length > 0 && (
          <button type="button" className="btn" onClick={clearAll}>
            Clear filters
          </button>
        )}
        <span>{total === 1 ? "1 match" : `${total} match`}</span>
        {updating && <span>Updating…</span>}
      </div>
    </div>
  );
}
