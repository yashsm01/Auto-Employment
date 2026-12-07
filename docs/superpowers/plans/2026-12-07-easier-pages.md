# Easier pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A menu that stays still, one shared list table (filter bar, chips, sorting, pages of 25) on Jobs,
Shortlist, Nearby employers and Activity, Nearby employers in two tabs with "found by", and a short checklist
of changes on Profile, Pipeline, Settings and Agents.

**Architecture:**
- **Backend:** each list endpoint filters, counts, sorts and pages on the server.
  - Jobs does this in SQL, as today.
  - Shortlist, saved employers and Activity do it in Python through one small helper, `services/list_paging.py`.
  - Every list replies with `items`, `total`, `page`, `page_size` and `options` (choices with counts).
- **Frontend:** one kit in `components/list/` plus `hooks/useListParams.ts` keeps every filter in the page
  address.

**Tech Stack:** FastAPI, psycopg3, Pydantic; React 19, React Query v5, React Router, Tailwind, Vitest, openapi-typescript.

**Spec:** `docs/superpowers/specs/2026-12-07-easier-pages-design.md` (approved 2026-12-07).

## Calls this plan makes (the design leaves them open)

- **Search box timing:** the search runs 400 ms after the last key, or at once on Enter.
- **Address keys:**
  - Jobs: `q status source town found min max sort dir page`, unchanged apart from the new `dir`.
  - Shortlist: `q place source min max sort dir page`.
  - Nearby employers: `tab q place found_by website contact emailed sort dir page`.
  - Activity: `period q kind status dir page`. `period` is `today`, `week` (the default) or `all`.
  - Profile: `tab`, one of `cv` (the default), `search`, `details`, `deep`, `connections`.
- **Place values for employers:** `region:<Region>`, `town:<Town>` or `unknown`.
- **The Activity API keeps its default `range=today`.** The page always sends `range`, so only the page
  default changes, to `week`.
- **Activity reads up to 1000 rows per source** (`activity_repo.ROW_LIMIT`, was 200), so the table total
  matches the summary boxes for long periods.
- **"Found" on Jobs gets counts too:** `options.found` lists `7` and `30` with counts, so every dropdown
  works the same way.
- **Shortlist keeps `shortlist_items()`** (tests use it). The page uses the new `shortlist_page()`.
- **`activity_service.view()` keeps its first five parameters.** The new ones are keyword parameters with
  defaults, so existing tests keep working.
- **The Save bar on Profile shows on any tab** while the shared form has changes.

## Global Constraints

- **No database change:** no migration. Saved employers stay in `settings.data_sources.saved_employers`.
- **No new npm or Python package.**
- **Layers:**
  - SQL only in `repositories/`.
  - Routes call services.
  - `core/` imports nothing from `services/`, `repositories/` or `schemas/`.
- **Every list reply:** `{ items, total, page, page_size, options: { <filter>: [ { value, label, count } ] } }`.
  - `page` starts at 1. `page_size` defaults to `25`, with a maximum of `100`. `q` is at most 100 characters.
  - An unknown filter value, sort key or `dir` gets 422.
- **Counts:** a choice's count is the rows you would see if you picked it.
  - The search box and every other filter apply; that dropdown's own filter does not.
  - A chosen value is listed even with count 0.
- **Exact copy, shared kit:**
  - dropdown first choice: `Any`
  - option text: `<label> (<count>)`
  - chip: `<Filter label>: <option label>`, remove button aria-label `Remove <Filter label> filter`
  - search chip: `Search: <q>`
  - `Clear filters`, and `1 match` / `<N> match`
  - `Updating…` and `Loading…`
  - paging: `Showing 26–50 of 216`, `Previous`, `Next`, page buttons aria-label `Page <n>`
  - past the end: `This page is past the end of the list.` and `Go to page 1`
  - row toggle aria-label: `Show details for <name>` / `Hide details for <name>`
  - score: summary `Score`, inputs `From` and `To`, button `Apply`, error `Use a score from 0 to 100`
  - score chip: `Score: 60–100`, `Score: 60 and up`, or `Score: up to 80`
- **Exact copy, menu:**
  - group headings `Today`, `Find jobs`, `Apply`, `You`
  - phone button `Menu`
  - link order: Pipeline, Agents, Activity / Shortlist, Jobs, Nearby employers / Resume builder,
    Resume review, Outbox and follow-ups / My resume profile, Settings
- **Exact copy, per page:** in each task.
- **Times** are shown in `Pacific/Auckland`, `en-NZ` format. Dates in tables look like `2 Dec`.
- **Frontend types** come only from an OpenAPI dump of `create_app().openapi()`:
  1. From `backend/`: `.venv/Scripts/python -c "import json; from app.main import create_app; print(json.dumps(create_app().openapi()))" > <scratchpad>/openapi.json`
  2. From `frontend/`: `npx openapi-typescript <scratchpad>/openapi.json -o src/types/api.ts`

  Never use `npm run gen:types`. Never call ports 8000 or 3010.
- **Tests:**
  - Run backend tests from `backend/`, in the foreground: `timeout 900 .venv/Scripts/python -m pytest …`.
  - Never run two pytest sessions at once.
  - The full-suite baseline is 10 date-dependent failures: 9 in `test_calls_flow.py` and 1 in
    `test_outbox_flow.py`.
  - Frontend, from `frontend/`: `npx vitest run <path>` and `npx tsc -b`.
- **Git:** no `git add`, commit, checkout, restore, reset, stash or clean. The user commits. The controller
  takes snapshots.
- **Formatting:** `ruff check` only. No formatter on files you did not create.
- **No emoji in the UI.** The ▸ and ▾ row toggles and the ↕ sort marker are allowed.
- **Privacy:** never read `backend/.env` or resume files. Use made-up data in tests. Never touch the real
  database.

## Review Focus

1. **Hand-edited or stale addresses** (`?page=abc`, `?sort=bogus`, `?place=town:Nowhere`). The page drops
   invalid values before calling the API. A chosen value the server no longer lists still shows as a chip
   and as an option with `(0)`. Tests in Task 3 (`useListParams`, FilterBar) and in Task 2 (422s).
2. **Removing the last row on a page** (Approve or Skip on Shortlist, Remove on Nearby employers). The page
   moves back one page instead of showing "past the end". Tests in Task 4 and Task 6.
3. **An employer address that names no known place, or two regions.** Its place is `Unknown`; nothing
   crashes. Test in Task 2.
4. **A background refresh while a row is open** (Activity refreshes every 60 s). Open rows are remembered
   by row key, not by position, so they stay open. Test in Task 3.
