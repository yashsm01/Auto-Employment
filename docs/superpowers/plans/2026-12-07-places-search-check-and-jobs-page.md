# Places, the Search Check and the Jobs Page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Job Finder keeps every job in the places you chose. "Run search now" first shows what the search will
use. A new Jobs page lists every stored job, with its reason, filters and pages.

**Architecture:**
- **Backend.**
  - A region→towns map (`core/nz_region_data.py`) and one place reader (`core/nz_places.locate`) decide where
    a job is.
  - `lead_service.place_problem` is the one rule for "is this job in your places". The search filter, closing
    jobs when places change, Google Maps employers and the Jobs page all use it.
  - New routes:
    - `GET /profile/places`
    - `PUT /profile/search`
    - `GET /runs/lead/plan`
    - `GET /applications`
    - `POST /applications/{id}/shortlist`
- **Frontend.** These pieces are new:
  - `PlacePicker` and `SearchSettingsForm`, used on the Profile page and in the search check
  - a `SearchCheck` panel on the Pipeline page
  - a `/jobs` page
  - a "Read N jobs: …" line on Activity

**Tech Stack:** FastAPI, psycopg3, Pydantic; React, React Query v5, React Router, Vitest, openapi-typescript.

**Spec:** both designs, which the user approved on 2026-12-07:
- `docs/superpowers/specs/2026-12-07-search-check-and-places-design.md`
- `docs/superpowers/specs/2026-12-07-jobs-list-design.md`

## Calls this plan makes (the designs leave them open)

- **The New Zealand check uses the last place in a location.** A location is in NZ if:
  - its text names New Zealand or NZ, or
  - its last part, after removing qualifiers, is a known NZ place (a chosen place you typed counts as known).

  The design said "every part", but that would drop "Unit 5, 23 Smith St, Penrose, Auckland". Every example in
  the design gives the same answer under both rules.
- **Which sources are not checked against NZ:** `trademe`, `nearby` and `example`. `example` is test data only.
  Every other source must pass the check.
- **A search's `dropped` counts get a seventh key, `outside_nz`.** The design listed six. India alerts would
  otherwise show as "outside your places".
- **The data split:**
  - the map is data only, in `core/nz_region_data.py`
  - the functions are in `core/nz_places.py`
- **The picker reads the regions from `GET /profile/places`,** so the map exists only in Python.
- **The search check gets the form's starting values from `GET /profile`.** `GET /runs/lead/plan` is only for the
  summary.
- **Tab counts on the Jobs page** apply every filter except status. The `sources` and `towns` options ignore all
  filters.
- **The Jobs page text search and score boxes apply on Enter or "Apply".** Dropdowns apply at once.
- **`POST /applications/{id}/shortlist` checks the status before the place.** An open job gets the "Only a
  turned-down…" message, even if it is outside NZ.

## Global Constraints

- **No database change:** no migration. Places stay in `profiles.regions` (`text[]`) as names.
- **Layers:**
  - SQL only in `repositories/`.
  - Routes call services.
  - `core/` imports nothing from `services/`, `repositories/` or `schemas/`.
- **What saved names mean** (design, "What a saved name means"):
  - A region name covers all of that region.
  - A town name covers that town and its suburbs.
  - Auckland, Wellington, Nelson and Gisborne mean the region. The town Wellington is saved as "Wellington City".
  - Any value starting with "Remote" means remote jobs in NZ.
  - A name not in the map is matched as plain text.
  - `[]` means all of New Zealand.
- **Searches use what was ticked, never the expanded towns.** That covers search words, Google Maps searches,
  Prep's start point and part 3's Maps searches.
- **Exact copy (the UI and the API messages):**
  - picker: `All of New Zealand`, `Only these places`, `Remote jobs in New Zealand`, `North Island`,
    `South Island`, `Your places`, `(region)`, `Add a place`, `1 of 9 towns`, `Choose at least one place, or choose All of New Zealand.`
  - search check:
    - title `Search with these settings?`
    - sub-text `The 7am search uses the same settings. Change them here and they are saved for it too.`
    - buttons `Cancel`, `Change settings`, `Search with these`, `Back`, `Save and search`
  - search check, Trade Me not connected: `Trade Me is not connected, so it is not searched.` with the link
    `Connect it in Settings` → `/settings`
  - problems:
    - `No search words: add job titles or skills to your CV, or type search words`
    - `No job sources are connected`
  - close notes: `Outside New Zealand`, `Outside your places`
  - Jobs page reasons:
    - `Outside New Zealand`
    - `Outside your places`
    - `Closed when it was outside your places`
    - `No skills in common with your CV`
    - `Scored N, below your shortlist score of M`
    - `Skipped by you`
    - `Closed after applying`
    - `Waiting for your decision`
    - `Closed by the app`
  - 409s:
    - `A job outside New Zealand can't be shortlisted.`
    - `Only a turned-down or skipped job can be shortlisted.`
  - Jobs page:
    - status tabs: `All`, `In play`, `Shortlisted`, `Turned down`, `Skipped by you`, `Closed after applying`
    - found: `Any time`, `Last 7 days`, `Last 30 days`
    - sort: `Newest first`, `Best score first`
    - paging: `Showing 26–50 of 172`, `Previous`, `Next`
    - buttons: `Shortlist anyway`, `Shortlisted`
    - empty states: `No jobs match these filters`, `Clear filters`, `No jobs found yet`
  - Activity: `Read 132 jobs: 130 already seen, 2 outside your places.`
- **The route and nav:** route `/jobs`, nav label `Jobs`, placed right after `Shortlist`. `/jobs/:id` stays the
  job detail page.
- **Paging:** the default page size is `25`, the maximum `100`, and pages start at `1`.
- **Times** are shown in `Pacific/Auckland`, `en-NZ` format.
- **Frontend types** come from an OpenAPI dump of `create_app().openapi()`:
  1. From `backend/`: `.venv/Scripts/python -c "import json; from app.main import create_app; print(json.dumps(create_app().openapi()))" > <scratchpad>/openapi.json`
  2. From `frontend/`: `npx openapi-typescript <scratchpad>/openapi.json -o src/types/api.ts`

  Never use `npm run gen:types`. Never call ports 8000 or 3010.
- **Tests:**
  - Run backend tests from `backend/`, in the foreground: `timeout 900 .venv/Scripts/python -m pytest …`.
  - Never run two pytest sessions at once.
  - The full-suite baseline is 10 date-dependent failures: 9 in `test_calls_flow.py` and 1 in
    `test_outbox_flow.py`.
  - Frontend, from `frontend/`: `npx vitest run <path>` and `npx tsc -b`.
- **Git:** no `git add`, commit, checkout, restore, reset, stash or clean. The user commits.
- **Formatting:** `ruff check` only. No formatter on files you did not create.
- **No emoji in the UI.** Words carry the meaning, and colour only reinforces it.
- **Privacy:** never read `backend/.env` or resume files. Use made-up data in tests.

## Review Focus

1. **"Only these places" with nothing ticked.** Saving it would store `[]`, which means all of New Zealand.
   Show `Choose at least one place, or choose All of New Zealand.` and disable both Save buttons. Tests in
   Task 5 (Profile) and Task 6 (panel).
2. **Old and typed places keep working.** Saved `Christchurch`, `Wellington`, `Remote NZ` and `Tokomaru Bay`
   each keep their meaning in the matcher and show correctly in the picker. Tests in Task 1 and Task 5.
3. **The search check save fails** (for example 422, more than 20 search words). The panel shows the error,
   stays open, and does **not** start a search. Test in Task 6.
4. **"Shortlist anyway" clicked twice, or a stale page.** The second POST gets 409 `Only a turned-down or
   skipped job can be shortlisted.`. The button is disabled while its request runs. Tests in Task 7 and Task 8.
5. **A page past the end** (for example `?page=9` after jobs left the filter). The API returns `items: []`
   with the true `total`. The page says `This page is past the end of the list.` with a `Go to page 1`
   button, never "No jobs found yet". Tests in Task 7 and Task 8.

---

### Task 1: The place map and the one place rule

**Files:**
- Create:
  - `backend/app/core/nz_region_data.py`
  - `backend/tests/unit/test_core/test_nz_places.py`
- Modify:
  - `backend/app/core/nz_places.py`
  - `backend/app/services/lead_service.py` (`place_in_regions`, `in_regions`, `NZ_ONLY_SOURCES`)
  - `backend/app/services/resume_service.py` (`_close_outside_areas` notes)
  - `backend/tests/integration/test_profile_api.py` (the expected note text)
  - `docs/FOLDER_STRUCTURE.md`: add `core/nz_region_data.py`
