# Agents Part 3: Job Finder and Prep as Agents, with Their AI Loops — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Job Finder (`lead`) and Prep (`prep`) run through `run_agent` with saved progress and a step log,
like Resume. Each gets its AI-decided loop:
- **Job Finder:** extra searches when fewer than 3 jobs are shortlisted.
- **Prep:** research rebuilt as a graph cycle.

**Architecture:**
- **Graphs:**
  - Both graphs take their dependencies through LangGraph's `context_schema` and `Runtime`.
  - Each node is wrapped in `logged_step`, and each agent gets a `steps.py` with its page labels.
  - Both are registered in `agent_runner.AGENTS`, so the Agents page shows their steps with no frontend change.
- **Counters move into graph state:** spending, rounds and the AI-scoring count. A resumed run therefore
  cannot pass a limit.
- **Job Finder's loop:**
  - an AI node (`suggest_searches`) and a code node (`search_more`)
  - `search_more` hands new jobs back to the existing `dedupe → enrich → prefilter → score` steps
- **Prep's loop:** `check_gaps → explore (AI) → research (code) → check_gaps`.
- **Old runner:** `graphs/runner.py` is removed once nothing uses it.

**Tech Stack:** Python 3.12, FastAPI, psycopg3, LangGraph 1.2.x with `langgraph-checkpoint-postgres` 3.2.1, Pydantic.

**Spec:** `docs/superpowers/specs/2026-12-06-langgraph-agents-design.md`.
- Sections: 5.2–5.5 (runner, saver, safe re-runs, carry on), 6 (errors and budget), 7 (the AI loops) and
  8 (testing).
- Part 3 of section 9.

## Calls this plan makes

1. **The AI's extra searches use Google Maps and Trade Me.** You chose this on 2026-12-07.
   - Gmail alerts and employer websites are read in full once per run, so new search words cannot change them.
   - An extra round never reads those sources again. Reading Gmail alerts again would also pay the AI
     again to read the emails.
   - With Trade Me not connected, the AI suggests Google Maps searches only.
2. **Job Finder carries on a failed or cut-off run from the same NZ day,** including from the Run button.
   - Starting over would skip jobs the failed run already stored, because stored jobs count as seen.
   - A failed run's saved progress from an earlier day is cleared at the next run.
3. **A Prep pack cut off by a restart goes back in the queue and carries on.**
   - Before this, it failed with "Deep search was interrupted. Try again."
   - A pack that fails with an error stays failed, and its saved progress is deleted at once. Try again
     makes a new pack, so that progress would never be used.
4. **Prep's AI research choices are saved as notes on the pack,** one line each. No migration.
5. **The AI nodes use the provider's structured output** with an "empty" or "done" answer, the way
   Prep's explore chain already works.
   - The spec mentions `tool_choice: auto`, but the app's provider has no tool calling.
   - Adding tool calling would change no behaviour.
6. **Limits on Job Finder's extra searches:**
   - **AI scoring limit:** shared with the rest of the run (`max_ai_scores_per_run`, 30, across all rounds
     and across a resume). After that, jobs are scored by keywords, which is free.
   - **Google Maps:** shares the daily limit (`max_nearby_searches_per_day`) with the 7am discovery. At
     most 3 Google Maps searches per round.
   - **Websites:** at most `max_employer_sites_per_run` new employer websites read per round.
7. **Job Finder reports AI tokens, not dollars, as Resume does.** Pricing every agent in one place is
   left for a later part.
8. **Job Finder's state keeps job drafts,** as Resume's keeps its job. It does not shrink to ids. Threads
   are deleted after success, so saved state never piles up.
9. **Some daily Google Maps work stays outside the Job Finder graph:**
   - the 7am Google Maps discovery, which runs before the graph
   - Google Maps outreach, which runs after it

   The manager (part 5) can fold them in.
10. **`graphs/runner.py` is deleted** when Prep moves. `GraphRunResult` and `failed_node` move into
    `agent_runner.py`.

## Global Constraints

- **No database change in part 3:** no migration.
- **Layers** (`ARCHITECTURE.md`):
  - SQL only in `repositories/`.
  - External HTTP only in `providers/`.
  - `graph.py` is wiring only, with one node per file in `nodes/` and branch decisions in `routes.py`.
  - Services never import graphs.
- **Dependencies:**
  - Nodes take `(state, runtime: Runtime[XDeps])` and read `runtime.context`.
  - `config["configurable"]["deps"]` and the `get_deps` helpers are removed.
  - Each `Deps` dataclass gains `run_id: UUID | None = None`.
- **Threads:**
  - Job Finder: `lead:<NZ date>`, with the date as `YYYY-MM-DD`, passed in the graph input as `day`.
  - Prep: `prep:<pack_id>`.
- **Limits:**
  - Job Finder: at most `2` extra rounds, run only when fewer than `3` jobs are shortlisted, up to `3`
    phrases and `3` employer kinds per round.
  - Prep research: at most `3` steps (`Budget.max_explore`), within the run's spending limit.
  - `RECURSION_LIMIT` stays `50`.
- **Counters live in state, never only in deps:**
  - rounds
  - searches tried
  - Prep's `Budget`
  - the AI-scoring report
- **Never scrape or fetch SEEK, LinkedIn or Indeed.** AI suggestions that name them, or that contain web
  addresses, are dropped by code.
