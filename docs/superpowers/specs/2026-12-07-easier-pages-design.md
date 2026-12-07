# Easier pages: a menu that stays still, one list table, and a checklist per page — design

Date: 2026-12-07. Status: waiting for your review.
Priority note this serves: [docs/MAIN_PLAN.md](../../MAIN_PLAN.md), item 6.
Mockups (not committed): `.superpowers/brainstorm/7135-1796621798/content/list-filters.html` (the table
and the filter styles) and `pages-v1.html` (every page). They illustrate the design; where they differ,
this document is what counts.

## Why

You asked for the pages to be "proper and user friendly", and said what gets in the way (2026-12-07):

1. **Nearby employers** mixes saved employers with new search results, cannot be filtered by the search
   that found them, needs a lot of scrolling, and has no search box, filters or pages.
2. **The menu scrolls away** with the page, on every page.
3. **Jobs and every other list** need pages and filters by column, and should look finished.

What the code and the data show (checked 2026-12-07):
- **216 saved employers**, shown in one long list under the search results. Each saved employer stores
  only its company and when its website was last checked, so nothing records which search found it.
  From the address, 146 resolve to a town, 65 only to a region, and 5 to neither.
- **The menu** has 11 links in one flat list. On a computer it scrolls with the page; on a phone all 11
  links wrap across the top before the page starts.
- **Lists:** the Jobs page has filters and pages of 25. Shortlist, Nearby employers and Activity have no
  pages. Activity has 165 events; the Outbox has 12 rows.
- **Profile** is one long page with one Save at the very bottom.
- **Six small points** were left from the last build (listed under "Small fixes").

## Goals

- **The menu stays still** on a computer, grouped into four headings. On a phone it is a top bar with a
  Menu button.
- **One shared list table** on Jobs, Shortlist, Nearby employers and Activity: a search box, a filter bar
  with one dropdown per column (filter style B, picked on the mockup), filters in use shown as chips you can
  remove, "Clear filters", sorting by column heading, pages of 25, and filters kept in the page address.
- **Nearby employers in two tabs:** "Saved employers" and "Search Google Maps". Each saved employer
  remembers the search that found it, and can be filtered by it.
- **A checklist for every page in scope** (below), including the six small fixes.

## Non-goals

- The Outbox, Resume review, Resume builder, job detail and tailored resume pages, apart from the new menu.
  The Outbox has 12 rows today.
- Pause and Run now on the Agents page (agents part 5).
- Any database table or migration. Saved employers stay in `settings.data_sources.saved_employers`.
- Recovering which search found the 216 employers already saved. They show "Not recorded".
- Moving Google Maps business types out of Settings. Profile shows them with a link to change them there.
- A "leave page?" warning for unsaved Profile changes.
- Changing what any agent does, or the workflow in the main plan.

## Anti-goals

These would make it a failure even if it works:
- **Filters lost on refresh or Back.** Every filter, the sort, the page and the tab live in the page address.
- **Numbers that disagree:** a dropdown saying "(12)" and then showing 10 rows, or the Shortlist badge in
  the menu counting only the rows on one page.
- **A list that goes blank while it reloads.** The old rows stay, with an "Updating…" sign.
- **Profile edits lost** when you switch tabs.
- **The page scrolling sideways on a phone.** A wide table scrolls sideways inside its own box.
- **The search check, the 7am search or the Google Maps daily limit behaving differently.**

## Constraints

- Stack as today: React, React Query v5, React Router, Tailwind (the existing `card`, `btn`, `chip`,
  `input` and `label` classes), Vitest; FastAPI, psycopg3, pytest.
- **No new npm or Python package** (my call: the table is a small component of our own; a table
  library adds little for four lists with server-side paging).
- Frontend types come only from a dump of `create_app().openapi()` run through `npx openapi-typescript`.
- Plain New Zealand English on every label and message.
- Google Maps searches keep their daily limit. Nothing here makes extra Maps calls.

## Approaches

**Where filtering and paging happen** (you handed me the how; I picked 1):