- Test: `backend/tests/unit/test_core/test_nz_places.py`. `backend/tests/unit/test_services/test_nz_locations.py`
  must keep passing unchanged.

**Interfaces:**
- **Produces in `core/nz_region_data.py`** (data only, no imports beyond `dataclasses` and `typing`):
  - `TownData(name: str, also: tuple[str, ...] = (), search_as: str | None = None)`, frozen dataclass.
    - `name` is the picker label and the saved value.
    - `also` lists the suburbs and other spellings that count as this town.
    - `search_as` is the Google Maps name when it differs.
  - `RegionData(name: str, island: Literal["North", "South"], main_town: str, towns: tuple[TownData, ...], also: tuple[str, ...] = ())`, frozen dataclass.
    - `towns` are the picker towns, main town first. `()` means the region can only be ticked whole.
    - `also` lists other spellings of the region and places that count for the region but are not picker towns.
  - `REGIONS: tuple[RegionData, ...]`: the 16, in the order of the table below.
- **Produces in `core/nz_places.py`:**
  - `fold_place(value: str) -> str`: unchanged.
  - `NZ_PLACES: frozenset[str]`: every folded name in the map (regions, towns, `also`).
  - `Pick(kind: Literal["region", "town", "remote", "custom"], saved: str, region: str | None, town: str | None)`,
    frozen dataclass.
  - `read_pick(saved: str) -> Pick`.
  - `Place(regions: frozenset[str], towns: frozenset[str], in_nz: bool)`, frozen dataclass. The names are
    `RegionData.name` and `TownData.name`.
  - `locate(location: str, region_field: str = "", known_places: Iterable[str] = ()) -> Place`.
  - `is_nz_location(location: str, chosen_places: Iterable[str] = ()) -> bool`: returns `locate(location, known_places=chosen_places).in_nz`.
    `providers/company/places.py` keeps calling it.
  - `mentions_nz_place` is deleted. Its callers move to `locate`.
- **Produces in `services/lead_service.py`:**
  - `UNCHECKED_SOURCES = frozenset({"trademe", "nearby", "example"})`: sources that are never checked against NZ.
  - `place_problem(location: str, region: str, title: str, source: str, regions: list[str]) -> Literal["outside_nz", "outside_places"] | None`.
  - `in_regions(location, region, title, source, regions) -> bool`: same signature, returns `place_problem(...) is None`.
  - `place_in_regions(place_text: str, regions: list[str], title: str = "") -> bool`: same signature, used for
    Google Maps addresses. It never applies the NZ check when places are chosen.

**The map.** The picker towns come from the design's table. The `also` names below are the minimum to include.
The builder may add well-known suburbs.

| Region (island) | Picker towns: `also` names | Region `also` |
|---|---|---|
| Northland (N) | Whangārei, Kerikeri, Kaitaia, Dargaville, Kaikohe | Paihia, Kawakawa, Russell, Ruakaka, Mangawhai |
| Auckland (N) | whole only | Auckland CBD, North Shore, Albany, Takapuna, Glenfield, Rosedale, Henderson, Waitākere, New Lynn, Avondale, Manukau, Manukau City, Māngere, Ōtāhuhu, East Tāmaki, Highbrook, Penrose, Ellerslie, Mount Wellington, Mt Wellington, Mount Eden, Mt Eden, Newmarket, Parnell, Ponsonby, Grey Lynn, Onehunga, Botany, Howick, Papakura, Pukekohe, Waiuku, Warkworth, Wellsford, Ōrewa, Silverdale, Whangaparāoa, Kumeū, Helensville, Waiheke Island |
| Waikato (N) | Hamilton; Cambridge; Te Awamutu; Taupō; Tokoroa; Matamata; Thames; Huntly | Ngāruawāhia, Morrinsville, Paeroa, Te Kūiti, Whitianga, Waihī, Putāruru, Raglan, Tūrangi, Ōtorohanga |
| Bay of Plenty (N) | Tauranga: Mount Maunganui, Pāpāmoa; Rotorua; Whakatāne; Te Puke; Katikati | Kawerau, Ōpōtiki, Murupara |
| Gisborne (N) | whole only | Tolaga Bay, Ruatōria |
| Hawke's Bay (N) | Napier: Taradale; Hastings: Flaxmere; Havelock North; Waipukurau; Wairoa | Hawkes Bay, Waipawa |
| Taranaki (N) | New Plymouth; Hāwera; Stratford | Inglewood, Waitara, Ōpunake, Eltham |
| Manawatū-Whanganui (N) | Palmerston North; Whanganui: Wanganui; Levin; Feilding; Dannevirke; Taihape | Manawatu, Manawatu-Whanganui, Marton, Ohakune, Foxton, Bulls, Pahiatua, Raetihi |
| Wellington (N) | Wellington City (`search_as` "Wellington"): Wellington, Te Aro, Thorndon, Johnsonville, Newtown, Kilbirnie, Karori, Miramar, Tawa; Lower Hutt: Petone, Naenae, Wainuiomata, Seaview, Hutt City; Upper Hutt: Trentham, Silverstream; Porirua: Paremata, Whitby, Titahi Bay; Kāpiti Coast: Kapiti, Paraparaumu, Waikanae, Ōtaki, Raumati; Wairarapa: Masterton, Carterton, Greytown, Featherston, Martinborough | |
| Tasman (S) | Richmond; Motueka; Tākaka | Māpua, Brightwater, Wakefield, Murchison |
| Nelson (S) | whole only | Stoke, Tāhunanui |
| Marlborough (S) | Blenheim; Picton | Renwick, Havelock |
| West Coast (S) | Greymouth; Westport; Hokitika | Reefton, Runanga, Franz Josef |
| Canterbury (S) | Christchurch: Christchurch Central, Riccarton, Hornby, Addington, Papanui, Sydenham, Wigram, Richmond, Sockburn, Linwood, St Albans, Burnside, Halswell, Lyttelton; Rolleston; Lincoln; Rangiora; Kaiapoi; Ashburton; Timaru; Kaikōura; Waimate | Temuka, Geraldine, Methven, Darfield, Oxford, Amberley, Hanmer Springs, Twizel, Fairlie, Leeston, Prebbleton, Woodend, Pegasus, Akaroa |
| Otago (S) | Dunedin: Mosgiel, Port Chalmers; Queenstown: Frankton, Arrowtown; Wānaka; Oamaru; Alexandra; Cromwell; Balclutha | Clyde, Milton, Ranfurly, Roxburgh |
| Southland (S) | Invercargill; Gore; Te Anau; Winton | Bluff, Riverton, Mataura, Lumsden, Otautau |

**Main towns:**

| Region | Main town |
|---|---|
| Auckland | Auckland |
| Gisborne | Gisborne |
| Nelson | Nelson |
| Wellington | Wellington City |
| every other region | its first picker town |

