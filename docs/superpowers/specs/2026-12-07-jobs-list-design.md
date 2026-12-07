# Jobs page: every job Job Finder found — design

Date: 2026-12-07. Status: waiting for your review.
Priority note this serves: [docs/MAIN_PLAN.md](../../MAIN_PLAN.md).

## Why

You want to be sure Job Finder finds every option, and to see the whole list with proper filters and pages.

Today the app keeps 185 jobs, but you only see the 13 still in play. The other 172 are hidden because the
app turned them down (checked 2026-12-07):
- 109 are outside New Zealand: job alerts from India, stored in November.
- 10 say only "Remote".
- 53 are in New Zealand. 41 of them had no skills in common with your CV, and the rest scored below your
  shortlist score.

The places work (`2026-12-07-search-check-and-places-design.md`) is built first. It stops jobs outside New Zealand
getting in and closes the five still open.

The daily search also reads around 130 jobs and adds none. Nothing tells you whether those were
repeats or were dropped (wrong region, too old, low pay, a title you avoid).

## Goals

- **A Jobs page** listing every job the app keeps, including the ones it turned down, each with the reason.
- **Filters:** status, score, source, town, when found and text search.
- **Sorting and pages:** pages of 25, sorted by newest or best score.
- **"Shortlist anyway"** on a job the app turned down, which moves it to the Shortlist. From there you or
  Auto mode approve it as usual.
- **Each search run records what it dropped and why,** and the Activity page says so. For example:
  "Read 132 jobs: 130 already seen, 2 outside your regions."

## Non-goals

- Keeping jobs dropped before scoring (wrong region, too old, low pay, avoided title). You chose not to:
  it needs a database change and the list would grow a lot from Gmail alerts. Their counts are recorded
  instead.
- New job sources. Connecting Trade Me is the biggest gap and is a settings step, not code.
- Changing the Shortlist or Pipeline pages.

## Anti-goals

- **A job that was applied to is shortlisted again.** "Shortlist anyway" is never offered for a job with an
  application sent (`applied_at` set).
- **The list disagrees with the database:** for example, counts that change when you change pages.
- **Filters that are lost on refresh or Back.** They live in the page address.

## Approaches

| | What | Trade-off |
|---|---|---|
| **1. A new Jobs page with server-side filters and pages** (chosen) | `GET /applications` takes the filters and returns one page plus the total and the filter options. | One clear place for "everything found". It stays fast as the list grows. |
| 2. Add every status to the Shortlist page | Reuse the Shortlist cards, filtered in the browser. | Mixes "to decide" with "everything ever found", and gets slow as the list grows. |
| 3. Add a Closed column to Pipeline | One more column. | No filters, sorting or pages, and 172 cards in one column. |

## Design

### Backend

**`GET /applications`**
- **Query parameters**, all optional:
  - `status`: `all` (default), `in_play`, `shortlisted`, `turned_down`, `skipped`, `closed_after_applying`
  - `min_score`, `max_score`: 0–100
  - `source`: a source key
  - `town`
  - `found_within_days`: `7` or `30`
  - `q`: matched case-insensitively against title and company
  - `sort`: `newest` (default) or `score`
  - `page`: default 1
  - `page_size`: 25, at most 100
- **It returns** `{items, total, page, page_size, sources, towns}`.
  - `sources` and `towns` hold the filter options found across all of your jobs, so the dropdowns do not
    shrink as you filter.
- **Each item has:**
  - the application id
  - title, company and town
  - score, which may be empty
  - source label and the advert link
  - found date: when the app scored the job
  - status group and its reason
  - `can_shortlist`

**Status groups and reasons:**

| Group | Rule | Reason shown |
|---|---|---|
| In play | `found`, `shortlisted`, `tailoring`, `ready`, `approved`, `sent`, `followed_up`, `replied` | the stage, as Pipeline words it |
| Shortlisted | `shortlisted` | Waiting for your decision |
| Turned down | `closed`, never applied, not skipped by you | the first that applies, see below |
| Skipped by you | `closed` with your skip feedback | Skipped by you |
| Closed after applying | `closed` with `applied_at` set | Closed after applying |

**The reason a job was turned down**, the first that applies:
1. **"Outside New Zealand"**: the job's place fails the New Zealand check from the places design.
2. **"Outside your places"**: the job is not in the places you chose now. The same check is used.
3. **The job's closing note**, for older notes such as "Closed: the job is outside New Zealand".
4. **"No skills in common with your CV"** when the score is 0.
5. Otherwise, **"Scored N, below your shortlist score of M"**.

Reasons 1 and 2 are worked out when the page is read, for the rows on that page only, so they follow your
current places.

**`POST /applications/{id}/shortlist`**
- It works only for a `closed` job that was never applied to. That covers a job the app turned down and
  one you skipped and now want back.
- It does not work for a job outside New Zealand. Such a row has no "Shortlist anyway" button
  (`can_shortlist` is false). A job that is only outside your places can still be shortlisted.
- It moves the job to `shortlisted` and logs a `shortlisted` event.
- Anything else gives 409. The message is "A job outside New Zealand can't be shortlisted." or "Only a
  turned-down or skipped job can be shortlisted."

**What a search dropped**
- `lead_service.clean` also returns counts of what it dropped:
  - `already_seen`: stored before
  - `repeat`: the same job twice in this run
  - `closed`: past its closing date
  - `avoided_title`
  - `low_pay`
  - `wrong_region`
- The run's output gains `dropped: {reason: count}`.
- The Activity page's search item shows one line from it, for example "Read 132 jobs: 130 already seen,
  2 outside your regions."
- Part 3 shows the same counts in Job Finder's `dedupe` step.

### Frontend

- **Where:** route `/jobs`, with a nav item **Jobs** right after **Shortlist**.
- **Filters** go in a bar above the list:
  - Status, as tabs with counts
  - Score: from and to
  - Source and Town: dropdowns
  - Found: Any time, Last 7 days or Last 30 days
  - a search box
  - Sort
- **Pages:**
  - Every filter and the page number live in the address, for example `/jobs?status=turned_down&page=2`.
  - Changing a filter goes back to page 1.
  - A line says "Showing 26–50 of 172", with Previous and Next buttons.
- **Rows:**
  - Each row shows title, company, town, score, source, found date, and the status with its reason.
  - The title opens the job's detail page.
  - Turned-down and skipped rows have **Shortlist anyway**. After a click, the row shows "Shortlisted",
    and the Shortlist count updates.
- **Empty states:**
  - "No jobs match these filters", with a "Clear filters" button.
  - "No jobs found yet" when there are none at all.

### Order of work

This is built after the places work (`2026-12-07-search-check-and-places-design.md`) and before agents part 3,
as "Choose which CV" was before part 2. Part 3's plan keeps the new `dropped` output key and shows it in the
`dedupe` step.

## Left to the builder

- The exact SQL: a filtered query with a count, and one query for the filter options.
- Component split on the page.
- Exact wording of stage reasons beyond those fixed above.