- **An AI-decided step can never send, queue or contact anything.**
- **AI and secrets:**
  - AI clients only from `Settings`.
  - Tests use `tests/fakes.py` (`ScriptedLLM`), never a paid API.
  - Never read or print `backend/.env`.
- **Tests:**
  - Run backend tests from `backend/`, in the foreground, with `timeout 900 .venv/Scripts/python -m pytest …`.
  - Never run two pytest sessions at once.
  - The full-suite baseline is 10 date-dependent failures: 9 in `test_calls_flow.py` and 1 in
    `test_outbox_flow.py`.
  - Integration tests that run an agent use the `saver` fixture from `tests/conftest.py`.
- **Git:** no `git add`, commit, checkout, restore, reset, stash or clean. The user commits.
- **Formatting:** `ruff check` only. No formatter on files you did not create.
- **Run output keys stay.** Today's lead keys (`fetched`, `new_jobs`, `scored`, `ai_scored`,
  `keyword_scored`, `input_tokens`, `output_tokens`, `shortlisted`, `employers_researched`, `errors`,
  `sources`) and prep keys (`pack_id`, `cost_usd`, `facts`, `stopped_by`) keep their names and meaning.
  The Activity page, `catalog.run_summary` and the shortlist notification read them.
  - The `dropped` key (what a search dropped and why) comes from the Jobs page work
    (`docs/superpowers/specs/2026-12-07-jobs-list-design.md`), which is built before this part.
  - `dedupe` adds this round's counts to `dropped` in state, and `summarise` returns the totals.
- **This plan starts after the Jobs page is built.** Re-read `lead_service.clean`'s return value before
  Task 1. It is a `CleanResult(jobs, dropped)`, and `dropped` has seven keys: `already_seen`, `repeat`,
  `closed`, `avoided_title`, `low_pay`, `outside_nz` and `wrong_region`.
- **Places (from `2026-12-07-places-search-check-and-jobs-page.md`):** searches use what the user ticked,
  never the expanded towns. A Google Maps search place comes from `nz_places.search_place`, and the first
  place is `nz_places.origin_town`-style: the first ticked place that is not remote.

## Review Focus

1. **A step that runs twice after a crash.** The window is between the step's commit and LangGraph's save.
   Re-running `enrich`, `prefilter` or `score` must not lose stored jobs. It must not fail on the
   `applications (profile_id, job_id)` unique key, and it must not leave a passing job unshortlisted.
   Tests in Task 1.
2. **A limit after a resume.**
   - Job Finder's round count, the AI-scoring count and Prep's explore count come from state.
   - A run that is cut off mid-loop and carries on still stops at 2 rounds, 30 AI scores and 3 research steps.
   - Tests in Tasks 1, 2 and 4.
3. **Google Maps limits.** Extra rounds never go past `max_nearby_searches_per_day`, counted together with
   the 7am discovery. Hidden places stay hidden. Test in Task 2.
4. **A Prep pack cut off by a restart.**
   - It goes back to `queued`, and the next queue run carries on without paying for finished AI steps.
   - A pack that failed with an error leaves no saved thread behind.
   - Tests in Task 3.
5. **Sources read once per run are never read again** in an extra round, even on a resumed run: Gmail
   alerts, employer websites and careers boards. Test in Task 2.

---

### Task 1: Job Finder on `run_agent`

**Files:**
- Create: `backend/app/graphs/lead/steps.py`, `backend/tests/unit/test_lead_steps.py`
- Modify:
  - Job Finder graph: `backend/app/graphs/lead/{deps,state,graph}.py`, every file in `backend/app/graphs/lead/nodes/`
  - Runner and saver: `backend/app/graphs/agent_runner.py`, `backend/app/graphs/checkpoints.py`, `backend/app/graphs/runner.py`
  - Repositories: `backend/app/repositories/{runs_repo,applications_repo,jobs_repo}.py`
  - Services and chains: `backend/app/services/enrich_service.py`, `backend/app/chains/score_chain.py`
  - Worker: `backend/app/workers/lead_job.py`
  - Docs: `docs/FOLDER_STRUCTURE.md`
- Test: `backend/tests/integration/test_lead_graph.py`, `backend/tests/integration/test_checkpoints.py`. Also every test that calls `run_graph("lead", …)`:
  - `test_employer_details.py`
  - `test_search_sources.py`
  - `test_auto_mode.py`
  - `test_employers_api.py`
  - any others `grep -rn 'run_graph("lead"' tests` finds

**Interfaces:**
- Consumes (part 1):
  - `agent_runner.run_agent(name, graph_input, deps, saver, *, fresh=False) -> GraphRunResult`
  - `step_log.logged_step(node, fn, info)`
  - `StepInfo(label, kind, summary)`
  - `checkpoints.open_saver(database_url)`
  - the `saver` test fixture