5. **A narrow screen.** The table scrolls sideways inside its own `overflow-x-auto` box, never the page.
   Test in Task 3.

---

### Task 1: The menu and the page header

**Files:**
- Modify: `frontend/src/components/Layout.tsx`
- Create: `frontend/src/components/PageHeader.tsx`
- Create: `frontend/src/components/Layout.test.tsx`
- Modify (header markup only): `frontend/src/pages/Pipeline.tsx`, `Agents.tsx`, `Activity.tsx`,
  `Shortlist.tsx`, `Jobs.tsx`, `Employers.tsx`, `Profile.tsx`, `Settings.tsx`

**Interfaces:**
- Produces:
  `PageHeader(props: { title: string; description: ReactNode; action?: ReactNode; tag?: ReactNode }): JSX.Element`.
  - It renders a `<header>` with `tag` (if any) above an `h1`, then the description in a `p`, and
    `action` on the right.
  - It keeps today's classes: h1 `m-0 font-display text-[28px] font-extrabold tracking-tight`,
    description `m-0 max-w-3xl text-muted`.

- [ ] **Step 1: Write the failing tests** in `Layout.test.tsx`. Render `<Layout />` with `renderPage`, and
  stub `/shortlist`, `/resumes` and `/outbox` with `mockApi`, copying what their pages' tests return.

```tsx
it("groups the links under Today, Find jobs, Apply and You", async () => {
  const nav = screen.getByRole("navigation", { name: "Main" });
  expect(within(nav).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Today", "Find jobs", "Apply", "You"]);
  expect(within(nav).getAllByRole("link").map((l) => l.textContent?.replace(/\d+$/, "").trim())).toEqual([
    "Pipeline", "Agents", "Activity", "Shortlist", "Jobs", "Nearby employers",
    "Resume builder", "Resume review", "Outbox and follow-ups", "My resume profile", "Settings",
  ]);
});
it("keeps the menu still on a computer", () => {
  const nav = screen.getByRole("navigation", { name: "Main" });
  for (const name of ["md:sticky", "md:top-0", "md:h-screen", "md:overflow-y-auto"]) expect(nav).toHaveClass(name);
});
it("opens and closes the menu on a phone", async () => {
  const button = screen.getByRole("button", { name: "Menu" });
  const links = document.getElementById("main-menu-links")!;
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(links).toHaveClass("hidden");
  await user.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(links).not.toHaveClass("hidden");
  await user.click(screen.getByRole("link", { name: "Jobs" }));
  expect(button).toHaveAttribute("aria-expanded", "false");
  await user.click(button);
  await user.keyboard("{Escape}");
  expect(button).toHaveAttribute("aria-expanded", "false");
});
```

- [ ] **Step 2: Run** `npx vitest run src/components/Layout.test.tsx`. Expected: FAIL (no headings, no
  Menu button).

- [ ] **Step 3: Implement the menu.**
  - The nav gets `md:sticky md:top-0 md:h-screen md:overflow-y-auto`.
  - Group headings are `h2` elements in the nav, styled small and uppercase like the mockup.
  - Below `md`, the brand row holds a `Menu` button (`md:hidden`, `aria-controls="main-menu-links"`,
    `aria-expanded`).
  - The links wrapper `#main-menu-links` gets `hidden md:flex` while closed and `flex` while open.
  - Picking a link or pressing Escape closes it.
  - The badges stay as they are.

- [ ] **Step 4: Create `PageHeader` and use it in the eight pages.** Keep each page's title and description
  text exactly as it is.
  - Pipeline passes its example tag and "Last search ran…" line as `tag`, and "Run search now" as `action`.
  - Shortlist and Profile pass `ExampleTag` as `tag` when they show it today.

- [ ] **Step 5: Run** `npx vitest run` and `npx tsc -b`. Expected: all pass. No page test should need
  changes beyond its header.

---

### Task 2: The shared list helper and the saved employers API (backend)

**Files:**
- Create: `backend/app/schemas/list_page.py`
- Create: `backend/app/services/list_paging.py`
- Modify: `backend/app/schemas/employer.py`
- Modify: `backend/app/services/employer_service.py` (`search_nearby`, `_store`, `save`, `discover`,
  `list_saved`)
- Modify: `backend/app/api/employers.py` (`GET /employers`)
- Create: `backend/tests/unit/test_list_paging.py`
- Create: `backend/tests/integration/test_employers_list.py`
- Modify: `frontend/src/types/api.ts` (regenerated)

**Interfaces:**
- Produces (used by Tasks 5–7):

```python
# app/schemas/list_page.py
SortDir = Literal["asc", "desc"]
class ListOption(BaseModel):
    value: str
    label: str
    count: int

# app/services/list_paging.py
@dataclass(frozen=True)
class Facet(Generic[T]):
    name: str                              # the filter's name in the reply's `options`
    chosen: str | None                     # the picked value, or None for "Any"
    values: Callable[[T], Sequence[str]]   # the option values a row belongs to (may be several)
    label: Callable[[str], str]            # the text for a value
    order: Sequence[str] | None = None     # fixed order; values not in it follow, A–Z by label

def filter_and_count(
    rows: Sequence[T], facets: Sequence[Facet[T]], matches: Callable[[T], bool]
) -> tuple[list[T], dict[str, list[ListOption]]]
def page_of(rows: Sequence[T], page: int, page_size: int) -> list[T]
```

- `filter_and_count` keeps a row when `matches(row)` is true and, for every facet with a choice, the choice
  is in `values(row)`. For each facet it counts over the rows that pass `matches` and every *other* facet.
  Options list values with count > 0, plus the chosen value (count 0 if missing). The order is `order`
  when given, otherwise label A–Z ignoring case.

- Produces (employers):

```python
class EmployerQuery(BaseModel):
    q: str | None = None
    place: str | None = None        # "region:<Region>", "town:<Town>" or "unknown"
    found_by: str | None = None     # a search text, or "not_recorded"
    website: Literal["yes", "no"] | None = None
    contact: Literal["email", "phone_only", "none_found", "not_looked_up"] | None = None
    emailed: Literal["no", "emailed", "replied", "do_not_contact"] | None = None
    sort: Literal["name", "place", "checked", "saved"] = "name"
    dir: SortDir | None = None      # None: name and place A–Z; checked and saved newest first
    page: int = 1
    page_size: int = 25

@dataclass(frozen=True)
class EmployerPlace:
    label: str            # the town, else the region, else "Unknown"
    region: str | None
    town: str | None

def employer_place(address: str | None) -> EmployerPlace          # employer_service
def contact_state(contacts: EmployerContacts) -> str               # employer_service
def list_saved(conn, profile_id, query: EmployerQuery, searches_left: int) -> SavedEmployers
```

