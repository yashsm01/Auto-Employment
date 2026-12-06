# Agents Part 2: The Agents Page (Read-Only) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new **Agents** page shows the whole workflow top to bottom: the timetable, the five agents in
order with the two approval gates between them, each agent's latest run, and that run's steps live.

**Architecture:**
- **Backend:** `GET /agents` returns the timetable and one card per agent. A card holds the agent's
  friendly name, its step list (from `steps.py`), and its latest `graph_runs` row with that run's
  `agent_steps`.
  - Page metadata (order, names, one-line run summaries) lives in one new module,
    `graphs/catalog.py`.
  - Run rows are read by `runs_repo`, through `agent_service`.
- **Frontend:**
  - an `/agents` route and nav item
  - a polling hook: 2 s while a run is running, 30 s otherwise
  - the page reuses `GET /auto-mode` for the two approval gates

**Tech Stack:** FastAPI, psycopg3, Pydantic; React, React Query, Vitest, openapi-typescript.

**Spec:** `docs/superpowers/specs/2026-12-06-langgraph-agents-design.md`, sections 5.8 (`GET /agents`) and
5.9 (the page), part 2 of section 9.

## Calls this plan makes (the spec leaves them open)

- **Only Resume has a step list today.**
  - Job Finder and Prep get theirs in part 3, and Outreach and Follow-up in part 4. Until then their
    cards show their latest run, if any, with a note.
  - Old runs from before step logging show "No step log for this run."
- **No pause flag yet.** The `agent_settings` table and the Pause and Run now buttons come in part 5. The
  page is read-only.
- **No manager card yet.** The manager graph is part 5, so the top card is the **Timetable**.
- **The gates reuse `GET /auto-mode`.** The page does not copy those settings into `GET /agents`.
- **The page polls `GET /agents` only.** The part 1 steps API stays for later use, such as a run's
  history.

## Global Constraints

- **No database change in part 2:** no migration.
- **Layers:**
  - SQL only in `repositories/`.
  - Routes call services, and may read graph metadata from `graphs/` as the part 1 steps route does.
- **Read-only:** no new write routes and no Run now or Pause buttons.
- **Friendly names, in this order:**
  - `lead` → `Job Finder`
  - `resume` → `Resume`
  - `outreach` → `Outreach`
  - `follow_up` → `Follow-up`
  - `prep` → `Prep`
- **The route and nav:** route `/agents`, nav label `Agents`, placed right after `Pipeline`.
- **Polling:** every `2000` ms while any agent's latest run is `running`, otherwise every `30000` ms.
- **Times** are shown in `Pacific/Auckland`.
- **Frontend types** come from an OpenAPI dump of `create_app().openapi()`.
  - Never use `npm run gen:types`.
  - Never call ports 8000 or 3010.
- **Tests:**
  - Run backend tests from `backend/`, in the foreground, with `timeout 900 .venv/Scripts/python -m pytest …`.
  - Never run two pytest sessions at once.
  - The full-suite baseline is 10 date-dependent failures: 9 in `test_calls_flow.py` and 1 in
    `test_outbox_flow.py`.
- **Git:** no `git add`, commit, checkout, restore, reset, stash or clean. The user commits.
- **Formatting:** `ruff check` only. No formatter on files you did not create.
- **No emoji in the UI.** Words carry the meaning, and colour only reinforces it.

## Review Focus

1. **A step left `running` by a cut-off run.** Its run is `error` with `Abandoned: run did not finish`.
   The step shows `Stopped before it finished`, not as running, and the page does not poll fast. Test in
   Task 2.
2. **Runs with no step log.** These are old resume runs, and every lead and prep run today. They show
   their status and summary with `No step log for this run.`, or the not-rebuilt note, never a broken or
   empty step list. Tests in Tasks 1 and 2.
3. **A run whose job was deleted** (`application_id` is null). The card has no job line and the request
   does not fail. Test in Task 1.