- Produces:
  - **Graph:**
    - `AGENTS["lead"]`, with `thread_id = lambda graph_input: f"lead:{graph_input['day']}"`
    - `lead.graph.build(checkpointer=None)`
    - `lead.steps.STEPS: dict[str, StepInfo]` and `lead.steps.summarise(state) -> dict`
    - `LeadState` gains:
      - `day: str`
      - `fetched_count: int`
      - `new_jobs: int`
      - `scored_count: int` (now the total across rounds)
  - **Runner:** `agent_runner.clear_old_threads(conn, saver, name: str, keep: str) -> int`, which deletes the
    saved threads of this agent's failed runs other than `keep` and returns how many.
  - **Repositories:**
    - `runs_repo.failed_threads(conn, graph: str, keep: str) -> list[str]`: distinct non-null `thread_id`
      of runs with `status = 'error'`, other than `keep`.
    - `applications_repo.for_jobs(conn, profile_id, job_ids: list[UUID]) -> dict[UUID, dict]`: job id →
      `{"id", "status"}` for jobs that already have an application for this profile.
    - `jobs_repo.ids_by_hash(conn, hashes: list[str]) -> dict[str, UUID]`.
  - **Scoring chain:**
    - `FallbackScoreChain.report()` gains `"ai_calls"`.
    - New `FallbackScoreChain.carry_on(report: dict) -> None` sets every counter and the token totals from
      an earlier report. It sets them, it does not add, so calling it with the chain's own report changes
      nothing.

- [ ] **Step 1: Write the failing tests.**

  Unit, in `tests/unit/test_lead_steps.py`:
  - `test_lead_thread_id_is_the_nz_day`:
    `AGENTS["lead"].thread_id({"profile_id": "p", "day": "2026-12-07"}) == "lead:2026-12-07"`.
  - `test_summarise_keeps_todays_output_keys`: `summarise` of a state with 2 fetched, 1 stored, 1 passed and
    one source report has every key listed in Global Constraints. `new_jobs == 1`, `shortlisted == 1`.
  - `test_every_lead_node_has_a_step`: `set(STEPS) == set(lead_graph.build().nodes) - {"__start__"}`.

  Unit, for `FallbackScoreChain` (with the existing score-chain unit tests):
  - `test_carry_on_keeps_the_ai_limit_across_a_resume`: a chain with `limit=2` given
    `carry_on({"ai_calls": 2, "ai_scored": 2, "keyword_scored": 0, "input_tokens": 10, "output_tokens": 5, "errors": []})`
    scores the next job by keyword. Its `report()["input_tokens"] == 10`.

  Integration, in `test_lead_graph.py`. Switch the file to `run_agent("lead", {"profile_id": PROFILE_ID, "day": DAY}, deps, saver)`:
  - `test_a_failed_lead_run_carries_on_without_fetching_again`:
    1. A source counts its `search` calls. The score chain raises `RuntimeError` on its first call only.
    2. First run: `status == "error"`. Its `agent_steps` show `fetch_jobs` done and `score` error.
    3. Second run, same day: `status == "ok"`, `output["resumed"] is True`, the source was called once in
       total, and the job is shortlisted.
  - `test_running_enrich_prefilter_and_score_twice_changes_nothing`:
    1. Call each node function directly, twice, with the same state and a `SimpleNamespace(context=deps)`
       runtime. Commit between the calls.
    2. The second `enrich` returns the same job ids.
    3. The second `prefilter` and `score` add no application rows and raise nothing.
    4. The second `score` returns the same `passed_ids`.
  - `test_old_failed_lead_threads_are_cleared`:
    1. A run on day `"2026-12-01"` fails, so its thread is saved.
    2. `agent_runner.clear_old_threads(conn, saver, "lead", "lead:2026-12-07")` returns `1`.
    3. Afterwards `saver.get_tuple({"configurable": {"thread_id": "lead:2026-12-01"}}) is None`.
  - `test_fetch_jobs_marks_checked_employers_in_its_step`: an `EmployerSitesSource` fake's `checked`
    employers have `last_checked` set when `fetch_jobs` finishes, even if a later step fails.

  Integration, in `test_checkpoints.py`:
  - `test_a_full_lead_state_round_trips_through_the_saver`: a state holding `ResumeProfile`,
    `SearchPreferences`, `JobDraft` and `StoredJob` values comes back equal through `open_saver`'s
    serializer.

- [ ] **Step 2: Run them and see them fail.**

  Run: `timeout 900 .venv/Scripts/python -m pytest tests/unit/test_lead_steps.py tests/integration/test_lead_graph.py tests/integration/test_checkpoints.py -q`

  Expected: FAIL (no `lead.steps`, no `AGENTS["lead"]`).

- [ ] **Step 3: Move the graph to `Runtime` and `logged_step`.**
  - `LeadDeps` loses `get_deps` and gains `run_id`.
  - Every node becomes `run(state, runtime: Runtime[LeadDeps])`.
  - `build(checkpointer=None)` uses `StateGraph(LeadState, context_schema=LeadDeps)`, an edge from
    `START`, and `g.add_node(name, logged_step(name, fn, STEPS[name]))` for every node.
  - Node behaviour that changes:
    - **Running totals:** `fetch_jobs` and `enrich` add to `fetched_count` and `new_jobs`. `score` adds to
      `scored_count` and appends to `passed_ids` (it no longer replaces them). Later rounds need this.
    - **`fetch_jobs` marks checked employers:** it calls `employer_service.mark_checked` for every
      `EmployerSitesSource` in `deps.sources` whose `checked` list is not empty, in its own step.
      `lead_job` no longer does this after the run.
    - **`enrich` keeps already-stored jobs:** `enrich_service.store_jobs` returns a `StoredJob` for every
      job it inserts, and also for one already stored under the same dedupe hash, using
      `jobs_repo.ids_by_hash`.
    - **`prefilter` and `score` skip jobs that already have an application,** using
      `applications_repo.for_jobs`. `score` adds a skipped job's application id to `passed_ids` when its
      status is `found`.
    - **`score` carries the AI-scoring count across a resume:** it calls `deps.score_chain.carry_on(state["score_report"])`
      before scoring when both exist, and stores the chain's `report()` back in state as `score_report`.