- **Schema changes:**
  - `SavedEmployer` gains:
    - `place: str`
    - `found_by: str | None`
    - `added_by: Literal["you", "daily search"] | None`
    - `saved_at: datetime | None`
    - `contact_state: Literal["email", "phone_only", "none_found", "not_looked_up"]`
  - `SavedEmployers` becomes `items`, `total`, `page`, `page_size`,
    `options: dict[str, list[ListOption]]` and `searches_left: int`.
  - `NearbyResults` gains `query: str`.
  - `SaveEmployer` gains `found_by: str | None = Field(default=None, max_length=200)`.

- **Rules:**
  - **`employer_place`** runs `nz_places.locate(address or "")`:
    - Exactly one town → `label` is that town. `region` is the single region when there is exactly one,
      else None.
    - Otherwise, exactly one region → `label` is that region.
    - Otherwise → `Unknown`.
  - **The place facet's values for a row:**
    - a town row: `region:<Region>` (when known) and `town:<Town>`
    - a region row: `region:<Region>`
    - otherwise: `unknown`
  - **Place labels and order:**
    - a region is labelled `All of <Region>`; a town is labelled with its name; `Unknown` comes last
    - the order is each region A–Z, followed by its towns A–Z
  - **`contact_state`**, checked in this order:
    1. `email` if there is any email or hiring email
    2. `phone_only` if there is a phone
    3. `none_found` if `checked_at` is set
    4. `not_looked_up` otherwise
  - **The other facets, labels in this order:**
    - **found_by:** each text A–Z, then `not_recorded` → `Not recorded`.
    - **website:** `yes` → `Has a website`, `no` → `No website`.
    - **contact:** `Email found`, `Phone only`, `None found`, `Not looked up`.
    - **emailed:** `no` → `Not emailed`, `emailed` → `Emailed`, `replied` → `Replied`, `do_not_contact` →
      `Do not contact`. The value comes from `_outreach()`: none → `no`, `blocked` → `do_not_contact`.
  - **`q`** matches the name or the address, ignoring case.
  - **Sorting:**
    - name: by name, ignoring case
    - place: by label, then by name
    - checked: by `last_checked`, with never-checked rows last whatever the direction
    - saved: by `saved_at`, with rows that have none last
  - **Recording the search.** `_store(conn, profile_id, body, added_by, found_by)`:
    - When the entry is new, it appends
      `{"company_id", "last_checked": None, "found_by", "added_by", "saved_at": datetime.now(UTC).isoformat()}`.
    - An entry that already exists is left alone.
    - `save()` passes `"you", body.found_by`. `discover()` passes `"daily search", query`.
    - `search_nearby` returns `query=f"{business.strip()} in {town.strip()}"`.
- **The route:** `GET /employers` takes every `EmployerQuery` field as a query parameter. `q` has
  `max_length=100`, `page` is `ge=1`, and `page_size` is `ge=1, le=100`. `searches_left` is
  `employer_service.maps_searches_left(conn, profile_id, <today in Pacific/Auckland>, settings.max_nearby_searches_per_day)`.

- [ ] **Step 1: Write the failing unit tests** in `tests/unit/test_list_paging.py`, using plain dicts as
  rows:
  - `test_a_facets_counts_ignore_its_own_choice`: rows in town A or B, with a website or without. Choosing
    `town=A`:
    - leaves the town counts covering A and B
    - restricts the website counts to A
  - `test_the_search_applies_to_every_count`: `matches` rejects one row, and that row is in no count.
  - `test_a_chosen_value_with_no_rows_is_still_listed`: chosen `"C"` gives `ListOption(value="C", label="C", count=0)`.
  - `test_fixed_order_comes_first_then_label_order`.
  - `test_page_of_returns_the_requested_slice`: 30 rows; page 2 of 25 gives 5 rows; page 3 gives `[]`.

- [ ] **Step 2: Write the failing integration tests** in `tests/integration/test_employers_list.py`
  (`pytest.mark.postgres`). Use the client and fake-places setup from `test_employers_api.py`. Seed
  directly with `employers_repo.update_data` and `upsert_company` where a test needs more than the API
  offers.
  - `test_a_search_records_what_found_the_employer`:
    - `/employers/search` with business `software company`, town `Timaru` → `query == "software company in Timaru"`
    - a save with `found_by=query` → the item has `found_by == "software company in Timaru"`,
      `added_by == "you"`, and a `saved_at`
  - `test_the_first_search_that_found_an_employer_is_kept`: save with `found_by` A, then again with B →
    A.
  - `test_daily_discovery_records_its_search`: `discover()` with the fake places → `added_by == "daily search"`
    and `found_by` equals the query searched.
  - `test_an_employer_saved_before_shows_not_recorded`: an entry with only `company_id` and `last_checked`
    → `found_by is None`, and `options["found_by"]` contains
    `{"value": "not_recorded", "label": "Not recorded", "count": 1}`.
  - `test_place_is_a_town_a_region_or_unknown` (unit-level, no client):
    - `employer_place("Timaru")` → `("Timaru", "Canterbury", "Timaru")`
    - `employer_place("Canterbury")` → label `Canterbury`
    - `employer_place(None)` and `employer_place("12 Imaginary Road, Atlantis")` → `Unknown`
  - `test_a_region_filter_includes_its_towns`: Timaru and Christchurch employers plus one in Wellington City.
    `?place=region:Canterbury` → total 2, and the place options start with
    `{"value": "region:Canterbury", "label": "All of Canterbury", "count": 2}`.
  - `test_filters_count_with_the_other_filters_kept`: `?website=yes` → the website options still count
    both `yes` and `no`, and the place options count only employers with a website.
  - `test_contact_and_emailed_states`: covers all four contact states, plus `emailed` and `do_not_contact`
    from outreach rows.
  - `test_sorting_and_pages`:
    - 30 employers → page 2 has 5 items, `total == 30`
    - `sort=name&dir=desc` puts the last name first
    - `sort=checked` puts never-checked last both ways
  - `test_bad_values_are_refused`: `website=maybe`, `sort=bogus`, `dir=up`, `page=0` and `page_size=101`
    each give 422.
  - `test_searches_left_is_in_the_list_reply`.

- [ ] **Step 3: Run**
  `timeout 900 .venv/Scripts/python -m pytest tests/unit/test_list_paging.py tests/integration/test_employers_list.py -q`.
  Expected: FAIL (missing module and fields).