| | What | Trade-off |
|---|---|---|
| **1. The server filters and pages every list** (chosen) | Each list endpoint takes the search words, filters, sort and page, and returns 25 rows, the total and each filter's choices with counts. Same as the Jobs page today. | More backend work. Stays fast as employers and activity grow every day, and every list works one way. |
| 2. The browser does it | Load the whole list and filter it on the page. | Less backend work and fine at today's sizes, but every visit loads everything, and Jobs already works the other way. |
| 3. A database table for saved employers | Move `saved_employers` out of the settings JSON. | Cleanest to filter, but a migration is not needed for 216 rows. Not now. |

**Filter style** (you picked B on the mockup): A, a filter box under each column; **B, a filter bar
above the table**; C, click a column heading to filter it.

## Design

### The page frame

- **On a computer (Tailwind `md` and up)** the menu is `sticky top-0 h-screen overflow-y-auto`. The page
  scrolls; the menu does not. The menu only scrolls itself if the window is shorter than the menu.
- **Groups:**
  - **Today:** Pipeline, Agents, Activity
  - **Find jobs:** Shortlist, Jobs, Nearby employers
  - **Apply:** Resume builder, Resume review, Outbox and follow-ups
  - **You:** My resume profile, Settings

  The badges stay. The Shortlist badge shows the total shortlisted, not one page of it.
- **On a phone** the menu is a top bar with the app name and a "Menu" button. The button opens the
  grouped list (`aria-expanded`), and the list closes when you pick a page or press Escape.
- **One page header** for every page in scope: the title, one line saying what the page is for, and the
  page's main button on the right (for example "Run search now" on Pipeline).

### The shared list table (frontend)

Used on Jobs, Shortlist, Saved employers and Activity. The Google Maps search results use the table
without filters or pages (Google returns at most 20).

- **Filter bar:**
  - A search box. It runs on Enter or after a short pause, and takes up to 100 characters.
  - One dropdown per filterable column. Its first choice is "Any", and each choice shows its count, for
    example "Timaru (18)". One choice per dropdown, as on the Jobs page today.
  - Under the bar: a chip for each filter in use, each with ✕ to remove it, then "Clear filters" and
    "N match".
- **Counts:** each choice's count is how many rows you would see if you picked it, keeping the other
  filters (my call, the usual rule):
  - The search box and every other dropdown apply.
  - The dropdown's own filter does not.

  A choice in use is listed even when its count is 0.
- **Sorting:** a sortable heading shows ↕. Clicking it sorts by that column: newest or highest first for
  dates and numbers, A to Z for text. Clicking again reverses it. The heading carries `aria-sort`.
- **Pages:** "Showing 26–50 of 216", previous and next buttons, and page numbers with "…" in between.
  - Changing a filter or the sort goes back to page 1.
  - A page past the end says so, with a link to page 1 (as Jobs does today).
- **The page address** holds the search, every filter, the sort, its direction, the page and (on Nearby
  employers and Profile) the tab.