- [ ] **Step 4: Write `lead/steps.py` and register the agent.**

  The `STEPS` labels and kinds below are exact. The summaries are short, plain and use numbers, for
  example "34 jobs from 3 sources, 1 failed". The `dedupe` summary uses the dropped counts, for example
  "Kept 2 new jobs; 130 already seen, 2 outside your places".

  | Node | Label | Kind |
  |---|---|---|
  | `load_resume_profile` | Read your CV and search preferences | step |
  | `build_queries` | Build searches from your job titles and skills | step |
  | `fetch_jobs` | Get jobs from Trade Me, employer websites and Gmail alerts | step |
  | `dedupe` | Remove repeats and jobs that don't fit (outside your places, too old) | check |
  | `enrich` | Store the new jobs | step |
  | `prefilter` | Drop jobs with no skills in common with your CV | check |
  | `score` | AI scores each job against your CV | step |
  | `shortlist` | Put jobs above your score on the shortlist | step |
  | `enrich_shortlisted` | Look up the shortlisted employers | step |

  - `summarise(state)` returns today's `_summarise` keys from `runner.py`, built from the running totals.
    Remove `lead` from `runner._GRAPHS` and `runner._SUMMARIES`.
  - Add `AGENTS["lead"] = Agent(build=lead_graph.build, thread_id=…, summarise=lead_steps.summarise, steps=lead_steps.STEPS)`.
  - Add `("app.schemas.resume", "ResumeProfile")`, `("app.schemas.resume", "SearchPreferences")` and
    `("app.schemas.job", "StoredJob")` to `STATE_TYPES`.

- [ ] **Step 5: Run the search with `run_agent` in `lead_job.run_lead_search`.**
  - Inside the existing `httpx.Client` block, open `open_saver(settings.database_url)`.
  - Set `day` = today in `Pacific/Auckland` as `YYYY-MM-DD`.
  - Call `agent_runner.clear_old_threads(conn, saver, "lead", f"lead:{day}")`, then
    `run_agent("lead", {"profile_id": str(profile_id), "day": day}, deps, saver)` with no `fresh`.
  - `Conflict` still propagates. The scheduler and the `POST /runs/lead` route keep their behaviour and
    response shape.
  - The shortlist notification stays as it is.

- [ ] **Step 6: Change every `run_graph("lead", …)` test call to `run_agent`** with the `saver` fixture and
  a fixed `day`. Their assertions stay as they are.

- [ ] **Step 7: Run the focused tests, then the full suite.**

  Run: the Step 2 command and every test file changed in Step 6. Expected: PASS.

  Then run: `timeout 900 .venv/Scripts/python -m pytest -q` and `.venv/Scripts/python -m ruff check app tests`.

  Expected: 10 baseline failures only, and ruff clean.

- [ ] **Step 8: Docs.** In `docs/FOLDER_STRUCTURE.md`, add `lead/steps.py`. Then stop: the user commits.

### Task 2: Job Finder's extra searches (Google Maps and Trade Me)

**Files:**
- Create:
  - `backend/app/chains/search_ideas_chain.py`
  - `backend/app/graphs/lead/nodes/suggest_searches.py`
  - `backend/app/graphs/lead/nodes/search_more.py`
  - `backend/tests/unit/test_lead_routes.py`
- Modify:
  - Job Finder graph: `backend/app/graphs/lead/{deps,state,graph,routes,steps}.py`
  - Chains: `backend/app/chains/manager.py`
  - Services: `backend/app/services/{lead_service,employer_service,source_service}.py`
  - Job sources: `backend/app/providers/jobs/{base,trademe,example}.py`
  - Worker and page summary: `backend/app/workers/lead_job.py`, `backend/app/graphs/catalog.py`
  - Docs: `docs/FOLDER_STRUCTURE.md`
- Test:
  - `backend/tests/integration/test_lead_graph.py`
  - `backend/tests/unit/test_agent_catalog.py`
  - the lead-service unit tests