- [ ] **Step 4: Implement** the schemas, `list_paging.py`, the employer_service changes and the route, to
  the Interfaces block. `list_saved` builds every saved row first (company, contacts, outreach, place),
  then calls `filter_and_count`, sorts, and pages with `page_of`.
  - **Contacts are read in one batch.** `contact_service.view()` runs 3 queries per employer, which would be
    about 650 queries per list request for 216 employers.
  - Add `contact_service.view_many(conn, company_ids: Sequence[UUID]) -> dict[str, EmployerContacts]`. It
    makes one query each for the companies, their facts and their recruiters, using new batched reads in
    `contacts_repo` and `companies_repo` (`... where company_id = any(%s)`).
  - It builds each employer's contacts exactly as `view()` does; share the building code.
  - `list_saved` uses `view_many`.
  - Add two tests to `test_employers_list.py`:
    - `test_view_many_matches_view`: for three seeded employers with facts and a recruiter.
    - `test_the_list_reads_contacts_in_a_fixed_number_of_queries`: count `conn.execute` calls through a
      wrapper while listing 3 employers and then 12. The counts are equal.

- [ ] **Step 5: Run** the two new files, then `tests/integration/test_employers_api.py` and
  `tests/integration/test_prospecting.py`. Expected: PASS. Update any existing assertion that read the
  old `SavedEmployers` shape; it still has `items`.

- [ ] **Step 6: Regenerate** `frontend/src/types/api.ts` (Global Constraints). Update `frontend/src/hooks/useEmployers.ts`
  only as far as `npx tsc -b` needs: the old `["employers"]` `setQueryData` becomes `setQueriesData` over the
  `["employers"]` prefix. Run `npx tsc -b`. Expected: clean.

- [ ] **Step 7: Run** `ruff check app tests`. Expected: clean.

---

### Task 3: The shared list table kit (frontend)

**Files:**
- Create: `frontend/src/hooks/useListParams.ts`, with a test file next to it
- Create: `frontend/src/components/list/FilterBar.tsx`, `DataTable.tsx`, `Pager.tsx`, `ScoreRange.tsx`,
  each with a test file

**Interfaces:**
- Consumes: `components["schemas"]["ListOption"]` from Task 2.
- Produces:

```ts
// hooks/useListParams.ts
export type SortState = { key: string; dir: "asc" | "desc" };
export type ListParams = {
  value: (name: string) => string;                      // the address value, or ""
  page: number;                                         // 1 when missing or not a whole number ≥ 1
  sort: SortState | null;                               // from `sort` and `dir`
  update: (changes: Record<string, string>) => void;    // "" removes a key; always removes `page`
  goToPage: (page: number) => void;                     // page 1 removes `page`
  sortBy: (key: string, dir: "asc" | "desc") => void;   // sets `sort` and `dir`, removes `page`
  clear: (keep?: string[]) => void;                     // removes every key not in keep
};
export function useListParams(): ListParams;
export function pick<T extends string>(value: string, allowed: readonly T[]): T | undefined;

// components/list/FilterBar.tsx
export type ListOption = components["schemas"]["ListOption"];
export type FilterDef = { name: string; label: string; options: ListOption[] };
export type ExtraChip = { key: string; label: string; onRemove: () => void };
export default function FilterBar(props: {
  searchLabel: string; search: string; onSearch: (q: string) => void;
  filters: FilterDef[]; values: Record<string, string>; onFilter: (name: string, value: string) => void;
  extraChips?: ExtraChip[]; total: number; updating: boolean; onClear: () => void; children?: ReactNode;
}): JSX.Element;

// components/list/DataTable.tsx
export type Column<T> = {
  key: string; header: string; cell: (row: T) => ReactNode;
  sortKey?: string; defaultDir?: "asc" | "desc"; className?: string;
};
export default function DataTable<T>(props: {
  label: string; columns: Column<T>[]; rows: T[]; rowKey: (row: T) => string;
  sort?: SortState | null; onSort?: (key: string, dir: "asc" | "desc") => void;
  detail?: (row: T) => ReactNode; rowName?: (row: T) => string;
  updating?: boolean; empty: ReactNode;
}): JSX.Element;

// components/list/Pager.tsx
export default function Pager(props: {
  page: number; pageSize: number; total: number; shown: number; onPage: (page: number) => void;
}): JSX.Element | null;

// components/list/ScoreRange.tsx
export default function ScoreRange(props: { min: string; max: string; onApply: (min: string, max: string) => void }): JSX.Element;
export function scoreChipLabel(min: string, max: string): string | null;  // "Score: 60–100" | "Score: 60 and up" | "Score: up to 80" | null
```

- **Behaviour:**
  - **FilterBar:**
    - The search input is `type="search"` with `maxLength={100}`, labelled by `searchLabel`. It calls
      `onSearch(trimmed)` 400 ms after the last key, or at once on Enter.
    - Each filter is a `<select>` labelled by its `label`. The first option is `Any` (value `""`), then
      `<label> (<count>)`.
    - A chosen value missing from `options` is added as `<value> (0)`.
    - Chips come from the search, the filters in use and `extraChips`. Then `Clear filters` (only when there
      is a chip), `N match` (`1 match` when one), and `Updating…` while `updating`.
  - **DataTable:**
    - The table sits inside a `div.overflow-x-auto`, with `aria-label={label}` on the `<table>`.
    - Sortable headers are buttons, and the `th` carries `aria-sort` (`ascending` / `descending` / `none`).
      Clicking the current sort column flips `dir`; clicking another uses its `defaultDir` (`desc` when
      unset).
    - With `detail`, the first cell holds a ▸/▾ button (`aria-expanded`, the Show/Hide aria-label using
      `rowName`). An opened row adds a full-width row under it.
    - Open rows are kept in a `Set` of `rowKey` values.
    - While `updating`, the body has `opacity-60`.
    - With no rows, it shows `empty` instead of the table.
  - **Pager:**
    - It renders nothing when `total === 0`.
    - When `shown === 0` and `total > 0`, it shows the past-the-end message and `Go to page 1`.
    - Otherwise: `Showing a–b of N`, `Previous`, the page numbers (first, last, and current ±1, with
      `…` gaps; the current page has `aria-current="page"`), and `Next`.
  - **ScoreRange:**
    - It is a `<details>` with summary `Score`, number inputs `From` and `To` (0–100), and `Apply`.
    - An empty box means no limit.
    - A value outside 0–100, or From greater than To, shows `Use a score from 0 to 100` and does not apply.

