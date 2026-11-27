# Activity Page and the Current Profile's Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One web page that shows everything the app did (emails, follow-ups, WhatsApp updates, replies, bounces, Auto mode steps, searches) and where each job and address came from; closed jobs reopen when the shortlist score is lowered; the current profile's settings applied.

**Architecture:** A read-only `GET /activity` builds its items from records the app already keeps (outbox, notifications, events, graph_runs, applications, company facts); no new table, no migration. `resume_service.update` gains a reopen step next to the existing area clean-up. A new React page reads the endpoint.

**Tech Stack:** FastAPI, Pydantic v2, psycopg3 (dict_row); React 19, TanStack Query, Vitest, Tailwind; openapi-typescript.

**Spec:** docs/superpowers/specs/2026-11-28-activity-page-design.md

## Global Constraints

- No new table or migration; the page reads existing records only.
- Company contacts only: show the addresses the app already holds; never guess or look up new ones for this page.
- No WhatsApp to employers; WhatsApp items are the user's own updates.
- "Today" is the Pacific/Auckland day (`app.core.workdays.nz_day_start`); "Last 7 days" is the last 7×24 hours; "All" has no lower bound. Newest 200 items.
- Labels: job source via `application_service._SOURCE_LABELS` (expose it as `SOURCE_LABELS`); address source: "the advert", "their website", "Google Maps", "NZ business register", "web research", "typed by you".
- No new dependencies. Frontend types from `create_app().openapi()` dumped to a file, never port 8000. Tests use made-up data, no network. Do not commit.

## Review Focus

1. **An address the user typed into Queue email** (not in the advert or any fact) shows "typed by you", never a made-up source. Test in Task 1.
2. **A WhatsApp update whose dedupe key holds no application id** (for example the daily summary) appears without a job link and without an error. Test in Task 1.
3. **Something sent at 00:30 NZ time** appears under Today even though it's the previous UTC day. Test in Task 1.
4. **Reopen never revives** a job the user skipped, one closed for being outside the areas or by Auto mode, an expired one, or one whose title now holds a word to avoid. Test in Task 2.
5. **A brand-new account with no activity** shows a plain empty message, not an error. Test in Task 3.

---

### Task 1: Activity API

**Files:**
- Create: `backend/app/schemas/activity.py`, `backend/app/repositories/activity_repo.py`, `backend/app/services/activity_service.py`, `backend/app/api/activity.py`
- Modify: `backend/app/main.py` (include the router), `backend/app/services/application_service.py` (rename `_SOURCE_LABELS` to `SOURCE_LABELS`, update its uses)
- Test: `backend/tests/integration/test_activity.py`

**Interfaces:**
- Produces: `GET /activity?range=today|week|all&kind=all|emails|follow_ups|whatsapp|replies|searches` (defaults `today`, `all`) → `ActivityView`:
  - `ActivityItem(kind: Literal["email","follow_up","whatsapp","reply","step","search"], at: datetime, status: str, application_id: UUID | None, application_kind: Literal["advert","speculative"] | None, job_title: str | None, company: str | None, to: str | None, subject: str | None, job_source: str | None, address_source: str | None, approved_by: Literal["auto","you"] | None, follow_up_number: int | None, text: str | None, error: str | None, sources: list[SearchSource], shortlisted: int | None)`; `SearchSource(source: str, jobs: int, status: str, detail: str | None)`.
  - `ActivitySummary(emails_sent, follow_ups_sent, replies, bounces, whatsapp_sent, whatsapp_failed: int)` for the range.
  - `ComingUp(queued: list[UpcomingEmail], follow_ups_due: list[UpcomingFollowUp], waiting_for_email: list[WaitingJob])`: `UpcomingEmail(application_id, job_title, company, to, kind, status, scheduled_at)` (outbox queued or draft), `UpcomingFollowUp(application_id, job_title, company, due: date)` (sent/followed_up with `next_follow_up`), `WaitingJob(application_id, job_title, company)` (`outbox_repo.to_send_rows`).
  - `ActivityView(items: list[ActivityItem], summary: ActivitySummary, coming_up: ComingUp)`.
- Rules: email/follow_up items come from outbox rows of this profile's applications, timed at `sent_at` or, if unsent, `scheduled_at`; `status` is the outbox status (`bounced` included); `follow_up_number` is the row's order among that application's follow-ups. `address_source`: the address appears in the job description → "the advert"; else a matching `company_facts` email/hiring_email value by source (`job_post` "the advert", `website` "their website", `places` "Google Maps", `nzbn` "NZ business register", `tavily` "web research", `manual` "typed by you"); else a recruiter in `contacts` → "their website"; else "typed by you". `approved_by` = "auto" when `applications.auto_approved_at` is set. WhatsApp items come from this profile's `notifications` (time = `sent_at` or `created_at`, status, text, error); the application id is the first UUID in `dedupe_key`, if any, kept only when it belongs to this profile. Reply items are `events` of type `replied`. Step items are `events` of type `approved`, `skipped` or `note`, shown only for `kind=all`. Search items come from `graph_runs` where `graph='lead'` (time `finished_at` or `started_at`, status, `output.sources`, `output.shortlisted`, `error`). The `replies` filter returns reply items plus email items with status `bounced`.