**Interfaces:**
- Consumes: Task 1's graph, `LeadState` totals and `steps.py`.
- Produces:
  - **Chain:**
    - `SearchIdeas(BaseModel)`: `job_phrases: list[str] = []`, `employer_kinds: list[str] = []`, `reason: str = ""`.
    - `SearchIdeasChain(llm).run(resume, prefs, tried: list[str], shortlisted: int, can_search_jobs: bool, can_search_maps: bool) -> SearchIdeas`.
    - `manager.get_search_ideas_chain(settings) -> SearchIdeasChain | None`, which uses `settings.scoring_model` with `effort="low"`.
  - **Cleaning:** `lead_service.clean_ideas(ideas, tried, can_search_jobs, can_search_maps) -> SearchIdeas`.
  - **Routes:**
    - `routes.MIN_SHORTLIST = 3` and `routes.MAX_EXTRA_ROUNDS = 2`.
    - `routes.after_score(state) -> Literal["suggest_searches", "shortlist", "end"]`.
    - `routes.after_suggest(state) -> Literal["search_more", "shortlist", "end"]`.
  - **Google Maps and employer websites:**
    - `employer_service.search_places(conn, profile_id, places, queries: list[str], today, daily_limit) -> tuple[list[UUID], dict]` stores the employers it finds and returns their company ids and one source-report entry. `discover` uses the same per-query helper.
    - `employer_service.site_employers(conn, profile_id, company_ids, limit) -> list[SiteEmployer]`.
    - `source_service.site_source(settings, client) -> Callable[[Sequence[SiteEmployer]], JobSource] | None`. `build_sources` uses the same factory.
  - **Job sources:** a class attribute `takes_keywords = True` on `TradeMeSource` and `ExampleJobSource`. Any other source counts as `False` (read with `getattr(source, "takes_keywords", False)`).
  - **`LeadDeps` gains:**
    - `ideas_chain: SearchIdeasChain | None = None`
    - `places: PlaceSearch | None = None`
    - `site_source: Callable[..., JobSource] | None = None`
    - `places_daily_limit: int = 0`
    - `sites_per_round: int = 8`
  - **`LeadState` gains:**
    - `extra_rounds: int`
    - `tried_searches: list[str]`
    - `ideas: SearchIdeas | None`
    - `ideas_done: bool`
    - `ideas_note: str`
    - `ideas_usage: dict[str, int]`
    - `extra_searches: list[dict]`
  - **Saver:** add `("app.chains.search_ideas_chain", "SearchIdeas")` to `STATE_TYPES`.

- [ ] **Step 1: Write the failing tests.**

  Unit, in `tests/unit/test_lead_routes.py`:
  - `test_three_shortlisted_goes_straight_to_the_shortlist`: `after_score({"passed_ids": [a, b, c], "extra_rounds": 0}) == "shortlist"`.
  - `test_fewer_than_three_asks_the_ai`: `after_score({"passed_ids": [a], "extra_rounds": 0}) == "suggest_searches"`.
  - `test_never_more_than_two_extra_rounds`: `after_score({"passed_ids": [a], "extra_rounds": 2}) == "shortlist"`, and with no `passed_ids` the result is `"end"`.
  - `test_no_ideas_stops_the_loop`: `after_score({"passed_ids": [], "extra_rounds": 1, "ideas_done": True}) == "end"`.
  - `test_after_suggest_runs_the_searches_only_with_ideas`:
    - `after_suggest` returns `"search_more"` when `state["ideas"]` has a phrase or a kind.
    - Otherwise it returns `"shortlist"` or `"end"`, by `passed_ids`.

  Unit, for `lead_service.clean_ideas`:
  - **It drops these suggestions:**
    - blank ones
    - ones over 80 characters
    - ones already in `tried`, compared case-insensitively
    - ones containing `http`, `www.`, `seek`, `linkedin` or `indeed`, case-insensitively
  - **It keeps at most 3 of each kind.**
  - **It empties a list when its tool is unavailable:** `job_phrases` when `can_search_jobs` is false,
    and `employer_kinds` when `can_search_maps` is false.

  Integration, in `test_lead_graph.py`. Use `ScriptedLLM` for the ideas chain, a keyword fake source
  (`takes_keywords = True`), a once-per-run fake source, `FakePlaces`, and a fake `site_source`:
  - `test_few_matches_run_the_ais_job_phrases_and_shortlist_new_jobs`:
    - The first round shortlists 1.
    - The AI returns `job_phrases=["forklift operator"]`.
    - The keyword source is searched with `"forklift operator"` and its job is shortlisted.
    - `output["extra_rounds"] == 1`.
    - The step log has `suggest_searches` and `search_more` rows.
  - `test_the_ais_employer_kinds_search_google_maps_and_read_new_employer_sites`:
    - The AI returns `employer_kinds=["freight forwarders"]`.
    - `FakePlaces.search` receives `"freight forwarders in <search_place of the first non-remote pick>"`.
    - The fake site source receives the new employer, and its job is scored.
  - `test_extra_searches_stop_after_two_rounds`: the AI suggests a new phrase every time. It is called
    exactly twice, and `output["extra_rounds"] == 2`.
  - `test_google_maps_daily_limit_is_shared`: with `places_daily_limit` already used up today by the 7am
    discovery's counter, `FakePlaces.search` is never called. The round's source report says the daily
    limit was reached.
  - `test_once_per_run_sources_are_not_read_again`: the once-per-run fake source's `search` is called once
    in total, across the first round and the extra rounds.
  - `test_no_ai_key_skips_the_loop_with_a_note`: with `ideas_chain=None` the run finishes `ok`, and the
    `suggest_searches` step summary reads `Not run: no Claude key`.
  - `test_a_resumed_run_counts_its_earlier_rounds`:
    1. A run fails in `search_more` of round 2.
    2. The resumed run makes no third AI call.
    3. `output["extra_rounds"] == 2`.

  Unit, in `test_agent_catalog.py`: a lead summary with `extra_rounds: 1` ends with `", after 1 extra round"`.

- [ ] **Step 2: Run them and see them fail.** Expected: FAIL (missing modules and functions).