4. **A lead run whose `output` is from older code or empty** gives `0 new jobs, 0 shortlisted`, not a
   500. Test in Task 1.
5. **Polling speed** goes to 2 s while a run is running and back to 30 s when it finishes. Test in
   Task 2.

---

### Task 1: `GET /agents`

**Files:**
- Create:
  - `backend/app/graphs/catalog.py`
  - `backend/tests/unit/test_agent_catalog.py`
- Modify:
  - `backend/app/repositories/runs_repo.py`
  - `backend/app/services/agent_service.py`
  - `backend/app/schemas/agents.py`
  - `backend/app/api/agents.py`
  - `docs/FOLDER_STRUCTURE.md`: add `graphs/catalog.py`
- Test: `backend/tests/integration/test_agents_api.py`. Reuse its fixtures: `client`, `conn`, `settings`,
  `ai`, `approve_without_queue` and `_resume_run`.

**Interfaces:**
- Consumes (part 1):
  - `agent_runner.AGENTS`
  - `step_log.StepInfo(label, kind, summary)`
  - `resume.steps.STEPS`
  - `agent_steps_repo.since(conn, run_id, after)`
  - the `AgentStep` schema
- **Produces in `graphs/catalog.py`:**
  - `PAGE_AGENTS: tuple[tuple[str, str], ...]`: the five `(name, friendly name)` pairs, in the order
    above.
  - `steps_of(name: str) -> dict[str, StepInfo]`: `AGENTS[name].steps`, or `{}` for an agent not on
    `run_agent`.
  - `run_summary(graph: str, status: str, output: dict[str, Any]) -> str | None`:
    - `None` unless `status == "ok"`
    - **lead:** `"{new_jobs} new job(s), {shortlisted} shortlisted"`, plus `", {n} source(s) failed"`
      when `output["errors"]` is non-empty. Each count is singular when it is 1. A missing key counts
      as 0.
    - **resume:** `"CV saved and ready to review"` when `output.get("resume_id")`, else `"Finished"`.
    - **prep:** `"{facts} fact(s) found"`.
    - **any other graph:** `"Finished"`.
- **Produces in `runs_repo`:** `latest_runs(conn, graphs: list[str]) -> dict[str, dict[str, Any]]`.
  - The newest row per graph, keyed by graph name, using `distinct on (graph)` ordered by
    `started_at desc, id desc`.
  - Columns: `id, graph, status, error, output, started_at, finished_at`, plus `job_title` and
    `company`. These come from left joins `applications → jobs → companies`, the way `applications_repo`
    joins them.
- **Produces in `agent_service`:** `latest_runs(conn, names: list[str]) -> dict[str, dict[str, Any]]`.
  It returns the repo rows, each with an extra key `steps` set to `agent_steps_repo.since(conn, id, 0)`.
- **Produces these schemas in `schemas/agents.py`:**
  - `StepPlan`: `node: str`, `label: str`, `kind: Literal["step", "ai", "check"]`
  - `AgentRun`: `id: UUID`, `status: Literal["running", "ok", "error"]`, `started_at: datetime`,
    `finished_at: datetime | None`, `summary: str | None`, `error: str | None`, `job: str | None`,
    `steps: list[AgentStep]`
  - `AgentCard`: `name: Literal["lead", "resume", "outreach", "follow_up", "prep"]`, `label: str`,
    `steps: list[StepPlan]`, `latest_run: AgentRun | None`
  - `Timetable`: `search_hour: int`, `scheduler_on: bool`
  - `AgentsView`: `timetable: Timetable`, `agents: list[AgentCard]`
- **Produces the route:** `GET /agents -> AgentsView`.
  - `job` is `"{job_title} at {company}"`, or `job_title` alone when there is no company, or `None`.
  - `timetable` comes from `Settings.daily_search_hour` and `Settings.scheduler_enabled`.
  - Move the row-to-`AgentStep` mapping inside the existing steps route into one helper, and use it in
    both routes.