- [ ] **Step 1: Failing tests** in `test_activity.py` (made-up job, company, outbox, notifications, events, runs):
  - `test_an_auto_mode_email_shows_its_sources`: an advert email sent by Auto mode → item `kind="email"`, `status="sent"`, `job_source="Trade Me"`, `address_source="the advert"`, `approved_by="auto"`.
  - `test_a_typed_address_says_typed_by_you` (Review Focus 1).
  - `test_follow_ups_are_numbered`: two follow-ups → `follow_up_number` 1 and 2.
  - `test_whatsapp_items_show_failures_and_link_jobs`: a failed `auto-sent:{app_id}` update links the job and carries the error; a `daily-summary:...` update has `application_id is None` (Review Focus 2).
  - `test_today_is_the_nz_day` (Review Focus 3): an email sent at 11:30 UTC on the previous UTC day that is 00:30 NZ today is in `range=today`; one sent the evening before (NZ) is not.
  - `test_filters_and_summary`: `kind=emails` returns only emails; `kind=replies` returns replies plus bounced emails; summary counts match.
  - `test_coming_up_lists_queued_follow_ups_and_waiting_jobs`.
  - `test_search_runs_show_each_source`: a lead run's `output.sources` and `shortlisted` appear on its item.
  - `test_another_profiles_activity_is_not_shown`.
- [ ] **Step 2: Run** `cd backend && timeout 900 .venv/Scripts/python -m pytest -q -p no:cacheprovider tests/integration/test_activity.py` → FAIL (no route).
- [ ] **Step 3: Implement** the schemas, the repo queries (one query per record type, each scoped to the profile and range), `activity_service.view(conn, profile_id, range_: str, kind: str, now: datetime) -> ActivityView` (merges, sorts newest first, keeps 200), and the router (`GET /activity`, the existing `ConnDep`/`ProfileIdDep` pattern).
- [ ] **Step 4: Run** the test file, the full backend suite once, and `.venv/Scripts/python -m ruff check app tests` → PASS.

---

### Task 2: Reopen jobs when the shortlist score is lowered

**Files:**
- Modify: `backend/app/services/resume_service.py` (`update`), `backend/app/services/lead_service.py` (expose `is_wanted(job: JobDraft, prefs: SearchPreferences, now: datetime) -> bool`, the current `_is_wanted`), `backend/app/repositories/applications_repo.py`, `backend/app/repositories/profiles_repo.py`, `backend/app/schemas/resume.py`, `backend/app/api/profile.py`
- Test: `backend/tests/integration/test_profile_api.py` (add)

**Interfaces:**
- Produces: `resume_service.update(conn, profile_id, body) -> ProfileChanges` with `ProfileChanges(closed_outside_areas: int, reopened: int)` (a dataclass in `resume_service`); the route sets `ProfileView.closed_outside_areas` and the new `ProfileView.reopened: int = 0`.
- Rules: only when the saved `shortlist_threshold` goes down. Candidates: this profile's `closed` applications with `score >= new threshold` whose only events are of type `found`. Each candidate is rebuilt as a `JobDraft` from its job row and must pass `lead_service.is_wanted` with the saved preferences (`profiles_repo.load_search_context` after the save, in the same transaction). Reopened ones become `shortlisted` (`applications_repo.mark_shortlisted`) with the event note "Reopened: passes your new shortlist score". The area clean-up keeps working as now, and runs first.

- [ ] **Step 1: Failing tests:** `test_lowering_the_score_reopens_jobs_closed_by_score` (score 58, threshold 65 → 55: shortlisted, note present, `reopened == 1`); `test_reopen_skips_jobs_closed_for_other_reasons` (Review Focus 4: a skipped job, an "Outside your areas" job, an Auto mode closure, an expired job, and a job whose title holds a newly saved word to avoid all stay closed); `test_raising_the_score_reopens_nothing`.
- [ ] **Step 2: Run** them → FAIL.
- [ ] **Step 3: Implement** the reopen step and `ProfileChanges`; keep `closed_outside_areas` behaviour and its tests unchanged.
- [ ] **Step 4: Run** `tests/integration/test_profile_api.py`, the full backend suite once, and ruff → PASS.

---

### Task 3: Activity page

**Files:**
- Regenerate: `frontend/src/types/api.ts`
- Create: `frontend/src/api/activity.ts`, `frontend/src/pages/Activity.tsx`, `frontend/src/pages/Activity.test.tsx`
- Modify: `frontend/src/App.tsx` (route `activity`), `frontend/src/components/Layout.tsx` (menu link "Activity" right after "Outbox"), `frontend/src/pages/Profile.tsx` (+ test: after a save with `reopened > 0`, "Reopened 1 job that now passes your shortlist score." / "Reopened {n} jobs that now pass your shortlist score.")