- [ ] **Step 3: Write `SearchIdeasChain`.** It reuses `DATA_RULE` from `app/chains/prep_chains.py`. It
  gives the AI the CV's titles and skills, the towns, the searches already tried, the number shortlisted,
  and which tools are available. It calls `llm.parse(schema=SearchIdeas, max_tokens=1000)`. The system
  prompt is exactly:

  ```
  You suggest new job searches for one job seeker in New Zealand, because today's search found fewer than 3 good matches.

  {DATA_RULE}

  Return:
  - job_phrases: up to 3 short job-search phrases for a job board, for example "warehouse supervisor". Leave it empty if job boards are not available.
  - employer_kinds: up to 3 kinds of business that hire people like this, to look up on Google Maps, for example "freight forwarders". Do not add a town; the app adds the job seeker's towns. Leave it empty if Google Maps is not available.
  - reason: one short sentence.

  Suggest only searches that differ from the ones already tried. Never name SEEK, LinkedIn, Indeed or any other job site, never give web addresses, and never name people. Return both lists empty if nothing new is worth trying.
  ```

- [ ] **Step 4: Write the two nodes and the routes.**

  `suggest_searches` (kind `ai`):
  - **When it does not run:** with no `ideas_chain`, or with neither a keyword source nor `places`, it
    returns `ideas_done: True`. Its `ideas_note` is `Not run: no Claude key` or `Not run: no source takes new searches (connect Trade Me or Google Maps)`.
  - **When it runs:**
    1. It increments `extra_rounds` before the call.
    2. It calls the chain, inside a `try` for `ProviderError`. An error ends the loop with the note
       `AI could not suggest searches: <error>`.
    3. It cleans the answer with `clean_ideas`.
    4. It adds the chain's token use to `ideas_usage`.
    5. It sets `ideas_done: True` when the cleaned ideas are empty.

  `search_more` (kind `step`):
  1. Searches each `job_phrase` on keyword sources only, with `lead_service.fetch_all`.
  2. Turns each `employer_kind` into `f"{kind} in {town}"`. The town is `nz_places.search_place` of the
     first ticked place that is not remote (a region stays a region, "Wellington City" is "Wellington"), or
     `New Zealand`. It makes at most 3 Google Maps searches through `employer_service.search_places`
     (with `deps.places_daily_limit`, and the `Pacific/Auckland` date of `deps.now`).
  3. Reads up to `sites_per_round` of the new employers' websites through `deps.site_source`, and marks
     them checked.
  4. Returns `fetched` (only this round's jobs), the added `fetched_count`, `tried_searches` with the new
     phrases and kinds, and `extra_searches` with one entry `{"round", "job_phrases", "employer_kinds"}`.
  5. Adds report entries labelled `Trade Me (extra search {n})`, `Google Maps (extra search {n})` and
     `Employer websites (extra search {n})` to `source_report`. Failures go to `errors`, not raised.

  Graph wiring:
  - `score` → `after_score`
  - `suggest_searches` → `after_suggest`
  - `search_more` → `dedupe`

  `STEPS` additions, labels exact:
  - `suggest_searches`: `AI suggests new searches when fewer than 3 are shortlisted`, kind `ai`. Its
    summary is `Round {n}: ` followed by the ideas, the `ideas_note` or the reason it stopped.
  - `search_more`: `Run the AI's searches on Trade Me and Google Maps`, kind `step`. Its summary is
    `Round {n}: {k} jobs found`.

  `summarise` adds `extra_rounds` and `extra_searches`, and adds `ideas_usage` to `input_tokens` and
  `output_tokens`.

  `catalog._lead_summary` appends `, after {n} extra round(s)`, using `_count` with `"extra round"`, when
  `extra_rounds` is greater than 0.

- [ ] **Step 5: Wire the dependencies in `lead_job`.**
  - `ideas_chain=get_search_ideas_chain(settings)`
  - `places=source_service.build_places(settings, client)`
  - `site_source=source_service.site_source(settings, client)`
  - `places_daily_limit=settings.max_nearby_searches_per_day`
  - `sites_per_round=settings.max_employer_sites_per_run`

  The 7am discovery before the graph is unchanged.

- [ ] **Step 6: Run the focused tests, then the full suite and ruff** (as in Task 1, Step 7). Expected:
  PASS, and 10 baseline failures only.

- [ ] **Step 7: Docs.** In `docs/FOLDER_STRUCTURE.md`, add `chains/search_ideas_chain.py` and the two new
  nodes. Then stop: the user commits.

### Task 3: Prep on `run_agent`, carrying on cut-off packs

**Files:**
- Create: `backend/app/graphs/prep/steps.py`, `backend/tests/unit/test_prep_steps.py`
- Modify:
  - Prep graph: `backend/app/graphs/prep/{deps,state,graph,collect}.py`, every file in `backend/app/graphs/prep/nodes/`
  - Runner and saver: `backend/app/graphs/agent_runner.py`, `backend/app/graphs/checkpoints.py`
  - Services and repositories: `backend/app/services/prep_service.py`, `backend/app/repositories/prep_repo.py`
  - Worker: `backend/app/workers/prep_job.py`
  - Docs: `ARCHITECTURE.md`, `docs/FOLDER_STRUCTURE.md`
- Delete: `backend/app/graphs/runner.py`
- Test:
  - `backend/tests/integration/test_prep_graph.py`
  - `backend/tests/integration/test_checkpoints.py`
  - `backend/tests/unit/test_services/test_prep_rules.py`
  - every importer of `app.graphs.runner`

**Interfaces:**
- Consumes: part 1's runner, and the Task 1 pattern.
- Produces:
  - **Graph:**
    - `AGENTS["prep"]`, with `thread_id = lambda graph_input: f"prep:{graph_input['pack_id']}"`.
    - `prep.steps.STEPS` and `prep.steps.summarise(state) -> dict`, with today's `_summarise_prep` keys.
  - **Runner:**
    - `agent_runner.forget(name: str, graph_input: dict, saver) -> None` deletes that agent's thread for
      that input.
    - `agent_runner.GraphRunResult` and `agent_runner.failed_node`, moved from `runner.py`.
  - **Budget:**
    - `prep_service.Budget` becomes a Pydantic `BaseModel`, with the same fields, defaults and methods.
    - `PrepState` gains `budget: Budget`.
    - `PrepDeps.budget` stays as the starting limits, which tests set. `load_job` copies it into state.
  - **Repository:** `prep_repo.requeue_stale(conn, minutes: int) -> int` replaces `fail_stale`. It puts
    packs `running` longer than `minutes` back to `queued`, with `started_at = null`.
  - **Collect helpers:** `collect` functions take `budget: Budget` as an argument instead of reading
    `deps.budget`.
  - **Saver:** add to `STATE_TYPES`:
    - `("app.schemas.prep", "PageSource")`
    - `("app.schemas.prep", "Fact")`
    - `("app.schemas.prep", "PlanResult")`
    - `("app.schemas.prep", "ExploreStep")`
    - `("app.schemas.prep", "PrepPack")`
    - `("app.services.prep_service", "Budget")`

- [ ] **Step 1: Write the failing tests.**

  Unit:
  - `test_prep_thread_id_is_the_pack`.
  - `test_every_prep_node_has_a_step`.
  - `test_summarise_keeps_todays_prep_keys`.
  - The existing `test_prep_rules.py` Budget tests still pass with the Pydantic `Budget`.

  Integration, in `test_prep_graph.py`. Switch `_run` to `run_agent("prep", {...}, deps, saver)`.
  Queue tests call `process_prep_queue(settings)` with `prep_job._deps` monkeypatched to a function that
  builds the test's `PrepDeps` on the connection it is given.
  - `test_a_cut_off_pack_is_requeued_and_carries_on`:
    1. A run fails in `write`, through a scripted `RuntimeError`, so its thread is saved. Set its pack to
       `running` with `started_at` 11 minutes ago, and its graph run to `running`, started 11 minutes ago.
    2. `process_prep_queue(settings)` finishes the pack `done`.
    3. The plan `ScriptedLLM` was called once in total, and the new run's `output["resumed"] is True`.
  - `test_a_failed_pack_leaves_no_saved_thread`: after `process_prep_queue(settings)` handles a run that
    fails, the pack is `failed`, and `saver.get_tuple(...)` for `prep:<pack_id>` is `None`.
  - `test_saving_twice_adds_no_second_fact_or_event`: calling the `save` node twice for a pack that is
    already `done` adds no `company_facts` and no `events` rows.
  - `test_spending_counts_carry_over_a_resume`: with `Budget(max_model_calls=4)`, a run that fails in
    `write` and then carries on makes at most 4 model calls in total across both runs. Count the calls on
    every `ScriptedLLM`.

  Integration, in `test_checkpoints.py`:
  - `test_a_full_prep_state_round_trips_through_the_saver`, with every type added to `STATE_TYPES`.

- [ ] **Step 2: Run them and see them fail.**

- [ ] **Step 3: Move the graph.**
  - The nodes take `Runtime[PrepDeps]`.
  - Each node that spends copies `state["budget"]` with `model_copy(deep=True)`, passes the copy to the
    `collect` functions and `call_model`, and returns it as `budget`. `load_job` returns
    `deps.budget.model_copy(deep=True)`.
  - `save` uses `state["budget"]` for `cost_usd` and `stopped_by`.
  - `save` returns early when `prep_repo.get(conn, pack_id)["status"] == "done"`, with today's update keys
    taken from the saved pack.
  - Use `logged_step` with `prep.steps.STEPS`, `context_schema=PrepDeps` and `build(checkpointer=None)`.

  `STEPS` labels and kinds, exact:

  | Node | Label | Kind |
  |---|---|---|
  | `load_job` | Load the job and what is known about the employer | step |
  | `plan` | AI plans what to find out | step |
  | `gather` | Read the job advert, the employer's website and Google Maps listing | step |
  | `extract` | Keep only facts that match the page | check |
  | `check_gaps` | Check which facts are still missing | check |
  | `explore` | AI researches the missing facts (at most 3 steps) | ai |
  | `write` | Write the prep pack | step |
  | `save` | Save the prep pack | step |

- [ ] **Step 4: Change the queue in `prep_job.process_prep_queue`.**
  1. Open `open_saver`, call `runs_repo.mark_abandoned(conn, "prep")`, then `prep_repo.requeue_stale(conn, STALE_MINUTES)`.
  2. Run each pack with `run_agent("prep", graph_input, deps, saver)`.
  3. On `status == "error"`: `prep_repo.fail(...)` as today, then `agent_runner.forget("prep", graph_input, saver)`.
  4. `Conflict` handling stays as it is.
  5. Remove `INTERRUPTED_MESSAGE` and `prep_repo.fail_stale`.

- [ ] **Step 5: Delete `graphs/runner.py`.**
  - Move `GraphRunResult` and `failed_node` into `agent_runner.py`, and update every import.
  - In `ARCHITECTURE.md`, `run_agent` becomes the only way to run a graph. Remove the `runner.py` mermaid
    node, or point it at `agent_runner`. Remove the "Only `run_graph` (lead and prep) still wraps…" sentence.
  - In `docs/FOLDER_STRUCTURE.md`, remove `runner.py` and add `prep/steps.py`.

- [ ] **Step 6: Run the focused tests, then the full suite and ruff.** Expected: PASS, and 10 baseline
  failures only. Then stop: the user commits.

### Task 4: Prep's research loop as a graph cycle

**Files:**
- Create: `backend/app/graphs/prep/routes.py`, `backend/app/graphs/prep/nodes/research.py`, `backend/tests/unit/test_prep_routes.py`
- Modify: `backend/app/graphs/prep/{graph,state,steps}.py`, `backend/app/graphs/prep/nodes/{check_gaps,explore,save}.py`
- Test: `backend/tests/integration/test_prep_graph.py`

**Interfaces:**
- Consumes: Task 3's `Budget` in state and `steps.py`.
- Produces:
  - **Routes:**
    - `routes.after_gaps(state) -> Literal["explore", "write"]`: `"explore"` when `state["missing"]` is
      not empty and `state["budget"].can("explore")` and `state["budget"].can("model")`.
    - `routes.after_explore(state) -> Literal["research", "write"]`: `"research"` when `state["next_step"]`
      is not `None`.
    - Both replace `check_gaps.after_gaps`.
  - **State:** `PrepState` gains `next_step: ExploreStep | None`. `explore_next` is removed.

- [ ] **Step 1: Write the failing tests.**

  Unit, in `test_prep_routes.py`:
  - `after_gaps` gives `"write"` when nothing is missing.
  - It gives `"write"` when `Budget(explore=3)` is used up.
  - It gives `"write"` when the model budget is used up.
  - Otherwise it gives `"explore"`.
  - `after_explore` follows `next_step`.

  Integration, in `test_prep_graph.py`:
  - `test_research_stops_at_three_steps`:
    - The explore `ScriptedLLM` has 4 `search` answers queued, and facts stay missing.
    - Exactly 3 are used.
    - The pack notes include `Stopped exploring after 3 extra steps.`
  - `test_each_research_choice_is_saved_on_the_pack`: the steps `search "Acme news"`, then `read https://acme.co.nz/about`,
    then `place "Acme, Auckland"` give these pack notes, in order:
    - `Extra research: searched for "Acme news".`
    - `Extra research: read https://acme.co.nz/about.`
    - `Extra research: looked up Acme, Auckland on Google Maps.`
  - `test_done_ends_the_research`: the AI answers `done` first. There is no `research` step row, and the
    pack is written.
  - `test_a_resumed_run_keeps_its_research_count`:
    1. A run fails in `research` after 2 explore choices.
    2. The resumed run asks the AI at most once more.
  - The existing explore tests stay green, including the "skipped a page not in the sources" note.

- [ ] **Step 2: Run them and see them fail.**

- [ ] **Step 3: Split the while-loop into a cycle.**
  - **`check_gaps`** computes `missing` only.
  - **`explore`** (kind `ai`):
    1. Calls `budget.allow("explore")` once.
    2. Makes one `call_model` call, which returns an `ExploreStep` or `None`. A `ProviderError` adds the
       note `Extra research stopped: <error>` and sets `next_step: None`.
    3. Appends a non-`done` step to `explore_history`, and sets `next_step` (`None` for `done` or no answer).
  - **`research`** (kind `step`):
    1. Carries out `next_step` with today's `search`, `read` and `place` rules, including `_may_read`, and
       `RESULTS_PER_SEARCH = 2`.
    2. Runs `extract_new`.
    3. Recomputes `missing` and clears `next_step`.
  - **Wiring:**
    - `check_gaps` → `after_gaps`
    - `explore` → `after_explore`
    - `research` → `check_gaps`
  - **`save`** appends one note per `explore_history` step, before the budget's `stopped_by` note, with
    this exact copy:
    - `search`: `Extra research: searched for "{argument}".`
    - `read`: `Extra research: read {argument}.`
    - `place`: `Extra research: looked up {argument} on Google Maps.`
  - **`STEPS` changes, labels exact:**
    - `explore` becomes `AI picks the next research step`, kind `ai`. Its summary is
      `Round {n}: search "..."`, `Round {n}: read ...`, `Round {n}: look up ... on Google Maps`, or
      `Stopped: ...`.
    - Add `research`: `Carry out the research step`, kind `step`. Its summary gives the pages read and
      the facts found.

- [ ] **Step 4: Run the focused tests, then the full suite and ruff.** Expected: PASS, and 10 baseline
  failures only.

- [ ] **Step 5: Docs.** In `docs/FOLDER_STRUCTURE.md`, add `prep/routes.py` and `prep/nodes/research.py`.
  Then stop: the user commits.
