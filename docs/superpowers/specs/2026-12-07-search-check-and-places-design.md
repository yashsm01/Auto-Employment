# Places you want to work, and a check before each search — design

Date: 2026-12-07. Status: waiting for your review.
Priority note this serves: [docs/MAIN_PLAN.md](../../MAIN_PLAN.md).
Mockup: `search-check-and-regions.html` in `.superpowers/brainstorm/` (not committed).

## Why

You asked for two things:
- **"Run search now" should ask first, or use the details already saved in settings.** You chose: show the saved
  settings, then search with them or change them there. Changes are saved, so the 7am search uses them too.
- **Proper region selection.** Today you can tick 7 fixed cities or type a place. A job matches only if its
  location contains the exact word you saved, so:

| Job location | You chose | Today | Should be |
|---|---|---|---|
| Timaru Central, Timaru 7910 | Canterbury | not kept | kept |
| Christchurch | Canterbury | not kept | kept |
| Albany | Auckland | not kept | kept |
| Lower Hutt | Wellington | not kept | kept |
| Hamilton | Waikato | not kept | kept |
| Mount Wellington, Auckland | Wellington | kept | not kept |
| Remote (from an Indian job alert) | Remote NZ | kept | not kept |

Your saved data shows the same problem. Of the 185 jobs the app keeps, 113 are outside New Zealand (job
alerts from India, stored in November) and 11 say only "Remote". Today's filter drops the Indian ones, but
"Remote NZ" still lets any bare "Remote" job in. Four Indian jobs and one bare "Remote" job are still open.

## Goals

- **A place picker built on New Zealand's 16 regions.** Tick a whole region, or open it and tick some of its
  towns. "All of New Zealand" and "Remote jobs in New Zealand" stay.
- **Matching that knows which towns are in which region.** Timaru counts as Canterbury. Lower Hutt counts as
  Wellington. Mount Wellington counts as Auckland only.
- **"Remote jobs in New Zealand" means in New Zealand.**
- **A search check before a search you start.** It shows the CV, the search words, places, filters and where
  the app will look, including what is not connected. You either search with these settings, or change and
  save them first.

## Non-goals

- **Distance or commute radius.** Places are regions and towns only.
- **Every suburb in New Zealand.** The map has the towns and the suburbs job adverts commonly name.
- **Trade Me's own region filter.** Trade Me is not connected yet, and the app filters by place after fetching.
- **A check before the 7am search.** It runs on its own with the saved settings, as today.

## Anti-goals

- **A place choice that uses up Google Maps searches faster.** Choosing Canterbury must not turn one Maps
  search into ten.
- **A saved place that stops working.** Every value saved today keeps its meaning or gets a broader one.
  Nothing is migrated.
- **Saving search settings from the check wipes something else.** Your CV details, titles, skills and job
  boards are never changed by it.
- **A search that starts without you seeing where it will not look.** If Trade Me is not connected, the check says so.

## Approaches

**Places**

| | What | Trade-off |
|---|---|---|
| **1. A region→towns map in code, places saved as names** (chosen, my call) | The saved list stays a list of names: regions ("Canterbury"), towns ("Christchurch") and your own extra places. Matching looks each name up in the map. | No database change, and old values keep working. A town and a region with the same name need one rule (below). |
| 2. Save structured choices (region plus towns) | A new column or JSON shape. | Clearer data, but a migration and a change to every reader. |
| 3. Add more names to the NZ place list | Small change. | Canterbury still does not include Timaru. Doesn't fix the problem. |

**The check before a search**

| | What | Trade-off |
|---|---|---|
| **1. A panel showing the saved settings, with "Change settings" in the same panel** (you chose this) | One click to search, or change and save first. | Needs a short preview from the server so the panel shows exactly what the search will use. |
| 2. A plain "Search now?" confirm | Quick to build. | Doesn't show what will be searched. |
| 3. Send you to the Profile page | No new UI. | Breaks the flow. Profile's "Save and search" already covers that case. |