- [ ] **Step 1: Write the failing tests** (Vitest, Testing Library, `MemoryRouter` for the hook). One `it`
  each:
  - **useListParams:**
    - `update({ source: "trademe" })` sets it and removes `page`
    - `update({ source: "" })` removes it
    - `?page=abc` and `?page=0` give 1
    - `sortBy("score", "asc")` writes `sort=score&dir=asc`
    - `clear(["tab"])` keeps only `tab`
    - `pick("x", ["a", "b"])` is `undefined`
  - **FilterBar:**
    - option text `Timaru (18)`, and the first option `Any`
    - a chosen value missing from options shows `town:Nowhere (0)`, and its chip still shows
    - typing waits 400 ms (fake timers) before `onSearch`, and Enter calls it at once
    - chip ✕ calls `onFilter(name, "")`
    - `Clear filters` is only shown with a chip
    - `1 match` and `2 match`
    - `Updating…`
  - **DataTable:**
    - `aria-sort` flips on a second click, and `onSort` gets `("score", "asc")`
    - the wrapper has `overflow-x-auto`
    - a row opens and closes with `aria-expanded`
    - an open row stays open after a re-render with the same rows in a new order (Review Focus 4)
    - `empty` shows when there are no rows
  - **Pager:**
    - `Showing 26–50 of 216`
    - page 9 of 9 disables `Next`
    - page buttons `Page 1`, `Page 2`, `Page 3`, `…`, `Page 9` on page 2
    - past the end shows `Go to page 1`, which calls `onPage(1)`
  - **ScoreRange:**
    - `From 120` shows `Use a score from 0 to 100` and does not call `onApply`
    - `From 60`, `To ""` calls `onApply("60", "")`
    - `scoreChipLabel("60", "")` is `"Score: 60 and up"`

- [ ] **Step 2: Run** `npx vitest run src/components/list src/hooks/useListParams.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** to the Interfaces block. Use the existing `input`, `btn` and `chip` classes.

- [ ] **Step 4: Run** the same tests, then `npx tsc -b`. Expected: PASS and clean.

---

### Task 4: Nearby employers page

**Files:**
- Modify: `frontend/src/pages/Employers.tsx`, `frontend/src/api/employers.ts`, `frontend/src/hooks/useEmployers.ts`
- Modify: `frontend/src/pages/Employers.test.tsx`

**Interfaces:**
- Consumes:
  - Task 2's `GET /employers` parameters and reply
  - `NearbyResults.query` and `SaveEmployer.found_by`
  - Task 3's kit
- Produces:
  - `listEmployers(query: EmployerQuery): Promise<SavedEmployers>`
  - `useSavedEmployers(query)`, with query key `["employers", query]` and `placeholderData: keepPreviousData`
  - `saveEmployer(place, foundBy)`

**Copy:**
- **Tabs** (`role="tablist"`): `Saved employers · <total>` and `Search Google Maps`.
- **Saved tab:**
  - search label `Search name or address`
  - filters `Place`, `Found by`, `Website`, `Contact`, `Emailed`
  - columns `Employer`, `Place`, `Found by`, `Website`, `Contact`, `Emailed`, `Checked`, plus a `Remove`
    button per row
  - cell values:
    - Found by: `Not recorded`
    - Website: `Yes` / `No`
    - Contact: `Email found`, `Phone only`, `None found`, `Not looked up`
    - Emailed: `No`, `Emailed 28 Nov`, `Replied`, `Do not contact`
    - Checked: `2 Dec` / `Never`
  - empty, with filters: `No employers match these filters` + `Clear filters`
  - empty, none saved: `No employers saved yet. Search Google Maps, or run a job search to add some automatically.`
- **Search tab:**
  - inputs `Type of business`, `Town or region`, button `Search Google Maps`, `<N> searches left today`
  - result columns `Employer`, `Address`, `Type`, `Rating`, `Website`, with buttons `Save` / `Saved`

- **Behaviour:**
  - The tab is `?tab=search`. With no tab, it shows Saved.
  - The Saved columns sort by `name` (A–Z), `place` (A–Z) and `checked` (newest first).
  - **The opened Saved row** shows:
    - the address and phone
    - the `Map` and `Website` links
    - `EmployerContacts` with Look up contacts, keeping today's per-row busy state and notes
  - **Google Maps results:**
    - They are held in the page component, above the tabs, so they survive a tab switch.
    - Save sends `found_by: results.query`.
    - `searches left` comes from the list reply until a search returns its own number.
  - **Removing the only row on a page past page 1** goes back a page (Review Focus 2).

- [ ] **Step 1: Rewrite `Employers.test.tsx`** for the new page, keeping the existing assertions about
  search, save, contacts and remove where they still apply. Add:
  - `it("shows saved employers and the search on separate tabs")`: by default the Saved table, not the
    search form; clicking `Search Google Maps` sets `?tab=search` and shows the form.
  - `it("sends the filters to the server and shows them as chips")`: choosing Place `Timaru (18)` calls
    `GET /employers?...place=town%3ATimaru`, and the chip `Place: Timaru` shows.
  - `it("records the search that found an employer when saving")`: the search returns
    `query: "software company in Timaru"`, and the Save POST body has that `found_by`.
  - `it("keeps search results when switching tabs")`.
  - `it("goes back a page after removing the last employer on it")`: page 2 with one item, Remove →
    `GET` with no `page`.
  - `it("shows Not recorded and Never for an old employer")`.

- [ ] **Step 2: Run** `npx vitest run src/pages/Employers.test.tsx`. Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run** `npx vitest run` and `npx tsc -b`. Expected: all pass.

---

### Task 5: Jobs on the shared table

**Files:**
- Modify: `backend/app/schemas/jobs_list.py`, `backend/app/repositories/applications_repo.py` (`job_list`,
  `job_filter_options`), `backend/app/services/application_service.py` (`job_list`),
  `backend/app/api/applications.py` (`list_jobs`)
- Modify: `backend/tests/integration/test_jobs_list.py`
- Modify: `frontend/src/api/jobs.ts`, `frontend/src/pages/Jobs.tsx`, `frontend/src/pages/Jobs.test.tsx`,
  `frontend/src/types/api.ts`

**Interfaces:**
- Consumes: `ListOption` and `SortDir` (Task 2); the kit (Task 3).
- **Produces:**
  - `JobList` becomes `items`, `total`, `page`, `page_size` and `options: dict[str, list[ListOption]]`.
    `StatusCounts`, `sources` and `towns` are removed.
  - `JobFilters` gains `dir: SortDir | None = None`; the route takes `dir`.
  - The options:
    - **`status`**, in this order: `in_play` "In play", `shortlisted` "Shortlisted", `turned_down` "Turned
      down", `skipped` "Skipped by you", `closed_after_applying` "Closed after applying". Its counts are
      today's status counts (every filter but status).
    - **`source`**, labelled as today (`SOURCE_LABELS`).
    - **`town`**: each place.
    - **`found`**: `7` "Last 7 days" and `30` "Last 30 days".

    Each is counted with every filter except its own, the status filter included. Use one grouped count
    query per facet in `applications_repo`.
  - **Sorting:**
    - `newest` sorts by `created_at`.
    - `score` sorts by score, with nulls last in both directions.
    - `dir` None means `desc`.

- **Frontend copy:**
  - search label `Search title or company`
  - filters `Status`, `Source`, `Place` (param `town`), `Found`, and `ScoreRange`
  - columns `Score` (sort `score`), `Job` (title link to `/jobs/:id`, company under it), `Place`,
    `Source`, `Found` (sort `newest`, the default), `Status` (the group label with the reason under it),
    and an action cell
  - action: `Shortlist anyway`, then `Shortlisted` after success
  - empty states unchanged: `No jobs match these filters`, `No jobs found yet`
- **Fixes:**
  - `Updating…` comes from `isPlaceholderData`.
  - The action cell shows `Shortlisted` only while the row's `group` is not yet `shortlisted`, so the word
    shows once.
  - The score range refuses values outside 0–100 (ScoreRange).

- [ ] **Step 1: Update the backend tests** in `test_jobs_list.py` to the new shape:
  - the old `counts` assertions read `options["status"]`
  - `total` holds the "all" figure

  Add:
  - `test_source_and_place_counts_keep_the_other_filters`: `?town=Auckland` → the source counts cover
    Auckland jobs only, and the town counts still list Wellington.
  - `test_found_counts`.
  - `test_newest_can_be_reversed`: `sort=newest&dir=asc` gives the oldest first.
  - `test_score_sort_keeps_unscored_jobs_last_both_ways`.
  - `test_bad_dir_is_refused`: 422.

- [ ] **Step 2: Run**
  `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_jobs_list.py -q`. Expected: FAIL.

- [ ] **Step 3: Implement the backend.** Then regenerate types (Global Constraints).

- [ ] **Step 4: Update `Jobs.test.tsx`** to the table and the new reply shape. Keep its existing behaviour
  tests: address params, paging, past the end, Shortlist anyway, and "No jobs found yet". Add:
  - `it("shows Shortlisted once after Shortlist anyway")`: after success, with a refetch returning
    `group: "shortlisted"`, `getAllByText("Shortlisted", { selector: "td *, td" })` has length 1.
  - `it("refuses a score above 100")`: `From 120` → `Use a score from 0 to 100`, and no new request.
  - `it("keeps the old rows with Updating… while filters change")`: a deferred second response; the first
    rows are still visible and `Updating…` shows.
  - `it("sorts by clicking the Score heading")` → `sort=score`, and a second click → `dir=asc`.

- [ ] **Step 5: Implement the frontend** on the kit, replacing the chip row, the selects and the cards.

- [ ] **Step 6: Run** the backend file, `npx vitest run`, `npx tsc -b` and `ruff check app tests`.
  Expected: all pass.

---

### Task 6: Shortlist on the shared table

**Files:**
- Modify: `backend/app/schemas/application.py` (`Shortlist`), `backend/app/services/application_service.py`
  (new `shortlist_page`), `backend/app/repositories/applications_repo.py` (add `a.created_at` to
  `_CARD_COLUMNS`), `backend/app/api/pipeline.py` (`GET /shortlist`)
- Create: `backend/tests/integration/test_shortlist_list.py`
- Modify: `frontend/src/api/pipeline.ts`, `frontend/src/hooks/useShortlist.ts`, `frontend/src/pages/Shortlist.tsx`,
  `frontend/src/pages/Shortlist.test.tsx`, `frontend/src/components/Layout.tsx`, `frontend/src/types/api.ts`

**Interfaces:**
- Consumes: `list_paging` (Task 2); the kit and `ScoreRange` (Task 3).
- Produces:

```python
class ShortlistQuery(BaseModel):
    q: str | None = None
    place: str | None = None
    source: str | None = None
    min_score: int | None = None
    max_score: int | None = None
    sort: Literal["score", "found"] = "score"
    dir: SortDir | None = None      # None: desc
    page: int = 1
    page_size: int = 25