- [ ] **Step 1: Write the failing tests.**
  - `tests/unit/test_agent_catalog.py`:
    - `test_the_page_lists_the_five_agents_in_order`:
      - `[n for n, _ in PAGE_AGENTS] == ["lead", "resume", "outreach", "follow_up", "prep"]`
      - the labels are `["Job Finder", "Resume", "Outreach", "Follow-up", "Prep"]`
      - `steps_of("resume") is resume_steps.STEPS`
      - `steps_of("lead") == {}`
    - `test_lead_summary_counts_jobs_and_failed_sources`:
      - `{"new_jobs": 4, "shortlisted": 2, "errors": []}` → `"4 new jobs, 2 shortlisted"`
      - with `errors: ["trademe: HTTP 401"]` → `"4 new jobs, 2 shortlisted, 1 source failed"`
      - two errors → `"…, 2 sources failed"`
      - `{"new_jobs": 1, "shortlisted": 1}` → `"1 new job, 1 shortlisted"`
      - `{}` → `"0 new jobs, 0 shortlisted"` (Review Focus 4)
    - `test_resume_and_prep_summaries`:
      - resume `{"resume_id": "x"}` → `"CV saved and ready to review"`, and resume `{}` → `"Finished"`
      - prep `{"facts": 1}` → `"1 fact found"`, and `{"facts": 3}` → `"3 facts found"`
    - `test_only_finished_runs_get_a_summary`: status `"running"` or `"error"` → `None`.
  - `tests/integration/test_agents_api.py`:
    - `test_agents_lists_the_five_agents_in_order(client, settings)`, on an empty database:
      - names and labels as above
      - the resume card's `steps == [{"node": n, "label": i.label, "kind": i.kind} for n, i in STEPS.items()]`
      - every other card's `steps == []`
      - every `latest_run is None`
      - `timetable == {"search_hour": settings.daily_search_hour, "scheduler_on": settings.scheduler_enabled}`
    - `test_the_latest_resume_run_comes_with_its_job_and_steps`:
      1. After `_resume_run`, the resume card's `latest_run` has the run's `id`, `status == "ok"`,
         `finished_at` set and `summary == "CV saved and ready to review"`.
      2. `job == f"{title} at {company}"`, read for that application with SQL.
      3. Its step nodes equal `list(STEPS)`, all `done`.
    - `test_only_the_newest_run_of_an_agent_is_shown`:
      1. Insert two `lead` runs with SQL, both `ok`: one started an hour ago, one now, with output
         `{"new_jobs": 4, "shortlisted": 2, "errors": []}`.
      2. The lead card shows the newer `id`, with `summary == "4 new jobs, 2 shortlisted"` and
         `steps == []`.
    - `test_a_failed_run_shows_its_error_and_steps`:
      1. Insert a `resume` run with `status 'error'` and `error 'Boom'`, plus two `agent_steps` rows:
         `load_application` done and `prepare_sections` with error `Boom`.
      2. The card shows `status "error"`, `summary None`, `error "Boom"`, and step statuses
         `["done", "error"]`.
    - `test_a_run_whose_job_was_deleted_has_no_job` (Review Focus 3): a `resume` run with a null
      `application_id` gives `job is None`, with status 200.
- [ ] **Step 2: Run them.**
  - Command: `timeout 900 .venv/Scripts/python -m pytest tests/unit/test_agent_catalog.py tests/integration/test_agents_api.py -v`
  - Expected: FAIL, because the import and route are missing.
- [ ] **Step 3: Implement.**
  1. `catalog.py`
  2. `runs_repo.latest_runs`
  3. `agent_service.latest_runs`
  4. the schemas
  5. the route and the shared step helper
  6. the `FOLDER_STRUCTURE.md` line
- [ ] **Step 4: Run them again, then the full suite and `ruff check .`.** Expected: PASS, apart from the
  10 baseline failures.