## Design

### The place map

`backend/app/core/nz_places.py` gets a map of the 16 regions. Each region has:
- the towns you can tick in the picker
- the names that count as each town, such as its suburbs
- its main town, used where one town is needed

The NZ place list (`NZ_PLACES`) is built from this map, so it knows every name in it. Names are compared
without capitals or macrons, so "Taupo" matches "Taupō".

The towns in the picker are below. This is the starting list: **the builder checks it against Stats NZ's
regions and urban areas** and adds commonly used suburbs.

| Region | Towns you can tick (main town first) |
|---|---|
| Northland | Whangārei, Kerikeri, Kaitaia, Dargaville, Kaikohe |
| Auckland | whole region only (adverts mostly say just "Auckland"). Also matches: North Shore, Albany, Takapuna, Henderson, Waitākere, Manukau, East Tāmaki, Penrose, Ellerslie, Mount Wellington, Newmarket, Parnell, Onehunga, Botany, Howick, Papakura, Pukekohe, Warkworth, Ōrewa, Silverdale |
| Waikato | Hamilton, Cambridge, Te Awamutu, Taupō, Tokoroa, Matamata, Thames, Huntly |
| Bay of Plenty | Tauranga (with Mount Maunganui and Pāpāmoa), Rotorua, Whakatāne, Te Puke, Katikati |
| Gisborne | whole region only |
| Hawke's Bay | Napier, Hastings, Havelock North, Waipukurau, Wairoa |
| Taranaki | New Plymouth, Hāwera, Stratford |
| Manawatū-Whanganui | Palmerston North, Whanganui, Levin, Feilding, Dannevirke, Taihape |
| Wellington | Wellington City, Lower Hutt (with Petone), Upper Hutt, Porirua, Kāpiti Coast (Paraparaumu, Waikanae, Ōtaki), Wairarapa (Masterton, Carterton, Greytown, Featherston, Martinborough) |
| Tasman | Richmond, Motueka, Tākaka |
| Nelson | whole region only |
| Marlborough | Blenheim, Picton |
| West Coast | Greymouth, Westport, Hokitika |
| Canterbury | Christchurch (with Riccarton, Hornby, Addington, Papanui, Sydenham, Wigram, Richmond), Rolleston, Lincoln, Rangiora, Kaiapoi, Ashburton, Timaru, Kaikōura, Waimate |
| Otago | Dunedin (with Mosgiel), Queenstown (with Frankton), Wānaka, Oamaru, Alexandra, Cromwell, Balclutha |
| Southland | Invercargill, Gore, Te Anau, Winton |

**What a saved name means:**
- **A region name** covers every town and name in that region, including small places not in the picker.
- **A town name** covers that town and its listed suburbs. "Christchurch" does not include Rolleston or Timaru.
- **A name that is both a region and a town means the region:** Auckland, Wellington, Nelson and Gisborne. The
  town Wellington is saved as "Wellington City".
- **Any value starting with "Remote"** means remote jobs in New Zealand, as today. The picker shows it as
  "Remote jobs in New Zealand".
- **A name not in the map** (a place you typed) is matched as plain text, as today.
- **An empty list** means all of New Zealand, as today.

Your saved list today is Christchurch, Dunedin, Nelson, Invercargill, Wellington, Remote NZ and Auckland. It
keeps working as:
- the towns Christchurch, Dunedin and Invercargill
- the regions Nelson, Wellington and Auckland
- remote jobs in NZ

Wellington now includes Lower Hutt, Porirua and the rest of the region.

### Checking a job against your places

One function decides whether a job is in your places. It is used everywhere places matter:
- the search's filter, which feeds the `wrong_region` count on the Jobs page
- closing open jobs when you change your places
- keeping Google Maps employers that are in your places
- the Jobs page's "Outside New Zealand" and "Outside your places" reasons