- **Loading:**
  - The first load says "Loading…".
  - Later changes keep the old rows on screen, slightly faded, with "Updating…" by the count (React
    Query's previous-data option).
- **Empty:** "No jobs match these filters" plus "Clear filters". A list with nothing in it at all keeps
  its own message, such as "No jobs on your shortlist right now".
- **Rows that open:** on Shortlist, Saved employers and Activity, each row has a ▸ button
  (`aria-expanded`) that opens a full-width detail row under it. Several can be open at once.
- **On a phone** the filter bar wraps, and the table scrolls sideways inside its own box.

### The shared list reply (backend)

Every list endpoint takes:
- `q`
- its filters
- `sort` (a column key) and `dir` (`asc` or `desc`)
- `page` (from 1) and `page_size` (25, at most 100)

It returns:

```
{ items: [...], total: int, page: int, page_size: int,
  options: { <filter name>: [ { value, label, count } ] } }
```

- An unknown filter value, sort key or direction is rejected with 422.
- The Jobs endpoint moves to this shape too, with `count` on its sources and places and the status counts
  under `options.status`. Its current address parameters keep working.

### Jobs

- **Columns:**
  - Score (sortable)
  - Job: the title, linked to the job, with the company under it
  - Place
  - Source
  - Found (sortable; newest first by default)
  - Status, with the reason under it
  - "Shortlist anyway", where offered
- **Filters:**
  - search
  - Status: In play, Shortlisted, Turned down, Skipped, Closed after applying
  - Source
  - Place
  - Found: last 7 days or last 30 days
  - Score: a from–to box inside its dropdown, 0 to 100
- **Fixes:**
  - "Updating…" while the filters change.
  - "Shortlisted" shows once on a row you just shortlisted.
  - A score outside 0–100 is refused with "Use a score from 0 to 100" instead of staying in the box.

### Shortlist

- **`GET /shortlist`** takes the shared parameters:
  - `q` (title or company)
  - `place`, `source`, `min_score`, `max_score`
  - sort by `score` (the default, best first) or `found`

  It returns the shared reply. The menu badge uses `total`.
- **Columns:**
  - Score
  - Job: the title with the company under it
  - Place
  - Salary
  - Skills, for example "5 of 6 required", or "… in the ad" when the ad does not split required skills
  - Source
  - Open, Skip and Approve
- **The opened row** shows the matched and missing skill chips, the reason, and "View post".
- **After Approve or Skip** the row leaves the list and the success message shows as today. If that empties
  the page, it moves back a page.

### Nearby employers

- **Two tabs:** "Saved employers · 216" (the default) and "Search Google Maps". The tab is in the page
  address (`?tab=search`).
- **Remembering the search** (backend):
  - Each saved entry gains:
    - `found_by`: the search text, for example "software company in Timaru", at most 200 characters
    - `added_by`: `you` or `daily search`
    - `saved_at`: the time it was saved
  - The daily search's discovery passes its query and `daily search`.
  - A save from the Search tab passes `you` and the search text.
    - The search reply gains `query`, the exact text sent to Google Maps.
    - `SaveEmployer` gains an optional `found_by`.
  - **The first search that finds an employer is the one recorded.** A later search that finds it again
    changes nothing. Entries saved before this change show "Not recorded".
- **`GET /employers`** takes the shared parameters:
  - `q`: name or address
  - `place`
  - `found_by`
  - `website`: `yes` or `no`
  - `contact`: `email`, `phone_only`, `none_found` or `not_looked_up`
  - `emailed`: `no`, `emailed`, `replied` or `do_not_contact`
  - sort by `name`, `place`, `checked` or `saved`

  It filters in Python over the saved list. It also returns `searches_left` (Google Maps searches left
  today), so the Search tab can show it before the first search.
- **Place:**
  - Worked out from the address with `nz_places.locate`: the town when it resolves to one town, otherwise
    the region when it resolves to one region, otherwise "Unknown".
  - The Place dropdown groups towns under their region. Picking a region includes its towns.
- **Contact:**
  - "Email found" when the contacts have an email or a hiring email.
  - "Phone only" when they have a phone and no email.
  - "None found" when contacts were looked up and nothing was found.
  - "Not looked up" when they never were.
- **Emailed:** comes from the same outreach lookup the list uses today (`employer_service._outreach`).
  - "Emailed 28 Nov" is the first enquiry email's send date (`outreach_at`).
  - "Replied" and "Do not contact" come from outreach blocks. "Do not contact" is today's `blocked`.
  - It is worked out for every saved employer before filtering, as the list already does.
- **Saved tab columns:**
  - Employer
  - Place
  - Found by
  - Website (Yes or No)
  - Contact
  - Emailed: No, "Emailed 28 Nov", Replied, or "Do not contact"
  - Checked: when its website was last checked
  - Remove
- **The opened row** shows the address and phone, the Map and Website links, and the contacts block with
  "Look up contacts", as today.
- **Search tab:**
  - The form (type of business, and town or region), the button, and "N searches left today".
  - Below it, the results table: Employer, Address, Type, Rating, Website, and Save (or "Saved").
  - The results stay while you switch tabs, until the next search. They are page state only (my call): a
    reload or leaving the page clears them.

### Activity

- **`GET /activity`** takes:
  - `range` as now (`today`, `week`, `all`), shown as the Period dropdown
  - `q`: the job or employer
  - `type`: the current kinds
  - `status`
  - `page` and `page_size`

  The order is newest first; the When heading reverses it.
- **The summary boxes and "Coming up"** stay above the table. They cover the period and do not change with
  the other filters or the page.
- **The default period becomes "Last 7 days"** (my call: "Today" often looks empty in the morning).
- **Columns:** When, What (Daily search, Email, Follow-up email, Reply, WhatsApp, and so on), Job or
  employer (linked to the job), Status.
- **The opened row** shows what the card shows today: the message text, who it went to, what the search
  read and dropped, and any error.

### Profile

- **Tabs** (in the page address):
  - **Your CV:** upload, your CVs, and what was read (job titles and skills).
  - **Search:**
    - the search settings and company careers pages
    - a line listing the Google Maps business types, with "Change" linking to Settings → Auto mode
  - **Your details:** name, email and phone.
  - **Deep search:** the existing box, with its own Save as today.
  - **Connections:** read-only, as today.
- **One form across Your CV, Search and Your details,** saved together as today.
- **The Save bar:** a bar fixed to the bottom of the window appears when something has changed. It says
  "You have unsaved changes", with Save and "Save and run search". Switching tabs keeps your changes.
  - It covers only the shared form: Your CV, Search and Your details.
  - Deep search keeps its own Save and does not raise the bar.
  - Unsaved changes do not survive a reload (my call).
- **Messages** (saved, closed, reopened) show at the top of the page, whatever the tab.
- **Search words:** the box shows "12 of 20". A 21st is refused with "You can have up to 20 search words".
  The same form is used in the search check, so the check gets the same.
  - The server already refuses more than 20 (`search_queries` has `max_length=20`), so only the form
    changes.
  - No saved profile has more than 20 today: every resume profile had 0, checked 2026-12-07.
- **A blank saved place** no longer shows as an empty chip in the place picker.

### Pipeline

- **The four number boxes become links:**
  - Found today → Jobs, newest first
  - Shortlisted → Shortlist
  - Ready to send → Resume review
  - Replies → Activity with type Replies over the last 7 days
- **"Where the last search looked"** folds into one line ("Last search 7:02 · 64 jobs from 4 sources")
  with "Show where it looked" to open it.
- **Board columns** show at most 5 cards, then "+ N more", linking to the page for that column:
  - Shortlisted → Shortlist
  - Resume ready → Resume review
  - Sent and Followed up → Outbox
  - Replied → Activity (Replies)

### Settings

- **A Save button that is greyed out says why,** under the field:
  - Minimum score: 0 to 100
  - Jobs a day: 0 to 20
  - New employers a day: 1 to 10
- **The page header** uses the shared header. Nothing else changes.

### Agents

- **Steps fold away:** an agent that is not running and did not fail shows "N steps · Show steps". The
  running agent and a failed one stay open.
- Nothing else changes, and there is no Pause or Run now (part 5).

### Small fixes (left from the last build)

1. **Jobs:** "Updating…" while the filters change.
2. **Jobs:** "Shortlisted" shows once on a row you just shortlisted.
3. **Jobs:** a score above 100 is refused with a message.
4. **Search words:** a visible limit of 20 and a plain message (Profile and the search check).
5. **Place picker:** a blank saved place is not shown as an empty chip.
6. **The clean-up worker** says "Closed 1 open job" and "Closed N open jobs".

### Order of work

Your three complaints come first:
1. The menu and the page header.
2. The shared list table and the shared reply, built with Nearby employers: the tabs and "found by".
3. Jobs on the shared table, with its fixes.
4. Shortlist.
5. Activity.
6. Profile tabs, the Save bar, the search-word limit and the blank place chip.
7. Pipeline, Settings and Agents, and the worker message.

### Testing

**Backend:**
- **Each list endpoint:**
  - every filter
  - counts that keep the other filters
  - paging, including the last page
  - sorting both ways
  - 422 for an unknown value
- **Employers:**
  - `found_by` is recorded on both save paths
  - the first search wins
  - old entries show "Not recorded"
  - a place resolves to a town, a region or "Unknown"
  - the contact states

**Frontend:**
- **The table:**
  - chips and "Clear filters" change the page address
  - Back restores the filters
  - the sort toggles
  - "Updating…" keeps the old rows
  - rows open with `aria-expanded`
- **The menu:** the sticky classes, and the phone Menu button opening and closing.
- **Profile:** tabs keep unsaved changes, and the Save bar shows only when something changed.
- **The search-word counter and its message.**

## Left to the builder

- Component and file names, and the exact Tailwind classes.
- The pause before the search box runs.
- How a place value is written in the page address (for example `region:Canterbury`, `town:Timaru`).
- Whether Activity's detail row reuses today's card body as it is.