- [ ] **Step 5: Checkpoint.** The user commits.

### Task 2: The Agents page

**Files:**
- Modify:
  - `frontend/src/types/api.ts`: regenerate it
  - `frontend/src/App.tsx`: add the route `agents`
  - `frontend/src/components/Layout.tsx`: add `Agents` after `Pipeline`
- Create:
  - `frontend/src/api/agents.ts`
  - `frontend/src/hooks/useAgents.ts`
  - `frontend/src/pages/Agents.tsx`
  - the tests `frontend/src/pages/Agents.test.tsx`, `frontend/src/hooks/useAgents.test.ts` and
    `frontend/src/components/Layout.test.tsx`

**Interfaces:**
- Consumes:
  - Task 1's `GET /agents` and its schemas `AgentsView`, `AgentCard`, `AgentRun`, `AgentStep`,
    `StepPlan` and `Timetable`
  - the existing `getAutoMode()` from `api/settings.ts`, with query key `["auto-mode"]`, as
    `Settings.tsx` uses it
- **Produces in `api/agents.ts`:** the type aliases for those schemas, and `getAgents(): Promise<AgentsView>`.
- **Produces in `hooks/useAgents.ts`:**
  - `refreshEvery(view: AgentsView | undefined): number`: `2000` if any card's `latest_run?.status === "running"`,
    else `30000`
  - `useAgents()`: query key `["agents"]`, `refetchInterval: (query) => refreshEvery(query.state.data)`
- **Produces `pages/Agents.tsx`, laid out top to bottom.** Follow `Activity.tsx` for the card styles,
  `StatusChip`, `ErrorNotice` and the `Pacific/Auckland` formatters.
  1. **Heading** `Agents`, with the line `What each agent did last, step by step. This page refreshes on its own.`
  2. **The Timetable card.**
     - When `scheduler_on`, it reads `Daily search at {h} · every 15 minutes: tailoring, the outbox and deep searches · your summary at 6:00pm`.
       `{h}` is `search_hour` on a 12-hour clock: `7` → `7:00am`, `13` → `1:00pm`, `12` → `12:00pm`,
       `0` → `12:00am`.
     - Otherwise it reads `The timetable is switched off, so nothing runs on its own.`
  3. **The cards in order,** with a hand-off chip `status: <value>` between them:
     - the Job Finder card, then `status: shortlisted`
     - the **Approve the job** gate, then `status: tailoring`
     - the Resume card, then `status: ready`
     - the **Approve the CV** gate, then `status: approved`
     - the Outreach card, then `status: sent`
     - the Follow-up card
     - the Prep card, with the line `Starts from approved jobs when Deep search is on.`
  4. **The gate text:**
     - **Approve the job**, with Auto mode on: `Auto mode approves jobs scoring {min_score} or more, up to {daily_limit} a day.`
       Off: `You approve jobs on the Shortlist page.`
     - **Approve the CV**, with Auto mode on: `Auto mode approves the tailored CV.` Off:
       `You check the CV on the Resume review page.`
  5. **Each agent card.**
     - **The header:** the friendly name, plus a status chip for the latest run:
       - `Running`: the whole card also gets the brand ring
       - `Finished`: tone `ok`
       - `Failed`: tone `bad`
     - **The run line:**
       - While running: `Started {day, time}`.
       - When finished: `Last run {day, time} · took {duration}`, where `{duration}` is `{s}s` under a
         minute, else `{m} min {s}s`.
       - Then `job` when it is set, then `summary`, or `error` for a failed run.
     - **With no run:** `No runs yet.`
     - **With `steps` empty:** `Its steps will show here once it is rebuilt as an agent.`
     - **Otherwise,** an ordered list of the planned steps. Each step's state comes from the latest
       run's step row for that node (the last one, if a node repeats):
       - **done:** its summary
       - **running, in a running run:** `Working…`, plus `aria-current="step"` and the brand
         highlight
       - **running, in a run that is not running:** `Stopped before it finished` (Review Focus 1)
       - **error:** its error text
       - **no row:** muted, with no text
     - **When the run has no step rows** but the agent has a step list: `No step log for this run.`
       (Review Focus 2).
     - **Step kind tags:** `ai` gets the tag `AI decides`, `check` gets `Code check`, and `step` gets
       none.
  6. **If `GET /agents` fails,** show `ErrorNotice`, as other pages do.