The rules:
1. **The job's place must be in New Zealand.**
   - Sources that list only NZ jobs are not checked: Trade Me (`trademe`) and Google Maps enquiries (`nearby`).
   - Company job boards and employer websites (both `ats`) are already checked today. Gmail alerts
     (`gmail_alert`) are now checked too.
   - A location passes if it names New Zealand or NZ, or if every comma-separated part is a known NZ place.
     Before checking, a part loses these qualifiers:
     - a postcode
     - a street address that starts with a number
     - the words Central, CBD, City, North, South, East and West
     - work styles such as Remote and Hybrid

     A part is looked up whole first, so "North Shore", "Palmerston North" and "West Coast" are found as they
     are. Qualifiers are removed only when the whole part is not found. So "Auckland CBD, Auckland" and
     "12 Queen Street, Auckland 1010" pass, and "Hastings, East Sussex" does not.
2. **The job's location and its Trade Me region** are matched against the expanded places. Trade Me's
   "Nelson / Tasman" and "Manawatu / Whanganui" count for both of their regions.
3. **Each part is matched as a whole name, as in rule 1, never as text inside a longer name.** Locations go
   from small to large place, so:
   - **The region is decided by the last part that names a known place.** A Trade Me region counts as a
     last part.
   - **The town is the first part that names a town, or one of its suburbs, in that region.**
   - **A name that belongs to two regions counts for both**, when nothing else in the location decides.
   - **In a job's location, a bare "Wellington" means Wellington City**, and so the Wellington region too.
     In your places it means the region.

   Examples:
   - "Mount Wellington, Auckland" is Auckland, not Wellington, because "mount wellington" is an Auckland name.
   - "Richmond, Christchurch" is Christchurch, not Tasman. Richmond is also a Christchurch suburb.
   - "Lower Hutt, Wellington" is the town Lower Hutt.
   - "Wellington Central, Wellington 6011" is Wellington City.
4. **A remote job** counts for "Remote jobs in New Zealand" only if rule 1 passes. A bare "Remote" from a
   Gmail alert is dropped. "Remote, New Zealand" is kept, and so is any remote job on Trade Me.

**Tests the builder must include** (location, source → places chosen → result):

| Location | Source | Places | Kept? |
|---|---|---|---|
| 2 Sefton Street East, Timaru Central, Timaru 7910, New Zealand | company board | Canterbury | yes |
| same | company board | Christchurch | no |
| Christchurch, New Zealand | company board | Canterbury | yes |
| Albany | Gmail alert | Auckland | yes |
| Mount Wellington, Auckland, New Zealand | company board | Wellington | no |
| same | company board | Auckland | yes |
| Lower Hutt | Gmail alert | Wellington | yes |
| Lower Hutt | Gmail alert | Wellington City | no |
| Wellington Central, Wellington 6011, New Zealand | company board | Wellington City | yes |
| Hamilton, New Zealand | company board | Waikato | yes |
| Richmond (Trade Me region "Nelson / Tasman") | Trade Me | Tasman | yes |
| Remote | Gmail alert | Remote NZ | no |
| Remote | Trade Me | Remote NZ | yes |
| Remote, New Zealand | company board | Remote NZ | yes |
| Panaji, Goa | Gmail alert | all of New Zealand | no |
| Hastings, East Sussex | Gmail alert | Hawke's Bay | no |
| Auckland CBD, Auckland | Gmail alert | Auckland | yes |
| Wellington Central, Wellington | Gmail alert | Wellington City | yes |
| 12 Queen Street, Auckland 1010 | Gmail alert | Auckland | yes |
| Richmond, Christchurch | Gmail alert | Tasman | no |
| Richmond, Christchurch | Gmail alert | Christchurch | yes |
| Lower Hutt, Wellington | Gmail alert | Lower Hutt | yes |
| Taupo | Gmail alert | Taupō | yes |

**A check on real data:** before finishing, the builder runs the new matcher over every distinct job location
stored today (78) and checks two things:
- every New Zealand one lands in its region
- none of the Indian ones match

The result goes in the build notes.

### Searches use your choices, not the expanded towns