def shortlist_page(conn, profile_id, sections_chain, query: ShortlistQuery) -> Shortlist
```

- **The reply:** `Shortlist` becomes `items`, `total`, `page`, `page_size` and `options` (`place`,
  `source`).
- **How `shortlist_page` works:**
  - It filters and counts the shortlisted rows with `filter_and_count`:
    - `place` values are `[_city(location, region)]`.
    - `source` values are `[row["source"]]`, labelled with `SOURCE_LABELS.get(key, key)`.
    - `matches` covers `q` (title or company, ignoring case) and the score range, inclusive.
  - **Sorting:**
    - `score`: score, then `created_at`, both in `dir`.
    - `found`: `created_at` in `dir`.
  - It works out skill coverage **only for the rows on the page**: it calls `coverage_service.key_sections`
    only when the page has rows.
  - `shortlist_items()` stays as it is.
- **Route params:** `q` (max 100), `place`, `source`, `min_score` and `max_score` (0–100), `sort`, `dir`,
  `page`, `page_size`.
- **Frontend:**
  - `getShortlist(query: ShortlistQuery = {})`.
  - `useShortlist(query = {})`: query key `["shortlist", query]`, `keepPreviousData`.
  - The Layout badge shows `data.total`.
  - `useDecision` updates every `["shortlist"]` query (`setQueriesData`): it removes the item and lowers
    `total` by one, then invalidates.

**Copy:**
- search label `Search title or company`
- filters `Place`, `Source`, and `ScoreRange`
- columns:
  - `Score` (sort `score`, the default)
  - `Job` (the title, with the company under it)
  - `Place`, `Salary`
  - `Skills`: `5 of 6 required`, or `5 of 6 in the ad` when the ad does not split; blank when the total is 0
  - `Source`
  - actions `Open`, `Skip`, `Approve`, with today's aria-labels
- the opened row: matched and missing skill chips as today, the reason, and `View post` when there is a URL
- success messages unchanged
- empty states: `No jobs on your shortlist right now. Run a search from the Pipeline page.`, or with
  filters, `No jobs match these filters` + `Clear filters`

- [ ] **Step 1: Write the failing backend tests** in `test_shortlist_list.py` (seed with the `_add` helper
  pattern from `test_jobs_list.py`, `status="shortlisted"`):
  - `test_the_shortlist_is_paged_with_a_total`: 30 rows → 25, then 5; `total == 30`.
  - `test_filters_and_counts`: Place and Source counts keep the other filters; `min_score=80` keeps 80 and
    above.
  - `test_sorted_by_score_then_newest_by_default`, and `sort=found&dir=asc`.
  - `test_skill_coverage_is_worked_out_for_the_page_only`: monkeypatch `coverage_service.coverage` to count
    calls → 25 calls for page 1 of 30.
  - `test_bad_values_are_refused`: `min_score=101`, `sort=bogus` → 422.

- [ ] **Step 2: Run** it. Expected: FAIL.

- [ ] **Step 3: Implement the backend** and regenerate types. Run `tests/integration/test_coverage_api.py`
  too. Expected: PASS.

- [ ] **Step 4: Update `Shortlist.test.tsx`** to the table, keeping its decision tests. Add:
  - `it("opens a row to show the skills and the reason")`.
  - `it("goes back a page after approving the last job on it")`.
  - `it("filters by place on the server")`: `place=Invercargill` is in the request.

  Add to `Layout.test.tsx`: `it("shows the shortlist total in the badge")`: reply `total: 30` with 25 items
  → `30`.

- [ ] **Step 5: Implement the frontend.**

- [ ] **Step 6: Run** the backend file, `npx vitest run`, `npx tsc -b` and `ruff check app tests`.
  Expected: all pass.

---

### Task 7: Activity on the shared table

**Files:**
- Modify: `backend/app/schemas/activity.py` (`ActivityView`), `backend/app/services/activity_service.py`
  (`view`), `backend/app/repositories/activity_repo.py` (`ROW_LIMIT = 1000`), `backend/app/api/activity.py`
- Modify: `backend/tests/integration/test_activity.py`
- Modify: `frontend/src/api/activity.ts`, `frontend/src/hooks/useActivity.ts`, `frontend/src/pages/Activity.tsx`,
  `frontend/src/pages/Activity.test.tsx`, `frontend/src/types/api.ts`

**Interfaces:**
- Consumes: `list_paging` (Task 2); the kit (Task 3).
- **Produces:**
  - `view(conn, profile_id, range_, kind, now, *, q=None, status=None, dir="desc", page=1, page_size=25) -> ActivityView`.
  - `ActivityView` gains `total`, `page`, `page_size` and `options` (`kind`, `status`). `summary` and
    `coming_up` stay, and cover the whole period.
- **How `view` works:**
  - It always loads every kind for the period, using email scope `all`.
  - **The kind facet:** a row's values are every kind in `emails`, `follow_ups`, `whatsapp`, `replies`,
    `searches` for which `_keep(item, kind)` is true. Kind `all` means no choice.
    - Labels, in this order: `Emails`, `Follow-ups`, `WhatsApp`, `Replies`, `Searches`.
  - **The status facet:** `[item.status]`, labelled:

| Status | Label |
|---|---|
| `sent` | Sent |
| `delivered` | Delivered |
| `queued` | Waiting |
| `draft` | Draft |
| `failed` | Failed |
| `bounced` | Bounced |
| `cancelled` | Cancelled |
| `replied` | Replied |
| `approved` | Approved |
| `skipped` | Skipped |
| `note` | Note |
| `ok` | Done |
| `error` | Search failed |

    Anything else is the status with `_` turned into a space and the first letter capitalised.
  - **`q`** matches the job title, company, `to` or `subject`, ignoring case.
  - **Sorting:** today's key (`at`, then kind, application id and text). `dir="desc"` is today's order, and
    `asc` is the reverse.
  - **Paging:** `page_of`.
- **Route params:** `range`, `kind`, `q` (max 100), `status`, `dir`, `page`, `page_size`.
- **Frontend:**
  - Address `period` (default `week`), `q`, `kind`, `status`, `dir`, `page`.
  - `getActivity(query)`; `useActivity(query)` with `keepPreviousData` and the 60 s refresh kept.

**Copy:**
- Period select labelled `Period`: `Today`, `Last 7 days`, `All`. It is not a facet, has no counts, and
  is never cleared by `Clear filters`.
- search label `Search job or employer`
- filters `Type` (param `kind`) and `Status`
- columns `When` (sortable both ways; newest first by default), `What` (today's `statusLabel(item)`),
  `Job or employer` (today's `JobLink`), `Status` (a `StatusChip` with today's tone and the status label
  above)
- **The opened row** shows today's card body: the text, the search read line and sources, the error, who
  it went to, and the speculative tag.
- **The row key** is
  `${item.kind}|${item.at}|${item.application_id ?? ""}|${item.subject ?? item.text ?? ""}`.
- The summary boxes and `Coming up` stay above the table, as today.

- [ ] **Step 1: Update the backend tests** in `test_activity.py`. Calls without the new arguments must
  still pass. Add:
  - `test_activity_is_paged_with_a_total`.
  - `test_kind_counts_keep_the_other_filters`: with `status=failed`, the kind counts count only failed
    rows.
  - `test_a_bounced_email_counts_under_emails_and_replies`.
  - `test_search_matches_job_company_and_recipient`.
  - `test_oldest_first`.
  - `test_summary_ignores_kind_status_and_page`.

- [ ] **Step 2: Run**
  `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_activity.py -q`. Expected: FAIL for
  the new tests.

- [ ] **Step 3: Implement the backend** and regenerate types.

- [ ] **Step 4: Update `Activity.test.tsx`.** Keep `searchReadLine` and the label and tone tests. Add:
  - `it("opens on the last 7 days")`: the first request has `range=week`.
  - `it("keeps the period when clearing filters")`.
  - `it("opens a row to show the message")`.
  - `it("keeps an open row open after the minute refresh")`.

- [ ] **Step 5: Implement the frontend.**

- [ ] **Step 6: Run** the backend file, `npx vitest run`, `npx tsc -b` and `ruff check app tests`.
  Expected: all pass.

---

### Task 8: Profile in tabs, the Save bar, the search-word limit and the blank place chip

**Files:**
- Modify: `frontend/src/pages/Profile.tsx`, `frontend/src/pages/Profile.test.tsx`
- Modify: `frontend/src/components/SearchSettingsForm.tsx` (with its test, or a new
  `SearchSettingsForm.test.tsx`)
- Modify: `frontend/src/components/PlacePicker.tsx`, `frontend/src/components/PlacePicker.test.tsx`

**Interfaces:**
- Consumes: `getAutoMode` (`api/settings`), query key `["auto-mode"]`, for the business types line.
- Produces: `MAX_SEARCH_WORDS = 20`, exported from `SearchSettingsForm.tsx`.

**Copy:**
- tabs (`role="tablist"`, address `tab`): `Your CV` (`cv`), `Search` (`search`), `Your details` (`details`),
  `Deep search` (`deep`), `Connections` (`connections`)
- Save bar: `You have unsaved changes`, `Save`, `Save and run search`
- business types line: `Google Maps business types: plumbing, IT services` with the link `Change` →
  `/settings`; with none saved: `Google Maps business types: none saved yet`
- search words: a counter `12 of 20` beside the `Search words` label; adding a 21st shows
  `You can have up to 20 search words` and adds nothing

**What goes where:**
- **Your CV:** the upload card, `YourCvs`, and "What was read" (job titles, skills, seniority line).
- **Search:** "Search settings", "Company careers pages", and the business types line. The types are the
  saved `business_types`, else `business_types_suggested`.
- **Your details:** "Your details for resumes".
- **Deep search:** `DeepSearchSettings`.
- **Connections:** the Connections card.

**Behaviour:**
- All tab panels stay mounted; inactive ones get the `hidden` attribute, so edits survive a tab switch.
- The Save bar is `sticky bottom-0`. It shows on any tab while the shared form differs from what was loaded
  (compare JSON). It is the only place with Save buttons; the old button row goes.
- **After an upload,** the bar also shows, with the text `Check what was read, then save.`, until the next
  successful Save. The upload reloads the form, so the form alone would show no change, while the page still
  asks you to save.
- `placesIncomplete` still disables both buttons.
- Notices stay at the top.

**PlacePicker:** values that are blank after trimming are never shown as chips, and are dropped from the
next value it emits.

- [ ] **Step 1: Write the failing tests.**
  - **Profile:**
    - `it("shows the CV tab first and keeps edits when switching tabs")`: add a skill, go to Search and
      back, and the skill is still there.
    - `it("shows the Save bar only after a change")`.
    - `it("shows the Save bar after an upload until you save")`: upload a file → `Check what was read, then save.`
      and `Save`. Save → the bar is gone.
    - `it("opens the tab named in the address")`: `/profile?tab=search`.
    - `it("lists the Google Maps business types with a link to Settings")`.
  - **SearchSettingsForm:**
    - `it("counts search words out of 20")`.
    - `it("refuses a 21st search word with a message")`.
  - **PlacePicker:** `it("does not show a blank saved place")`: value `["", "Timaru"]` → one chip.

- [ ] **Step 2: Run** `npx vitest run src/pages/Profile.test.tsx src/components/SearchSettingsForm.test.tsx src/components/PlacePicker.test.tsx`.
  Expected: FAIL.

- [ ] **Step 3: Implement.** Update existing Profile tests that click Save or read cards, so they open the
  right tab first.

- [ ] **Step 4: Run** `npx vitest run` (the search check's tests use `SearchSettingsForm` too) and
  `npx tsc -b`. Expected: all pass.

---

### Task 9: Pipeline, Settings, Agents, and the worker message

**Files:**
- Modify: `frontend/src/pages/Pipeline.tsx`, `Pipeline.test.tsx`, `Settings.tsx`, `Settings.test.tsx`,
  `Agents.tsx`, `Agents.test.tsx`
- Modify: `backend/app/workers/close_outside_places.py`, `backend/tests/integration/test_close_outside_places.py`

**Copy and behaviour:**
- **Pipeline number boxes.** Each box gets a link under its note:

| Box | Link text | Goes to |
|---|---|---|
| Found today | `See jobs` | `/jobs` |
| Shortlisted | `Open shortlist` | `/shortlist` |
| Ready to send | `Review resumes` | `/resumes` |
| Replies | `See replies` | `/activity?period=week&kind=replies` |

- **Pipeline sources:**
  - The "Where the last search looked" card becomes one line: `The last search read 64 jobs from 4 sources.`
    It uses `1 job` and `1 source` when singular, and the job count is the sum of `jobs` over
    `last_sources`.
  - A button `Show where it looked` / `Hide where it looked` (`aria-expanded`) opens today's card under it.
- **Pipeline board:**
  - Each column shows its first 5 cards, then a link `+ N more` (N = `column.count` − 5).
  - The links go to:
    - `shortlisted` → `/shortlist`
    - `resume_ready` → `/resumes`
    - `sent` and `followed_up` → `/outbox`
    - `replied` → `/activity?period=all&kind=replies`
- **Settings, Auto mode.** Under each field, while its value is out of range or empty:
  - Minimum score: `Use a score from 0 to 100.`
  - Jobs a day: `Use a number from 0 to 20.`
  - New employers a day: `Use a number from 1 to 10.`

  Each input gets `aria-invalid` and `aria-describedby` pointing at its message.
- **Agents:**
  - A card whose latest run is not `running` or `error` folds its steps behind a button
    `<N> steps · Show steps`, which becomes `Hide steps` (`aria-expanded`).
  - Running and failed cards show their steps, with no button.
  - Cards with no steps keep today's note.
- **Worker:**
  - with `--apply`: `Closed 1 open job` / `Closed <N> open jobs`
  - dry run: `1 open job would be closed` / `<N> open jobs would be closed`

- [ ] **Step 1: Write the failing tests.**
  - **Pipeline:**
    - `it("links each number box to its page")`
    - `it("folds where the last search looked into one line")`
    - `it("shows five cards per column and links the rest")`: 8 cards → 5 shown and `+ 3 more` →
      `/shortlist`
  - **Settings:**
    - `it("says why Save is greyed out")`: minimum score 120 → `Use a score from 0 to 100.`, and Save is
      disabled
  - **Agents:**
    - `it("folds the steps of an agent that is not running")`
    - `it("keeps a failed agent's steps open")`
  - **Worker:** `test_the_message_counts_one_job_as_singular`, using its existing harness with one
    matching job (the dry run and `--apply`).

- [ ] **Step 2: Run** the four frontend test files and
  `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_close_outside_places.py -q`.
  Expected: FAIL.

- [ ] **Step 3: Implement.**

- [ ] **Step 4: Run** `npx vitest run`, `npx tsc -b`, the worker test and `ruff check app tests`.
  Expected: all pass.

- [ ] **Step 5: Full check.**
  - Run the whole backend suite once: `timeout 900 .venv/Scripts/python -m pytest -q`. Expected: only
    the 10 baseline failures.
  - Run `npx vitest run`. Expected: all pass.