**Interfaces:**
- Consumes: Task 1's `GET /activity` and types; Task 2's `ProfileView.reopened`.
- Page: range buttons Today / Last 7 days / All; filter buttons All / Emails / WhatsApp / Follow-ups / Replies / Searches; the summary line ("Today: 3 emails sent · 1 follow-up · 0 replies · 2 WhatsApp sent · 1 failed", zero parts kept so the user sees the zeros); a "Coming up" card; then the items, newest first, each with its NZ time, a plain-word status ("Email sent", "Email failed", "Follow-up 1 sent", "WhatsApp sent", "WhatsApp failed", "Reply", "Bounced", "Search"), job title and company linking to `/jobs/{application_id}` when there is one, a "Speculative" label for speculative jobs, "to {address}", "job from: {job_source}", "email found in: {address_source}", "sent by Auto mode" or "approved by you", the WhatsApp text, the error when failed, and for searches each source with its count and status. Refreshes every 60 seconds.

- [ ] **Step 1: Failing tests** in `Activity.test.tsx` (mocked fetch): `shows emails with where the job and address came from`, `shows failed WhatsApp updates with the reason`, `filters change the request`, `links items to their job`, `shows the coming-up list`, `shows a plain message when nothing happened` (Review Focus 5: "Nothing has happened in this period yet."). Plus the Profile reopened-message test.
- [ ] **Step 2: Run** `cd frontend && timeout 600 npx vitest run src/pages/Activity.test.tsx src/pages/Profile.test.tsx` → FAIL.
- [ ] **Step 3: Implement** after regenerating `api.ts` from a dump: `cd backend && .venv/Scripts/python -c "import json; from app.main import create_app; print(json.dumps(create_app().openapi()))" > <scratchpad>/openapi.json`, then `cd frontend && npx openapi-typescript <scratchpad>/openapi.json -o src/types/api.ts`.
- [ ] **Step 4: Run** `npx vitest run` (all) and `npm run build` → PASS.

---

### Task 4: the current profile's settings, live check and docs

**Files:**
- Modify: `README.md` (an "Activity page" paragraph; reopening when the score is lowered), `docs/PROCESS_FLOW.md` (the activity rules and the reopen rule, matching the code)
- Data (the user's database, through the app's own code, not SQL): the current profile's settings from the spec

- [ ] **Step 1:** Update the two docs to match Tasks 1–3 exactly; keep the user's existing text.
- [ ] **Step 2:** Apply the current profile's settings with the app's own services in one script (read the current profile and Auto mode settings first; send every field back, since `PUT /auto-mode` is a full replace): shortlist score 55; Auto mode minimum score 55; add "developer", "full stack", "software engineer" to the words to avoid; Google Maps outreach on, 5 a day, business types = `business_types_suggested`; areas unchanged. Print the reopened count and the new settings (no contact details).
- [ ] **Step 3:** Read `GET /activity?range=week` in-process against the user's database (read-only) and confirm it lists the demo email, the two queued WhatsApp updates with their error, and the last searches.

---

### Task 5: Suggest business types from the resume (added 28 Nov at the user's request: "get suggestion from added resume")

**Files:**
- Create: `backend/app/chains/business_types_chain.py`
- Modify: `backend/app/chains/manager.py` (`get_business_types_chain(settings) -> BusinessTypesChain | None`, small model, low effort; None without a Claude key), `backend/app/services/auto_service.py` (`_suggested_business_types`)
- Test: `backend/tests/unit/test_chains/test_business_types_chain.py`, `backend/tests/integration/test_auto_mode.py` (add)

**Interfaces:**
- `BusinessTypesChain(llm).run(titles: list[str], skills: list[str]) -> list[str]`: up to 5 Google Maps business categories where someone with these roles could work (for example "IT support company"), each 1–60 characters, cleaned with the existing `clean_business_types`; the input is the resume profile's titles and skill names only (never contact details), treated as data.
- `_suggested_business_types` keeps today's rule first (the resume profile's industries). When that gives nothing, it reads a cached list from the newest base resume's `content.business_types_suggested`; if there is no cached list and the chain exists, it runs the chain once, stores the result there, and returns it. Without a chain: an empty list, as today. A chain failure returns an empty list and stores nothing.

- [ ] **Step 1: Failing tests:** `test_chain_returns_clean_business_types` (scripted LLM; input holds only titles and skills); `test_suggestions_come_from_titles_when_the_resume_lists_no_industries` (scripted chain → `GET /auto-mode` returns its list); `test_suggestions_are_cached_on_the_resume` (second GET makes no chain call); `test_industries_still_come_first`; `test_no_key_means_no_suggestions`.
- [ ] **Step 2–4:** Run (FAIL), implement, run the files + full backend suite + ruff (PASS).

Then Task 4's settings step runs with `business_types` = the new suggestions (keeping the saved "Mobile Device Management (MDM) Technician" first if it isn't among them).