Expanding places is only for checking jobs. Searches keep using what you ticked:
- **Search words are no longer joined with places.** The app removed the place again before searching, so
  "warehouse Canterbury" and "warehouse Otago" were the same search. The repeats used up the limit of 10, and
  fewer different titles and skills were searched. Now the 10 are all different titles and skills. A place
  at the end of a search word you typed yourself is still removed, as today.
- **Google Maps: one search per place you ticked**, as today: "cafes in Canterbury", "cafes in Christchurch".
  A region is not split into its towns, so the daily Maps limit lasts as long as before. "Wellington City"
  is searched as "Wellington".
- **Prep's travel times** start from the first town you ticked, or the main town of the first region
  (Canterbury → Christchurch).
- **Part 3's extra Maps searches** follow the same rule. The part 3 plan is updated to say so.

### The picker (Profile → search settings)

See the mockup. In short:
- **"All of New Zealand", or "Only these places".**
- With "Only these places":
  - "Remote jobs in New Zealand" as its own tick box.
  - The regions, grouped North Island and South Island, each with a tick box and a short list of its towns.
- **Ticking a region** covers all of it. **Opening a region** shows its towns. **Ticking only some towns** saves
  just those towns, and the region shows "1 of 9 towns".
- **Unticking one town of a ticked region** turns the region into its other towns.
- **"Your places"** shows the choice as chips, with "(region)" after a region.
- **"+ Add a place"** keeps the free-text entry for a place not in the list.
- The picker is one component. It is used on the Profile page and in the search check.

### The search check

**Where it appears:**
- "Run search now" on the Pipeline page opens it, and so does any later button that starts a Job Finder search
  by hand.
- The Profile page's "Save and search" does not open it, because you are already looking at the settings there.

**`GET /runs/lead/plan`** returns what the next search will use. It is built by the same code the search runs,
and it makes no network calls:
- the CV in use, by name
- the search words exactly as they will be sent (after the change above)
- the places you chose, with their labels
- the filters: lowest pay, words to avoid and the shortlist score
- each job source and its state: ready, not connected (with where to connect it), or off
  - For example: "Trade Me is not connected", "12 employer websites", "Gmail job alerts".
- Google Maps enquiries: whether the switch is on, and how many Maps searches are left today
- `problems`: anything that stops a search. Examples:
  - "No search words: add job titles or skills to your CV, or type search words"
  - "No job sources are connected"

**The panel** (see the mockup):
- **Search with these** starts the search, as the button does today. It is disabled, with the problem shown,
  when `problems` is not empty.
- **Change settings** shows the search settings form in the same panel:
  - search words, the picker, work rights, lowest pay, words to avoid and the shortlist score
  - **Save and search** saves, shows what the save changed, then starts the search. For example: "Saved. 2
    open jobs outside your places were closed."
- **Cancel** closes the panel.

**`PUT /profile/search`** saves only those search settings. It runs the same "close jobs outside your places"
and "reopen jobs your new score lets in" steps as the Profile save, and returns the same counts. My call:
today's `PUT /profile` replaces the whole profile, so the panel would otherwise have to send your CV details back.

### A one-time clean-up

When this is built, the open jobs that fail the new rules are closed once:
- a job outside New Zealand gets the note "Outside New Zealand"
- a job outside your places gets "Outside your places"

Today that is the four open Indian jobs and the bare "Remote" one. Before it closes anything, the step lists
each job (title, company, place and reason) in the build notes.

## Order of work

1. **This design is built first**, before the Jobs page. It fixes jobs being dropped every day, and the Jobs page's
   counts and reasons depend on it.
2. Then the Jobs page (`2026-12-07-jobs-list-design.md`).
3. Then the work on making every page clear and easy to use.
4. Then agents part 3.

## Left to the builder

- The full list of names per town (suburbs), checked against Stats NZ.
- How the longest-name rule is coded.
- Component split of the picker and panel.
- Wording of source states beyond the ones fixed above.