- [ ] **Step 1: Regenerate the types.**
  1. From `backend/`: `.venv/Scripts/python -c "import json; from app.main import create_app; print(json.dumps(create_app().openapi()))" > <scratchpad>/openapi.json`
  2. From `frontend/`: `npx openapi-typescript <scratchpad>/openapi.json -o src/types/api.ts`

  The diff shows only additions for `GET /agents` and the new schemas.
- [ ] **Step 2: Write the failing tests.**
  - `useAgents.test.ts`, "refreshes fast only while a run is running" (Review Focus 5):
    - `refreshEvery(undefined) === 30000`
    - a view with every run `ok` or `null` → `30000`
    - one `running` run → `2000`
  - `Layout.test.tsx`, "puts Agents right after Pipeline":
    - the first two nav links are `Pipeline` and `Agents`
    - `Agents` links to `/agents`
    - mock the routes `Layout` fetches for its counts
  - `Agents.test.tsx`. Each test mocks `GET /agents` and `GET /auto-mode`, using a builder for an
    `AgentsView` with the five cards.
    - "shows the agents in order with the gates between them": the card headings are in the order of
      the friendly names, and with Auto mode off both "off" gate texts show.
    - "explains what Auto mode approves": `enabled: true, min_score: 80, daily_limit: 5` →
      `Auto mode approves jobs scoring 80 or more, up to 5 a day.` and
      `Auto mode approves the tailored CV.`
    - "shows the timetable": `search_hour: 7` →
      `Daily search at 7:00am · every 15 minutes: tailoring, the outbox and deep searches · your summary at 6:00pm`.
      With `scheduler_on: false` → `The timetable is switched off, so nothing runs on its own.`
    - "shows the last resume run with its steps":
      - an `ok` run started `2026-12-06T01:00:00Z` and finished 42 s later
      - `job` and `summary` are visible
      - `took 42s` is visible
      - each step's summary is visible
      - the fact-check step has the tag `Code check`
    - "highlights the step that is running":
      - a `running` run whose second step row is `running`
      - the card shows `Running`
      - that step shows `Working…` and has `aria-current="step"`
    - "a step left running by a cut-off run shows as stopped" (Review Focus 1): a run with
      `status: "error"`, `error: "Abandoned: run did not finish"`, and a step row still `running` →
      `Stopped before it finished`, and no element has `aria-current="step"`.
    - "agents not rebuilt yet show their last run without steps" (Review Focus 2):
      - a lead `ok` run with `summary: "4 new jobs, 2 shortlisted"` and `steps: []`
      - the summary shows
      - `Its steps will show here once it is rebuilt as an agent.` shows
    - "an old resume run with no step log says so": the resume card has a run with `steps: []` →
      `No step log for this run.`
    - "an agent with no runs says so": the outreach card → `No runs yet.`
- [ ] **Step 3: Run them.** `npm test`. Expected: FAIL.
- [ ] **Step 4: Implement** the API function, the hook, the page, the route and the nav link.
- [ ] **Step 5: Run `npm run build` and `npm test`.** Expected: PASS.
- [ ] **Step 6: Checkpoint.** The user commits.

## After the last task: hand-off

- **No migration.** Restart the backend from the venv so `GET /agents` exists, then open **Agents**.
- **Update `docs/WORK_STATUS.md` and `docs/MAIN_PLAN.md`:** part 2 is done, and part 3 (Job Finder and
  Prep on `run_agent`) is next.