**How `locate` reads a location** (the design's rules 1–3, with the call above):

1. **Fold the text.** `in_nz` is true if the folded text contains the term `new zealand` or `nz`.
2. **Split into alternatives** on `/`, `;`, `|` and ` or `. Then split each alternative into parts on `,` and
   ` - `. `region_field`, split on `/`, is added as one last part, whose places are all of its names.
3. **Look each part up whole first.** If it isn't found, remove the qualifiers and look it up again. The
   qualifiers are:
   - a 4-digit postcode
   - the words `central`, `cbd`, `city`, `north`, `south`, `east` and `west`
   - the work styles `remote`, `hybrid`, `onsite` and `on-site`

   A part that starts with a digit is a street, and counts as neutral. So does a part left empty, and a part
   that is only `new zealand` or `nz`. A name from `known_places` is known, but has no region.
4. **`in_nz` is also true when the last part that isn't neutral is known.**
5. **`regions`** are the regions of the last known part. There are two or more when that name belongs to
   several regions (for example "Nelson / Tasman", or Richmond).
6. **`towns`**: for each of those regions, the first part that names a picker town of that region (or one of the
   town's `also` names).
7. **A bare `wellington` is Wellington City**, and so it is in the Wellington region.
8. **`Place` combines the alternatives:** it is the union of their regions and towns, and `in_nz` if any
   alternative is in NZ.

**`read_pick`**:
- `remote` if the folded value starts with `remote`.
- Otherwise `region` if it matches a region name or a region `also` spelling such as "Hawkes Bay" or "Manawatu".
  Regions win over towns, so "Wellington" is the region.
- Otherwise `town` if it matches a picker town name or one of its `also` names. `saved` keeps the user's text,
  and `town` is the picker name.
- Otherwise `custom`.

**`place_problem`**:
- **All of New Zealand** (`regions == []`):
  - `None` for `UNCHECKED_SOURCES`.
  - `"outside_nz"` for a blank location.
  - Otherwise `None` if `locate(location, region).in_nz`, else `"outside_nz"`.
- **Places chosen:**
  - A source not in `UNCHECKED_SOURCES` whose place fails `locate(location, region, known_places=<custom picks>).in_nz` → `"outside_nz"`.
  - Otherwise `None` if any pick matches, else `"outside_places"`.
- **A pick matches:**
  - region pick: its region is in `place.regions`
  - town pick: its town is in `place.towns`
  - custom pick: `contains_term(fold_place(f"{location} {region}"), fold_place(saved))`, as today
  - remote pick: `contains_term` of `remote` in the location or title, and either the source is unchecked or the
    place is in NZ

- [ ] **Step 1: Write the failing tests** in `test_nz_places.py`:

```python
from app.core.nz_places import NZ_PLACES, locate, read_pick
from app.core.nz_region_data import REGIONS
from app.services.lead_service import in_regions, place_problem

DESIGN_TABLE = [  # (location, source, region field, places, kept)
    ("2 Sefton Street East, Timaru Central, Timaru 7910, New Zealand", "ats", "", ["Canterbury"], True),
    ("2 Sefton Street East, Timaru Central, Timaru 7910, New Zealand", "ats", "", ["Christchurch"], False),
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
    assert in_regions(location, region, "Warehouse Operator", source, places) is kept
```

Also add these tests, with these assertions:
- `test_saved_names_keep_their_meaning`:

  | Call | Expected |
  |---|---|
  | `read_pick("Christchurch")` | `Pick("town", "Christchurch", "Canterbury", "Christchurch")` |
  | `read_pick("Wellington")` | kind `region`, region `Wellington` |
  | `read_pick("Wellington City")` | kind `town`, region `Wellington` |
  | `read_pick("Auckland")` | kind `region` |
  | `read_pick("Nelson")` | kind `region` |
  | `read_pick("Gisborne")` | kind `region` |
  | `read_pick("Remote NZ")` | kind `remote` |
  | `read_pick("Tokomaru Bay")` | kind `custom` |
  | `read_pick("taupo")` | kind `town`, town `Taupō` |
  | `read_pick("Hawkes Bay")` | kind `region`, region `Hawke's Bay` |

- `test_every_old_place_name_is_still_known`: every name in the old `NZ_PLACES` set gives
  `locate(name).in_nz is True`. Copy the old 70-name set from `nz_places.py` into the test as a literal before
  you replace it.
- `test_the_map_has_sixteen_regions_with_unique_town_names`:
  - `len(REGIONS) == 16`
  - no folded picker-town name appears in two regions
  - each `main_town` is that region's first picker town, or the region name for a whole-only region
  - Wellington's main town is `Wellington City`
  - Canterbury has 9 picker towns
- `test_a_location_names_the_town_and_region`:

  | Call | `regions` | `towns` |
  |---|---|---|
  | `locate("Lower Hutt, Wellington")` | `{"Wellington"}` | `{"Lower Hutt"}` |
  | `locate("Wellington")` | — | `{"Wellington City"}` |
  | `locate("Richmond, Christchurch")` | `{"Canterbury"}` | — |

- `test_place_problem_names_the_reason`:
  - `place_problem("Ponda, Goa", "", "", "gmail_alert", ["Auckland"]) == "outside_nz"`
  - `place_problem("Dunedin", "Otago", "", "trademe", ["Auckland"]) == "outside_places"`
  - `place_problem("Dunedin", "Otago", "", "trademe", ["Otago"]) is None`
- `test_a_typed_place_is_known_and_matched` (Review Focus 2):
  `in_regions("Tokomaru Bay", "", "x", "ats", ["Tokomaru Bay"]) is True`.

In `test_profile_api.py`, change `["Outside your areas"]` to `["Outside your places"]` in
`test_changing_areas_closes_outside_jobs`. Leave the line 353 fixture, which is old data, as it is.

- [ ] **Step 2: Run the tests and check that they fail**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/unit/test_core/test_nz_places.py -q`
Expected: FAIL (`ImportError` for `nz_region_data`).

- [ ] **Step 3: Write the map and the functions.**
  - `nz_region_data.py`: the table above.
  - `nz_places.py`: `locate`, `read_pick`, `Pick`, `Place`, `NZ_PLACES` built from the map, `is_nz_location` on top of
    `locate`, and delete `mentions_nz_place`.
  - `lead_service.py`: `UNCHECKED_SOURCES`, `place_problem`, and `in_regions` and `place_in_regions` on top of it.
  - `resume_service._close_outside_areas`: write the note `Outside New Zealand` for `"outside_nz"` and
    `Outside your places` for `"outside_places"`. Close a job when `place_problem` is not `None`.

- [ ] **Step 4: Run the place tests and the suites that use places**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/unit -q` then
`timeout 900 .venv/Scripts/python -m pytest tests/integration/test_profile_api.py tests/integration/test_prospecting.py tests/integration/test_search_sources.py -q`
Expected: all pass. `test_nz_locations.py` passes unchanged.

- [ ] **Step 5: Controller step, a check on real data (read-only).** Run the new `locate` over every distinct
  `(source, location, region)` stored in the jobs table. Record the result in the ledger:
  - every NZ location gets a region
  - no Indian location is `in_nz`
  - the Timaru rows are in Canterbury

  Fix the map before Task 2 if any row is wrong.

---

### Task 2: Searches use what you ticked

**Files:**
- Modify:
  - `backend/app/core/nz_places.py`
  - `backend/app/services/lead_service.py` (`build_queries`, a new `search_words`, `fetch_all`)
  - `backend/app/services/employer_service.py` (`_search_terms`)
  - `backend/app/graphs/prep/nodes/load_job.py` (`origin`)
  - `backend/tests/unit/test_services/test_lead_service.py` (`test_build_queries_combines_each_title_with_each_region`, `test_build_queries_adds_top_skills_after_titles_up_to_the_limit`)
  - `backend/tests/unit/test_services/test_nz_locations.py` (`test_many_towns_do_not_crowd_out_job_titles`)
- Create: `backend/tests/unit/test_services/test_place_searches.py`

**Interfaces:**
- Consumes (Task 1): `read_pick`, `REGIONS`, `TownData.search_as`, `RegionData.main_town`.
- **Produces in `core/nz_places.py`:**
  - `search_place(saved: str) -> str | None`. It returns:

    | Pick | Returns |
    |---|---|
    | a region | the region name |
    | a town | `search_as` or the town name |
    | a custom place | the saved text, trimmed |
    | remote | `None` |

  - `origin_town(saved: list[str]) -> str | None`. It returns the first town or custom pick in saved order, as
    `search_place` gives it. If there is none, the main town of the first region pick, also through
    `search_place`. Otherwise `None`.
- **Produces in `services/lead_service.py`:**
  - `build_queries(resume, prefs, limit=DEFAULT_QUERY_LIMIT) -> list[str]`:
    - saved search queries `[:limit]` if any
    - otherwise the titles, then the skill names, de-duplicated case-insensitively keeping the first spelling,
      `[:limit]`
    - it never adds a place
  - `search_words(queries: Iterable[str], regions: list[str]) -> list[str]`: `keywords_for(query, regions)` for
    each query, de-duplicated case-insensitively keeping the first. `fetch_all` uses it in place of its own
    keyword loop.

- [ ] **Step 1: Write the failing tests**

```python
def test_searches_use_titles_then_skills_without_places():
    resume = make_resume(titles=["Python Developer", "Backend Developer"],
                         skills=[SkillEntry(name="Python"), SkillEntry(name="FastAPI")])
    prefs = make_prefs(regions=["Auckland", "Wellington"])
    assert build_queries(resume, prefs) == ["Python Developer", "Backend Developer", "Python", "FastAPI"]
    assert build_queries(resume, prefs, limit=3) == ["Python Developer", "Backend Developer", "Python"]

def test_search_words_remove_a_trailing_place_and_repeats():
    assert search_words(["Python Developer Auckland", "python developer", "Data Engineer"], ["Auckland"]) == [
        "Python Developer", "Data Engineer"]

def test_maps_searches_go_one_per_ticked_place():
    prefs = make_prefs(regions=["Canterbury", "Wellington City", "Remote NZ", "Tokomaru Bay"])
    assert discovery_queries(make_resume(), prefs, date(2026, 12, 7), 10, ["cafes"]) == [
        "cafes in Canterbury", "cafes in Wellington", "cafes in Tokomaru Bay"]

@pytest.mark.parametrize(("saved", "origin"), [
    (["Remote NZ", "Canterbury", "Christchurch"], "Christchurch"),
    (["Canterbury", "Otago"], "Christchurch"),
    (["Wellington City"], "Wellington"),
    (["Wellington"], "Wellington"),
    (["Tokomaru Bay"], "Tokomaru Bay"),
    (["Remote NZ"], None),
    ([], None),
])
def test_prep_starts_from_the_first_town(saved, origin):
    assert origin_town(saved) == origin
```

Rewrite the three existing tests named under Files to the new rule:
- the two `test_lead_service.py` tests expect titles then skills, with no place
- `test_many_towns_do_not_crowd_out_job_titles` asserts that `build_queries` with the six towns and
  `skills=[]` equals the three titles

Make the Prep origin test check that `load_job` returns `origin == origin_town(regions)`.
Use an existing prep-graph test with regions `["Remote NZ", "Christchurch"]` and expect `"Christchurch"`.

- [ ] **Step 2: Run the tests and check that they fail**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/unit/test_services/test_place_searches.py tests/unit/test_services/test_lead_service.py -q`
Expected: FAIL.

- [ ] **Step 3: Write the code.** `search_place`, `origin_town`, `build_queries`, `search_words`, `fetch_all` using
  `search_words`, `_search_terms` using `search_place` (with `["New Zealand"]` when the list is empty), and
  `load_job` using `origin_town`.

- [ ] **Step 4: Run the tests**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/unit tests/integration/test_lead_graph.py tests/integration/test_prospecting.py tests/integration/test_prep_graph.py -q`
Expected: PASS.

---

### Task 3: What a search dropped, shown on Activity

**Files:**
- Modify:
  - `backend/app/services/lead_service.py` (`drop_reason`, `is_wanted`, `CleanResult`, `clean`)
  - `backend/app/graphs/lead/nodes/dedupe.py`
  - `backend/app/graphs/lead/state.py`
  - `backend/app/graphs/runner.py` (`_summarise`)
  - `backend/app/schemas/activity.py`
  - `backend/app/services/activity_service.py` (`_search_item`)
  - `frontend/src/pages/Activity.tsx`
  - `frontend/src/types/api.ts` (regenerated)
- Test:
  - `backend/tests/unit/test_services/test_lead_service.py`
  - `backend/tests/integration/test_activity.py`
  - `backend/tests/integration/test_lead_graph.py`
  - `frontend/src/pages/Activity.test.tsx`

**Interfaces:**
- Consumes (Task 1): `place_problem`.
- **Produces in `services/lead_service.py`:**
  - `DROP_KEYS = ("already_seen", "repeat", "closed", "avoided_title", "low_pay", "outside_nz", "wrong_region")`.
  - `drop_reason(job: JobDraft, prefs: SearchPreferences, now: datetime) -> str | None`. It checks in this order
    and returns the first that applies:
    1. `"closed"` (`closes_at <= now`)
    2. `"avoided_title"`
    3. `"low_pay"`
    4. `"outside_nz"` / `"wrong_region"`, from `place_problem`'s `"outside_nz"` / `"outside_places"`
  - `is_wanted` returns `drop_reason(...) is None`.
  - `CleanResult(jobs: list[JobDraft], dropped: dict[str, int])`, a dataclass.
  - `clean(conn, jobs, prefs, now) -> CleanResult`. Unwanted jobs are counted first by `drop_reason`. Then
    repeats within the run are counted as `repeat`, then stored ones as `already_seen`. `dropped` has every
    `DROP_KEYS` key, in that order, with zeros. Update every other caller of `clean`.
- `LeadState.dropped: dict[str, int]`. The `dedupe` node returns `{"clean_jobs": result.jobs, "dropped": result.dropped}`.
- The lead run output gains `"dropped"`, from `_summarise`. It is `{}` when missing.
- `ActivityItem` gains `fetched: int | None = None` and `dropped: dict[str, int] = {}`. `_search_item` fills them
  from the output:
  - `fetched` through `_count`
  - `dropped` keeps only `DROP_KEYS` whose value `_count`s to an `int`
- **Produces in `Activity.tsx`:** `searchReadLine(item: ActivityItem): string | null`. It is exported for
  tests and shown under a search item.
  - It returns `null` when `fetched` is `null`.
  - Otherwise it is `Read {n} {job|jobs}`, then `: ` and the non-zero parts joined with `, `, then `.`.
  - The parts, in `DROP_KEYS` order:
    - `N already seen`
    - `N repeats` (`1 repeat`)
    - `N past their closing date`
    - `N with a title you avoid`
    - `N paying too little`
    - `N outside New Zealand`
    - `N outside your places`

- [ ] **Step 1: Write the failing tests**

```python
def test_clean_counts_why_each_job_was_dropped(conn):  # integration, in test_lead_graph.py or a new test
    # 1 past closing date, 1 avoided title ("senior"), 1 low pay, 1 Goa alert, 1 Dunedin Trade Me job
    # (places ["Auckland"]), 2 copies of one new Auckland job, 1 job already stored
    result = lead_service.clean(conn, jobs, make_prefs(regions=["Auckland"], salary_min=60000), NOW)
    assert [job.external_id for job in result.jobs] == ["new"]
    assert result.dropped == {"already_seen": 1, "repeat": 1, "closed": 1, "avoided_title": 1,
                              "low_pay": 1, "outside_nz": 1, "wrong_region": 1}
    assert list(result.dropped) == list(DROP_KEYS)
```

- In `test_lead_graph.py`, add a run whose output has `dropped`, with all seven keys.
- In `test_activity.py`:
  - a search run with output `{"fetched": 132, "dropped": {"already_seen": 130, "wrong_region": 2, "bogus": 5, "low_pay": "x"}}`
    gives `fetched == 132` and `dropped == {"already_seen": 130, "wrong_region": 2}`
  - a run with no `fetched` gives `None`
- In `Activity.test.tsx`:
  - `searchReadLine` gives `Read 132 jobs: 130 already seen, 2 outside your places.`
  - `Read 1 job.` when nothing is dropped
  - `null` when `fetched` is `null`
  - the line renders under a search item

- [ ] **Step 2: Run the tests and check that they fail**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_activity.py tests/integration/test_lead_graph.py -q`, and from `frontend/`: `npx vitest run src/pages/Activity.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Write the code.** Then regenerate `frontend/src/types/api.ts` (Global Constraints) and render the
  line.

- [ ] **Step 4: Run the tests**

Run: the Step 2 commands, then `timeout 900 .venv/Scripts/python -m pytest tests/unit -q`, and from `frontend/`: `npx tsc -b`
Expected: PASS.

---

### Task 4: The places list, saving search settings, and the search plan (backend)

**Files:**
- Create:
  - `backend/app/schemas/search_plan.py`
  - `backend/app/services/search_plan_service.py`
  - `backend/tests/integration/test_search_plan_api.py`
- Modify:
  - `backend/app/schemas/resume.py` (`SearchSettingsUpdate`, `PlaceRegion`)
  - `backend/app/repositories/profiles_repo.py` (`update_search_settings`)
  - `backend/app/services/resume_service.py` (`update_search`, `place_regions`)
  - `backend/app/services/employer_service.py` (`maps_searches_left`)
  - `backend/app/api/profile.py`
  - `backend/app/api/runs.py`
  - `frontend/src/types/api.ts` (regenerated)
  - `docs/FOLDER_STRUCTURE.md`
- Test:
  - `backend/tests/integration/test_search_plan_api.py`
  - `backend/tests/integration/test_profile_api.py`

**Interfaces:**
- Consumes:
  - Task 1: `REGIONS`, `read_pick`
  - Task 2: `build_queries`, `search_words`
  - `resume_service.connections(settings)`, `profiles_repo.load_boards`, `profiles_repo.has_example_resume`
  - `employer_service.employers_to_check`, `lead_service.load_context`
- **Produces:**
  - `SearchSettingsUpdate(BaseModel)`. Its fields are copied from `ProfileUpdate`, with the same validation:
    - `search_queries: list[str] = Field(max_length=20)`
    - `regions: list[str]`
    - `work_rights: WorkRights | None`
    - `salary_min: int | None = Field(ge=0)`
    - `avoid_keywords: list[str]`
    - `shortlist_threshold: int = Field(ge=0, le=100)`
  - `profiles_repo.update_search_settings(conn, profile_id, body: SearchSettingsUpdate) -> None`. It updates
    only those six columns.
  - `resume_service.update_search(conn, profile_id, body: SearchSettingsUpdate, now: datetime | None = None) -> ProfileChanges`.
    It runs the same steps as `update`: before-values, save, `_close_outside_areas` and `_reopen_by_score`, in
    one transaction. Share the code; do not copy it.
  - `PUT /profile/search` (body `SearchSettingsUpdate`) returns a `ProfileView` with `closed_outside_areas` and
    `reopened` set, like `PUT /profile`.
  - `PlaceRegion(BaseModel)`:
    - `name: str`
    - `island: Literal["North", "South"]`
    - `towns: list[str]`
    - `hint: str`: the first three of `towns` (or of the region's `also` when `towns` is empty), joined with
      `, ` and followed by `…`
  - `resume_service.place_regions() -> list[PlaceRegion]`, and `GET /profile/places -> list[PlaceRegion]`, in
    `REGIONS` order.
  - `employer_service.maps_searches_left(conn, profile_id, today: date, daily_limit: int) -> int`. It reads
    `places_usage` without the lock and returns `max(daily_limit - used_today, 0)`.
  - In `schemas/search_plan.py`:
    - `PlanSource(BaseModel)`:
      - `key: Literal["boards", "trademe", "gmail", "employer_sites", "maps", "examples"]`
      - `label: str`
      - `state: Literal["ready", "not_connected", "off"]`
      - `detail: str | None = None`
    - `SearchPlan(BaseModel)`:
      - `cv_name: str`
      - `search_words: list[str]`
      - `words_from: Literal["saved", "cv"]`
      - `place_labels: list[str]`
      - `salary_min: int | None`
      - `avoid_keywords: list[str]`
      - `shortlist_threshold: int`
      - `sources: list[PlanSource]`
      - `problems: list[str]`
  - `search_plan_service.plan(conn, profile_id, settings, today: date) -> SearchPlan`, and
    `GET /runs/lead/plan -> SearchPlan` (NZ `today`). It makes no network calls and writes nothing.

**What `plan` returns:**
- `cv_name`: the current CV's file name, or `Example CV`. This is the same rule as the frontend's `cvName`; use
  `get_view(...).filename`.
- `search_words`: `search_words(build_queries(resume, prefs), prefs.regions)`. `words_from` is `saved` when the
  CV has saved search queries.
- `place_labels`, in saved order:

  | Saved value | Label |
  |---|---|
  | a region | `"{name} (region)"` |
  | a town | its picker name |
  | remote | `Remote jobs in New Zealand` |
  | custom | as saved |
  | `[]` | `["All of New Zealand"]` |

- `sources`, in this order:

  | `key` | `label` | `ready` (detail) | otherwise |
  |---|---|---|---|
  | `boards` | `Company job boards` | at least one board (`N board(s)`) | `off`, `None added` |
  | `trademe` | `Trade Me` | connected | `not_connected`, `Connect it in Settings` |
  | `gmail` | `Gmail job alerts` | Gmail and Claude connected | `not_connected`: `Connect it in Settings`, or `Reading alert emails needs a Claude key` when only Claude is missing |
  | `employer_sites` | `Employer websites` | `employers_to_check` is not empty (`N employer website(s)`) | `off`, `No employer websites saved yet` |
  | `maps` | `Google Maps employers` | connected (`{left} of {limit} searches left today`, using `max_nearby_searches_per_day`) | `not_connected`, `Connect it in Settings` |

  Add `("examples", "Example jobs", "ready", "Shown until you connect a job source")` only when the profile uses
  the example CV and none of the first four is ready.
- `problems`:
  - `No search words: add job titles or skills to your CV, or type search words` when `search_words` is empty
  - `No job sources are connected` when no source is `ready`

- [ ] **Step 1: Write the failing tests** in `test_search_plan_api.py`. Reuse `test_profile_api.py`'s `client`
  fixture shape: `Settings(database_url=…, upload_dir=tmp_path, _env_file=None)`, so nothing is connected.
  - `test_places_list_has_sixteen_regions`:
    - `GET /profile/places` gives 16 items, the first is `Northland`
    - Canterbury has 9 towns and a hint starting `Christchurch, Rolleston, Lincoln`
    - Auckland has `towns == []`
  - `test_saving_search_settings_keeps_the_cv`:
    - read `GET /profile`, then `PUT /profile/search` with `regions=["Canterbury"]`, `search_queries=["forklift driver"]`
    - `titles`, `skills` and `boards` are unchanged
    - `regions == ["Canterbury"]`
  - `test_saving_search_settings_closes_jobs_outside_the_new_places`: reuse `_track` from
    `test_profile_api.py` (copy it). Save `["Auckland"]`, track an Auckland and a Dunedin Trade Me job, save
    `["Otago"]`. Expect `closed_outside_areas == 1`, and the note `Outside your places` on the Auckland one.
  - `test_saving_search_settings_rejects_too_many_words`: 21 `search_queries` gives 422.
  - `test_plan_for_the_example_profile` (Review Focus, example profile):
    - `words_from == "cv"` and `search_words` non-empty
    - `place_labels` match the example profile's saved regions under the rules above
    - Trade Me and Gmail are `not_connected` with detail `Connect it in Settings`
    - `examples` is `ready`
    - `problems == []`
  - `test_plan_labels_places`: after `PUT /profile/search` with `["Canterbury", "Christchurch", "Remote NZ", "Tokomaru Bay"]`,
    `place_labels == ["Canterbury (region)", "Christchurch", "Remote jobs in New Zealand", "Tokomaru Bay"]`.
    With `[]` it is `["All of New Zealand"]`.
  - `test_plan_reports_missing_search_words`: set the CV's `titles` and `skills` and the saved `search_queries`
    to empty with `PUT /profile`. `problems` then contains the exact no-search-words message.
  - `test_plan_writes_nothing`: the `graph_runs` and `places_usage` data are unchanged after `GET /runs/lead/plan`.

- [ ] **Step 2: Run the tests and check that they fail**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_search_plan_api.py -q`
Expected: FAIL (404s).

- [ ] **Step 3: Write the code.** Then regenerate `frontend/src/types/api.ts`.

- [ ] **Step 4: Run the tests**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_search_plan_api.py tests/integration/test_profile_api.py -q`, and from `frontend/`: `npx tsc -b`
Expected: PASS.

---

### Task 5: The place picker and the search settings form (Profile page)

**Files:**
- Create:
  - `frontend/src/components/PlacePicker.tsx`
  - `frontend/src/components/PlacePicker.test.tsx`
  - `frontend/src/components/SearchSettingsForm.tsx`
- Modify:
  - `frontend/src/api/profile.ts`
  - `frontend/src/hooks/useProfile.ts`
  - `frontend/src/pages/Profile.tsx`
  - `frontend/src/pages/Profile.test.tsx`
  - `docs/FOLDER_STRUCTURE.md`
- Test: `PlacePicker.test.tsx`, `Profile.test.tsx` (use `mockApi` and `renderPage` from `src/test/utils`).

**Interfaces:**
- Consumes (Task 4): `GET /profile/places`, the `PlaceRegion` and `SearchSettingsUpdate` types, and
  `PUT /profile/search`.
- **Produces:**
  - `api/profile.ts`:
    - `type PlaceRegion`, `type SearchSettingsUpdate` (from `types/api.ts`)
    - `getPlaceRegions(): Promise<PlaceRegion[]>`
    - `saveSearchSettings(body: SearchSettingsUpdate): Promise<ProfileView>`
  - `hooks/useProfile.ts`:
    - `usePlaceRegions()`: query key `["place-regions"]`, `staleTime: Infinity`
    - `useSaveSearchSettings()`: invalidates `["profile"]`, `["search-plan"]`, `["pipeline"]` and `["shortlist"]`
  - `components/PlacePicker.tsx`:

    ```ts
    export default function PlacePicker(props: {
      value: string[];
      onChange: (next: string[]) => void;
      onlyThese: boolean;
      onOnlyTheseChange: (onlyThese: boolean) => void;
    })
    ```

  - `components/SearchSettingsForm.tsx`:

    ```ts
    export type SearchSettings = SearchSettingsUpdate;
    export const placesIncomplete = (value: SearchSettings, onlyThese: boolean) => onlyThese && value.regions.length === 0;
    export default function SearchSettingsForm(props: {
      value: SearchSettings;
      onChange: (next: SearchSettings) => void;
      onlyThese: boolean;
      onOnlyTheseChange: (onlyThese: boolean) => void;
    })
    ```

    - The fields are search words, `PlacePicker`, work rights, lowest salary, the shortlist score and words to
      avoid.
    - The labels are today's: `Work rights`, `Lowest salary (NZ$ a year)`, `Shortlist when score is at least N`,
      `Words to avoid in job titles`.
    - The search words help line becomes `Leave this empty to build searches from your CV's job titles and skills.`

**Picker behaviour** (see the mockup `search-check-and-regions.html`):
- **Two radios: `All of New Zealand` and `Only these places`.**
  - With `All of New Zealand`, the region list is hidden. Choosing it calls `onChange([])` and
    `onOnlyTheseChange(false)`.
  - With `Only these places` you see:
    - a `Remote jobs in New Zealand` check box (adds or removes `Remote NZ`; any value starting with `remote`
      ticks it)
    - the regions under `North Island` and `South Island` headings
- **Region rows.** Each row has:
  - a check box labelled with the region name
  - the hint
  - for regions with towns, a button `Show towns in {Region}` / `Hide towns in {Region}` that toggles the town
    check boxes
- **Ticking a region** removes any of its towns from `value` and adds the region name.
- **Unticking one town of a ticked region** replaces the region with its other picker towns.
- **With some towns ticked and the region not ticked**, the row shows `{k} of {n} towns`.
- **Names are compared folded:** lower case, NFKD, accents removed, `’`→`'`, spaces collapsed. So a saved
  `Christchurch` ticks Canterbury's Christchurch, and a saved `taupo` ticks Taupō.
- **`Your places`** shows every value as a chip. A region gets ` (region)` after it, remote shows as
  `Remote jobs in New Zealand`. Each chip has a remove button.
- **A text box and an `Add a place` button.** A value that matches a region or town, folded, adds the picker
  name. Otherwise it adds the trimmed text as typed. Empty text does nothing.
- **When `onlyThese` is on and `value` is empty**, show `Choose at least one place, or choose All of New Zealand.`.

**Profile page:**
- The old "Search queries" card and "Preferences" card become one card `Search settings` holding
  `SearchSettingsForm`.
- `onlyThese` starts as `profile.regions.length > 0`.
- **Save** and **Save and search** are disabled while `placesIncomplete`.
- Remove the old `REGIONS` and `PLACE_SUGGESTIONS` constants.

- [ ] **Step 1: Write the failing tests** in `PlacePicker.test.tsx`. Render inside a small stateful wrapper, and
  mock `/profile/places` with Canterbury (9 towns), Wellington (6 towns) and Auckland (no towns). Tests:
  - `starts on All of New Zealand when nothing is saved`: the `All of New Zealand` radio is checked and no region
    check boxes show.
  - `ticking a region saves the whole region`: tick Canterbury. The value is `["Canterbury"]` and the chip reads
    `Canterbury (region)`.
  - `ticking one town saves only that town`: open Canterbury and tick `Timaru`. The value is `["Timaru"]` and the
    row says `1 of 9 towns`.
  - `unticking a town of a ticked region keeps the other towns`: start with `["Wellington"]`, open Wellington and
    untick `Wairarapa`. The value is the other five Wellington towns.
  - `saved names tick the right boxes`:
    - `["Christchurch", "Wellington", "Remote NZ", "Tokomaru Bay"]` ticks Canterbury's Christchurch,
      Wellington (region) and Remote
    - the chips are `Christchurch`, `Wellington (region)`, `Remote jobs in New Zealand`, `Tokomaru Bay`
  - `adding a typed place uses the picker name when it matches`: typing `timaru` adds `Timaru`, and `Tokomaru Bay`
    adds `Tokomaru Bay`.
  - `only these places with nothing ticked warns`: choose `Only these places` with `[]`. The warning text shows.

  In `Profile.test.tsx`:
  - Update the tests that used the old region check boxes to the picker. The saved body still has `regions`.
  - Add `save buttons are disabled when only these places has nothing ticked` (Review Focus 1).
  - Add `old saved places show in the picker` (Review Focus 2): `["Christchurch", "Wellington"]` gives the chips
    `Christchurch` and `Wellington (region)`.

- [ ] **Step 2: Run the tests and check that they fail**

Run, from `frontend/`: `npx vitest run src/components/PlacePicker.test.tsx src/pages/Profile.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Write the code** (api, hooks, `PlacePicker`, `SearchSettingsForm`, Profile changes).

- [ ] **Step 4: Run the tests**

Run, from `frontend/`: `npx vitest run src/components/PlacePicker.test.tsx src/pages/Profile.test.tsx` then `npx tsc -b`
Expected: PASS.

---

### Task 6: The search check on the Pipeline page

**Files:**
- Create:
  - `frontend/src/components/SearchCheck.tsx`
  - `frontend/src/components/SearchCheck.test.tsx`
- Modify:
  - `frontend/src/api/runs.ts`
  - `frontend/src/hooks/usePipeline.ts`
  - `frontend/src/pages/Pipeline.tsx`
  - `frontend/src/pages/Pipeline.test.tsx`
  - `docs/FOLDER_STRUCTURE.md`

**Interfaces:**
- Consumes:
  - Task 4: `GET /runs/lead/plan` and the `SearchPlan` type
  - Task 5: `SearchSettingsForm`, `placesIncomplete`, `useSaveSearchSettings`, `useProfile`
- **Produces:**
  - `api/runs.ts`:
    - `type SearchPlan`
    - `getSearchPlan(): Promise<SearchPlan>`
    - `savedNote(view: ProfileView): string`. It is `Saved.`, then ` {n} open job(s) outside your places
      was/were closed.` when `closed_outside_areas > 0`, then ` {n} job(s) reopened by your new shortlist
      score.` when `reopened > 0`.
  - `hooks/usePipeline.ts`: `useSearchPlan()`, with query key `["search-plan"]` and `staleTime: 0`.
  - `components/SearchCheck.tsx`:

    ```ts
    export default function SearchCheck(props: {
      onClose: () => void;
      onSearch: (savedNote?: string) => void;
      searching: boolean;
    })
    ```

    It is rendered only while open.

**Panel behaviour** (see the mockup):
- **The dialog.** `role="dialog"`, `aria-modal="true"`, labelled by its heading `Search with these settings?`.
  Escape calls `onClose`, and focus moves into the dialog when it opens.
- **The summary view:**
  - the sub-text from the Global Constraints
  - `CV`
  - `Search words`, as chips with a note: `built from your CV's titles and skills` for `cv`, or `your saved
    search words` for `saved`
  - `Places`, from `place_labels`
  - `Filters`: `Pay at least $55,000 · avoid "senior", "manager" · shortlist from score 70`. Leave out the pay
    part when there is no salary, and the avoid part when there are no words.
  - `Where it looks`: one line per source.
    - For `ready`: label and detail.
    - For Trade Me `not_connected`: `Trade Me is not connected, so it is not searched.` with the link
      `Connect it in Settings` to `/settings`.
    - For any other `not_connected` or `off`: label, then ` · `, then the detail.
  - `problems`, shown as an error notice.
  - The buttons `Cancel`, `Change settings` and `Search with these`.
- **`Search with these`** is disabled while the plan loads, when `problems` is not empty, or while `searching`.
  Clicking it calls `onSearch()`.
- **If the plan fails to load**, show its error. `Cancel` still works.
- **The edit view.** `Change settings` shows `SearchSettingsForm`, started from `GET /profile`, with `Back` and
  `Save and search`.
  - `Save and search` is disabled while saving or while `placesIncomplete`.
  - On success it calls `onSearch(savedNote(view))`.
  - On error it shows the error in the panel, stays open and does not call `onSearch`.
- **Pipeline:**
  - `Run search now` opens the panel. It stays disabled with `Searching…` while a run is going.
  - `onSearch(note)` closes the panel, shows `note` (if any) as a success notice, and calls `run.mutate()`.
  - Today's run outcome notices stay as they are.

- [ ] **Step 1: Write the failing tests** in `SearchCheck.test.tsx`:
  - `shows what the search will use`: the search words chips, `Canterbury (region)`, the filters line, and the
    Trade Me sentence with a link to `/settings`.
  - `search with these starts the search`: `onSearch` is called with no argument.
  - `problems block the search`: a plan with `problems: ["No job sources are connected"]` disables
    `Search with these` and shows the text.
  - `change settings saves then searches`:
    - edit the places, then `Save and search`
    - the `PUT /profile/search` body has the new `regions` and the other five fields from the profile
    - `onSearch` is called with `Saved. 2 open jobs outside your places were closed.`
  - `a failed save does not search` (Review Focus 3): `PUT` answers 422 `search_queries: too many`. The error
    shows, the dialog stays open, and `onSearch` is not called.
  - `only these places with nothing ticked blocks saving` (Review Focus 1).
  - `escape closes`.

  In `Pipeline.test.tsx`:
  - Change the tests that clicked `Run search now` so they now confirm with `Search with these` before the
    `POST /runs/lead` assertions.
  - Add `run search now asks first`: clicking it does not post until `Search with these` is clicked.

- [ ] **Step 2: Run the tests and check that they fail**

Run, from `frontend/`: `npx vitest run src/components/SearchCheck.test.tsx src/pages/Pipeline.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Write the code.**

- [ ] **Step 4: Run the tests**

Run, from `frontend/`: `npx vitest run` (the whole suite) then `npx tsc -b`
Expected: PASS.

---

### Task 7: The jobs list API

**Files:**
- Create:
  - `backend/app/schemas/jobs_list.py`
  - `backend/tests/integration/test_jobs_list.py`
- Modify:
  - `backend/app/repositories/applications_repo.py` (`job_list`, `job_filter_options`, `shortlist_check`)
  - `backend/app/services/application_service.py` (`job_list`, `shortlist_anyway`)
  - `backend/app/api/applications.py`
  - `frontend/src/types/api.ts` (regenerated)
  - `docs/FOLDER_STRUCTURE.md`

**Interfaces:**
- Consumes: Task 1's `place_problem`; `application_service.source_label`, `SOURCE_LABELS`, `_STATUS_META`,
  `_city`; `safe_url`; the profile's regions and `shortlist_threshold`.
- **Produces in `schemas/jobs_list.py`:**
  - `StatusFilter = Literal["all", "in_play", "shortlisted", "turned_down", "skipped", "closed_after_applying"]`
  - `StatusGroup = Literal["in_play", "shortlisted", "turned_down", "skipped", "closed_after_applying"]`
  - `JobFilters(BaseModel)`:
    - `status: StatusFilter = "all"`
    - `min_score: int | None`, `max_score: int | None`
    - `source: str | None`, `town: str | None`
    - `found_within_days: Literal[7, 30] | None`
    - `q: str | None`
    - `sort: Literal["newest", "score"] = "newest"`
  - `JobRow(BaseModel)`:
    - `id: UUID`, `title: str`, `company: str`, `town: str`
    - `score: int | None`
    - `source: str`, `source_label: str`
    - `url: str | None`
    - `found_at: datetime`
    - `group: StatusGroup`, `status: str`, `reason: str`
    - `can_shortlist: bool`
  - `FilterOption(BaseModel)`: `value: str`, `label: str`
  - `StatusCounts(BaseModel)`: `all`, `in_play`, `shortlisted`, `turned_down`, `skipped`,
    `closed_after_applying`, all `int`
  - `JobList(BaseModel)`:
    - `items: list[JobRow]`
    - `total: int`, `page: int`, `page_size: int`
    - `counts: StatusCounts`
    - `sources: list[FilterOption]`, `towns: list[str]`
  - `ShortlistAnyway(BaseModel)`: `id: UUID`, `status: Literal["shortlisted"]`
- **Routes:**
  - `GET /applications`. Each `JobFilters` field is a query parameter. `min_score` and `max_score` are
    `Query(ge=0, le=100)`, `q` is `Query(max_length=100)`, `page` is `Query(1, ge=1)` and `page_size` is
    `Query(25, ge=1, le=100)`. It returns `JobList`.
  - `POST /applications/{application_id}/shortlist` returns `ShortlistAnyway`. It answers 404
    `Application not found`, or 409 with the two exact messages.
- **Repo:**
  - `job_list(conn, profile_id, filters: JobFilters, page: int, page_size: int) -> tuple[list[dict], int, dict[str, int]]`
    returns the rows, the total, and the counts per group. The counts use every filter except status.
  - `job_filter_options(conn, profile_id) -> tuple[list[str], list[str]]` returns the distinct source keys and
    towns over all the profile's applications, sorted.
  - `shortlist_check(conn, profile_id, application_id) -> dict | None` returns the row
    `for update of a`, with `status`, `applied_at`, `company_id`, and the job's `location`, `region`, `title` and
    `source`.

**Rules:**
- **Groups, in SQL.** `skipped` means a `feedback` row with `action = 'skip'` exists.

  | Group | Rule |
  |---|---|
  | `in_play` | `status <> 'closed'` |
  | `shortlisted` | `status = 'shortlisted'` |
  | `turned_down` | `closed`, `applied_at is null`, not skipped |
  | `skipped` | `closed`, `applied_at is null`, skipped |
  | `closed_after_applying` | `closed`, `applied_at is not null` |

  A row's `group` is `shortlisted` for shortlisted jobs, otherwise the one that matches.
- **Town in SQL** matches `_city`:
  - `Remote` when the location contains the word remote (case-insensitive)
  - otherwise the trimmed region
  - otherwise the first comma part of the location
  - otherwise `New Zealand`

  `town` filters on this expression.
- **The `q` filter** is case-insensitive `ilike` on the title or company name, with `%`, `_` and `\` escaped.
- **`found_within_days`** filters `a.created_at >= now() - interval`. `found_at` is `a.created_at`.
- **Sorting:**
  - `newest`: `a.created_at desc, a.id`
  - `score`: `a.score desc nulls last, a.created_at desc, a.id`
- **Reasons:**
  - `shortlisted` → `Waiting for your decision`.
  - `found` → `Found, not shortlisted yet`.
  - Any other open status → `_STATUS_META[status]`.
  - `skipped` → `Skipped by you`.
  - `closed_after_applying` → `Closed after applying`.
  - `turned_down` → the first that applies:
    1. `Outside New Zealand` (`place_problem` is `"outside_nz"`)
    2. `Outside your places` (`"outside_places"`)
    3. the latest note event whose text is `Outside your areas` or `Outside your places` → `Closed when it was
       outside your places`
    4. a latest note equal to `Outside New Zealand`, or starting with `Closed`, → that text
    5. score `0` → `No skills in common with your CV`
    6. score below the threshold → `Scored N, below your shortlist score of M`
    7. otherwise `Closed by the app`

  Reasons 1 and 2 are worked out in Python for the page's rows only, with the profile's current regions.
- **`can_shortlist`**: status `closed`, `applied_at` null, and `place_problem` is not `"outside_nz"`.
- **Shortlist anyway:**
  1. In one transaction, lock with `shortlist_check`. If there is no row, 404.
  2. If the status is not `closed` or `applied_at` is set, 409 `Only a turned-down or skipped job can be shortlisted.`
  3. If `place_problem` gives `"outside_nz"`, 409 `A job outside New Zealand can't be shortlisted.`
  4. Otherwise set the status to `shortlisted` and add a `shortlisted` event with the `company_id`.

- [ ] **Step 1: Write the failing tests** in `test_jobs_list.py`. Use the example profile, and a helper that
  inserts a job and an application with `status`, `score`, `applied_at`, `source`, `location`, `region`,
  `created_at`, an optional skip feedback and an optional note. Save regions and the threshold with
  `PUT /profile/search` (Task 4). Tests:
  - `test_each_job_is_in_one_group_with_its_reason`, with places `["Auckland"]` and threshold 70:

    | Job | Group | Reason | `can_shortlist` |
    |---|---|---|---|
    | shortlisted | — | `Waiting for your decision` | — |
    | closed, score 0, Trade Me Auckland | `turned_down` | `No skills in common with your CV` | — |
    | closed, score 40 | — | `Scored 40, below your shortlist score of 70` | — |
    | closed Gmail `Ponda, Goa` | — | `Outside New Zealand` | `False` |
    | closed Trade Me `Dunedin`/`Otago` | — | `Outside your places` | `True` |
    | closed Trade Me Auckland, score 80, note `Outside your areas` | — | `Closed when it was outside your places` | — |
    | closed Trade Me Auckland, score 80, note `Closed: the job is outside New Zealand` | — | that text | — |
    | closed with skip feedback | `skipped` | `Skipped by you` | — |
    | closed, applied | `closed_after_applying` | `Closed after applying` | `False` |

  - `test_counts_and_total_follow_the_filters_not_the_page`:
    - 30 Trade Me Auckland turned-down jobs with `page_size=25`
    - page 1 has 25 items and page 2 has 5, with `total == 30` and the same `counts` on both
    - page 3 has `items == []` and `total == 30` (Review Focus 5)
  - `test_filters`:
    - `min_score=50&max_score=80` keeps only scores in that range
    - `source=gmail_alert`
    - `town=Remote`
    - `found_within_days=7` drops a job whose `created_at` is 10 days ago
    - `q=freight` matches the company "Example Freight Ltd" case-insensitively
    - `q=50%` matches only a title containing `50%`
  - `test_sorting_by_score_puts_unscored_last`.
  - `test_filter_options_ignore_the_filters`: `sources` (with labels) and `towns` are the same with and without
    `q`.
  - `test_shortlist_anyway`:
    - a turned-down job gets 200 with `{"status": "shortlisted"}`, a `shortlisted` event, and the job is in
      `GET /shortlist`
    - the second POST gets 409 `Only a turned-down or skipped job can be shortlisted.` (Review Focus 4)
  - `test_shortlist_anyway_refuses`:
    - an applied job gets 409 `Only a turned-down or skipped job can be shortlisted.`
    - a closed Gmail `Ponda, Goa` job gets 409 `A job outside New Zealand can't be shortlisted.`
    - a random UUID gets 404
  - `test_bad_query_values_are_rejected`: `page=0`, `page_size=101`, `status=bogus` and `min_score=101` each
    give 422.

- [ ] **Step 2: Run the tests and check that they fail**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_jobs_list.py -q`
Expected: FAIL.

- [ ] **Step 3: Write the code.** Then regenerate `frontend/src/types/api.ts`.

- [ ] **Step 4: Run the tests**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_jobs_list.py tests/integration/test_api.py -q`, and from `frontend/`: `npx tsc -b`
Expected: PASS.

---

### Task 8: The Jobs page

**Files:**
- Create:
  - `frontend/src/api/jobs.ts`
  - `frontend/src/hooks/useJobs.ts`
  - `frontend/src/pages/Jobs.tsx`
  - `frontend/src/pages/Jobs.test.tsx`
- Modify:
  - `frontend/src/App.tsx` (route `jobs`)
  - `frontend/src/components/Layout.tsx` (nav `Jobs` after `Shortlist`)
  - `frontend/src/components/Layout.test.tsx`
  - `docs/FOLDER_STRUCTURE.md`

**Interfaces:**
- Consumes (Task 7): `GET /applications`, `POST /applications/{id}/shortlist`, and the `JobList` and `JobRow`
  types.
- **Produces:**
  - `api/jobs.ts`:
    - `type JobList`, `type JobRow`
    - `type JobQuery = { status?: string; min_score?: number; max_score?: number; source?: string; town?: string; found_within_days?: 7 | 30; q?: string; sort?: "newest" | "score"; page?: number }`
    - `getJobs(query: JobQuery): Promise<JobList>` (empty and undefined values are left out of the query string)
    - `shortlistAnyway(id: string): Promise<{ id: string; status: "shortlisted" }>`
  - `hooks/useJobs.ts`:
    - `useJobs(query: JobQuery)`: key `["jobs", query]`, `placeholderData: keepPreviousData`
    - `useShortlistAnyway()`: invalidates `["jobs"]`, `["shortlist"]` and `["pipeline"]`
  - `pages/Jobs.tsx`: the default export `Jobs`.

**Page behaviour:**
- **The address holds the filters.** The URL search params are the only filter state: `status`, `min`, `max`,
  `source`, `town`, `found` (`7`/`30`), `q`, `sort` and `page`. Any filter change deletes `page`.
- **Header:** `h1` `Jobs`, with the sub-text `Every job Job Finder found, including the ones it turned down.`
- **Status buttons** have `aria-pressed`, with the exact labels and the counts from `counts`, for example
  `Turned down (172)`.
- **Dropdowns** apply at once:
  - `Source`: `Any source` plus `sources`
  - `Town`: `Any town` plus `towns`
  - `Found`: `Any time`, `Last 7 days`, `Last 30 days`
  - `Sort`: `Newest first`, `Best score first`
- **A small form** has `Search title or company`, `Score from` and `to` (numbers 0–100) and an `Apply` button.
  It applies on submit.
- **Paging:**
  - `Showing {from}–{to} of {total}` (en dash).
  - `Previous` is disabled on page 1.
  - `Next` is disabled when `page * page_size >= total`.
- **Each row shows:**
  - the title, linked to `/jobs/{id}`
  - the company and town
  - the score, or `—`
  - the source label and the found date (`en-NZ`, `Pacific/Auckland`, medium date)
  - a status word and the reason
- **`Shortlist anyway`** shows when `can_shortlist`.
  - It is disabled while its request runs.
  - On success the row shows `Shortlisted` in place of the button.
  - On error the row shows the message.
- **Empty states:**
  - `counts.all === 0` → `No jobs found yet`, with a link `Run a search from the Pipeline` to `/`.
  - `items` empty with `total > 0` → `This page is past the end of the list.` and a button `Go to page 1`.
  - `total === 0` otherwise → `No jobs match these filters` and a button `Clear filters`, which removes every
    param.

- [ ] **Step 1: Write the failing tests** in `Jobs.test.tsx`:
  - `lists jobs with their reasons`: rows with titles linked to `/jobs/{id}`, `Outside New Zealand` with no
    button, and `Scored 40, below your shortlist score of 70` with `Shortlist anyway`.
  - `status tabs show counts and filter through the address`: clicking `Turned down (2)` requests
    `status=turned_down` and the address has `status=turned_down`.
  - `changing a filter goes back to page 1`: start at `/jobs?page=2`, then choose a source. The request has no
    `page`.
  - `paging line and buttons`: `total` 30, page 2 gives `Showing 26–30 of 30`. `Next` is disabled and `Previous`
    requests page 1.
  - `shortlist anyway`:
    - the POST is called once and the button is disabled while pending
    - afterwards the row shows `Shortlisted`
    - a 409 shows `Only a turned-down or skipped job can be shortlisted.` (Review Focus 4)
  - `no jobs at all`: shows `No jobs found yet`.
  - `filters match nothing`: `Clear filters` empties the address.
  - `page past the end` (Review Focus 5): shows `This page is past the end of the list.`, and `Go to page 1`
    requests page 1.

  In `Layout.test.tsx`, `Jobs` comes right after `Shortlist` and links to `/jobs`.

- [ ] **Step 2: Run the tests and check that they fail**

Run, from `frontend/`: `npx vitest run src/pages/Jobs.test.tsx src/components/Layout.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Write the code.**

- [ ] **Step 4: Run the tests**

Run, from `frontend/`: `npx vitest run` then `npx tsc -b`
Expected: PASS.

---

### Task 9: The one-time clean-up command

**Files:**
- Create:
  - `backend/app/workers/close_outside_places.py`
  - `backend/tests/integration/test_close_outside_places.py`
- Modify:
  - `backend/app/services/resume_service.py`
  - `backend/app/repositories/profiles_repo.py` (`all_profile_ids`, only if no such function exists)
  - `docs/FOLDER_STRUCTURE.md`

**Interfaces:**
- Consumes (Task 1): `place_problem`, and the note logic in `_close_outside_areas`.
- **Produces:**
  - `resume_service.close_outside_places(conn, profile_id, apply: bool) -> list[dict]`.
    - It returns one dict per open (`found` or `shortlisted`) application that fails `place_problem` with the
      profile's current regions, including `[]`.
    - Each dict has `id`, `title`, `company`, `location`, `source` and `note`, where `note` is
      `Outside New Zealand` or `Outside your places`.
    - With `apply=True` it closes them and adds the note events, through the same helper as
      `_close_outside_areas`.
  - `app/workers/close_outside_places.py: main(argv: list[str] | None = None) -> int`, run as
    `python -m app.workers.close_outside_places [--apply]`.
    - It goes through every profile and prints one line per job: `{note} | {title} | {company} | {location} | {source}`.
    - The last line is `{n} open jobs would be closed` (dry run) or `Closed {n} open jobs`.
    - It uses `Settings().database_url` and `app.db.client.connect`.

- [ ] **Step 1: Write the failing tests:**
  - `test_dry_run_lists_without_closing`. With regions `[]`, there are an open Gmail `Ponda, Goa` job, an open
    Gmail `Remote` job and an open Trade Me `Auckland` job. The result lists the first two with note
    `Outside New Zealand`, and all three stay open.
  - `test_apply_closes_with_notes`. The same two jobs are closed with their notes, and the third stays `found`.
  - `test_main_prints_each_job_and_a_count`. Call `main([])` against the test database by monkeypatching
    `Settings`. The output ends with `2 open jobs would be closed`.

- [ ] **Step 2: Run the tests and check that they fail**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_close_outside_places.py -q`
Expected: FAIL.

- [ ] **Step 3: Write the code.**

- [ ] **Step 4: Run the tests**

Run: `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_close_outside_places.py tests/integration/test_profile_api.py -q`
Expected: PASS.

- [ ] **Step 5: Controller step, after the final review.** These commands run against the real database.
  1. From `backend/`: `.venv/Scripts/python -m app.workers.close_outside_places`. Copy its list into the ledger
     and into WORK_STATUS.
  2. If the list is only the jobs the design expects (the 4 Indian jobs and the bare "Remote" one, plus any NZ
     jobs outside your places), run it again with `--apply`.
  3. Otherwise stop and ask the user.
