# Agents Part 1: Foundation with Resume as the Pilot — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Resume agent runs on LangGraph's Postgres saver. Every step commits its own work and is logged. A cut-off run carries on from its last saved step without paying the AI again. Run times are recorded correctly. The steps can be read through the API.

**Architecture:**
- **One new runner,** `graphs/agent_runner.run_agent`, compiles an agent's graph with a `PostgresSaver` on its own autocommit connection (`graphs/checkpoints.open_saver`).
  - It uses one thread per job, for example `resume:<application_id>`.
  - It resumes a thread that has steps left, starts fresh otherwise, and deletes the thread after success.
- **Every node is wrapped by `graphs/step_log.logged_step`.** The wrapper writes an `agent_steps` row, then commits the node's work together with its "done" row.
- **Dependencies reach nodes through LangGraph's `context_schema` / `Runtime`.**
- **Job Finder and Prep stay on today's `run_graph`** until part 3.

**Tech Stack:**
- Python 3.12, FastAPI, psycopg 3
- langgraph 1.2.24, langgraph-checkpoint 4.3.2, langgraph-checkpoint-postgres 3.2.1
- pytest on real Postgres

**Spec:** `docs/superpowers/specs/2026-12-06-langgraph-agents-design.md` (sections 5.2–5.5, 5.8, 8 and 9, part 1)

## Global Constraints

- **The new package:** `langgraph-checkpoint-postgres==3.2.1`, added to `backend/pyproject.toml`.
  - Install it into `backend/.venv` only.
  - Never install into the system Python. The hand-off tells the user that their port-8000 backend needs it, or a restart from the venv.
- **Git:**
  - No `git add`, `git commit`, checkout, restore, reset, stash or clean. Each task ends with "Checkpoint: the user commits".
  - No formatter on files you did not create: `ruff check` only.
- **Tests:**
  - Run them in the foreground with a time limit: `timeout 900 .venv/Scripts/python -m pytest …` from `backend/`.
  - Integration tests use the real Postgres from `tests/conftest.py`.
  - No test calls a paid API: use `tests/fakes.py`.
- **Never call ports 8000 or 3010.** Frontend types come from an OpenAPI dump of `create_app().openapi()`, never from the running backend.
- **Code rules:**
  - Change the database only with the new file `supabase/migrations/0013_agents.sql`, with RLS on for every new table.
  - SQL only in `repositories/`.
  - `graph.py` is wiring only.
- **Run and step finish times** use `clock_timestamp()`, never `now()`.
- **Runner settings:**
  - `durability="sync"`
  - `recursion_limit` 50
  - thread id `resume:<application_id>`
  - abandoned-run error text exactly `Abandoned: run did not finish`
- **The saver connection:** `autocommit=True`, `prepare_threshold=None`, `row_factory=dict_row`. The serializer is `JsonPlusSerializer(allowed_msgpack_modules=STATE_TYPES)`. Never call `PostgresSaver.setup()`.

## Review Focus

1. **Regenerate pressed while the queue is tailoring another job.** The second run gets `Conflict`, and the thread it would have replaced is not deleted. Test in Task 4.
2. **A saved thread whose next node no longer exists in the graph** (a renamed node after an upgrade) starts fresh instead of failing. Test in Task 4.
3. **A job declined and approved again after its run was cut off** starts fresh, without resuming old state. Test in Task 5.
4. **A step summary function that raises on an unexpected update** (for example `check_facts` returning `{}`) still marks the step done, with the summary "Done", and keeps the node's work. Test in Task 3.
5. **A database whose saver tables were already made by `PostgresSaver.setup()`** still applies migration 0013. Test in Task 1.

---

### Task 1: Saver package, migration 0013 and correct run times

**Files:**
- Modify `backend/pyproject.toml`:
  - add `"langgraph-checkpoint-postgres==3.2.1"`
  - raise `langgraph` to `>=1.2`
- Create `supabase/migrations/0013_agents.sql`.
- Modify `backend/app/repositories/runs_repo.py` and `backend/app/repositories/prep_repo.py` (the three `finished_at = now()`, at lines 92, 104 and 182).
- Tests:
  - `backend/tests/integration/test_migrate.py` (add)
  - `backend/tests/integration/test_agent_runs.py` (new)

**Interfaces:**
- Produces:
  - **Tables:** `checkpoint_migrations`, `checkpoints`, `checkpoint_blobs`, `checkpoint_writes` and `agent_steps`.
    - The `agent_steps` columns:
      - `id bigserial primary key`
      - `run_id uuid not null references graph_runs (id) on delete cascade`
      - `node text not null`
      - `status text not null check (status in ('running','done','error'))`
      - `summary text`
      - `error text`
      - `started_at timestamptz not null default clock_timestamp()`
      - `finished_at timestamptz`
    - Index on `(run_id, id)`.
  - **Changes to `graph_runs`:**
    - a new column `thread_id text`
    - the graph check becomes `('lead','resume','outreach','prep','follow_up','manager')`
  - **`runs_repo` functions:**
    - `mark_abandoned(conn, graph: str) -> int` (rows marked)
    - `start(conn, graph, graph_input, application_id=None, thread_id: str | None = None) -> UUID | None`, which still calls `mark_abandoned` first
    - `ABANDONED = "Abandoned: run did not finish"`

- [ ] **Step 1: Write the failing tests.**
  - `test_migration_0013_adds_the_saver_tables_with_rls`: the five tables exist, and `pg_class.relrowsecurity` is true for each.
  - `test_saver_sees_its_tables_as_up_to_date`:
    - `len(PostgresSaver.MIGRATIONS) == 10`
    - `select max(v) from checkpoint_migrations` is 9
    - every `checkpoint_writes` column the saver needs exists, including `task_path`
  - `test_0013_applies_after_saver_setup_made_the_tables`:
    1. Migrate a database with only the files before `0013`.
    2. Run `PostgresSaver(<autocommit dict_row conn>).setup()`.
    3. Apply all migrations.
    4. Check that `0013_agents.sql` is in `applied` with no error.
  - `test_run_times_are_real`:
    1. `run_id = runs_repo.start(conn, "resume", {})`
    2. `select pg_sleep(0.05)`
    3. `runs_repo.finish(conn, run_id, {})`
    4. `finished_at - started_at >= 50 ms`, all in one transaction.

    Do the same for `runs_repo.fail`, and for a prep pack finished through `prep_repo`.
  - `test_mark_abandoned_marks_only_stale_runs`: a `resume` run started 11 minutes ago becomes `error` with `ABANDONED`. One started 1 minute ago stays `running`. The function returns 1.
- [ ] **Step 2: Run them.** `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_migrate.py tests/integration/test_agent_runs.py -v`. Expected: FAIL (no `0013`, no `mark_abandoned`).
- [ ] **Step 3: Install and implement.**
  - Install with `.venv/Scripts/python -m pip install "langgraph-checkpoint-postgres==3.2.1"`, then run `.venv/Scripts/python -m pip check`.
  - **Write 0013.** It mirrors the final schema in `langgraph/checkpoint/postgres/base.py` `MIGRATIONS`:
    - `create table if not exists`
    - the three `thread_id` indexes, without `CONCURRENTLY`
    - `insert into checkpoint_migrations (v) select generate_series(0, 9) on conflict do nothing`
    - `alter table checkpoint_writes add column if not exists task_path text not null default ''`
    - RLS on for all five new tables
  - **Fix the times:** `clock_timestamp()` in `finish`, `fail`, `mark_abandoned` and the three prep_repo updates.
- [ ] **Step 4: Run the tests again.** Same command, then the full suite: `timeout 900 .venv/Scripts/python -m pytest`, then `.venv/Scripts/python -m ruff check .`. Expected: PASS.
- [ ] **Step 5: Checkpoint.** The user commits.

### Task 2: The saver connection and the list of state types

**Files:**
- Create `backend/app/graphs/checkpoints.py`.
- Modify `backend/tests/conftest.py` to add a `saver` fixture.
- Test `backend/tests/integration/test_checkpoints.py` (new).

**Interfaces:**
- Produces:
  - `STATE_TYPES: list[tuple[str, str]]`: the (module, class) of every Pydantic type in `ResumeState`. At least `("app.schemas.job","JobDraft")`, `("app.schemas.tailoring","ContactDetails")`, `("app.schemas.tailoring","BaseSections")` and `("app.schemas.tailoring","TailoredResume")`. The test decides the full list.
  - `open_saver(database_url: str) -> ContextManager[PostgresSaver]`
  - pytest fixture `saver(database_url)`, which yields an open saver

- [ ] **Step 1: Write the failing test.** `test_a_full_resume_state_round_trips`:
  1. Fill every `ResumeState` field with real values: `make_job()`, `ContactDetails`, `BaseSections` with one role and bullet, a `TailoredResume`, `cached_sections`, `facts`, `notes`, a `UUID` `resume_id` and `pdf_path`.
  2. Compile a one-node `StateGraph(ResumeState)` that returns that state, with `checkpointer=saver`.
  3. Invoke it on `thread_id="t:roundtrip"`.

  Then assert:
  - `get_state(config).values == state`
  - `isinstance(values["job"], JobDraft)` and `isinstance(values["resume_id"], UUID)`

  An unlisted type comes back as a dict or None, so the assertions fail.
- [ ] **Step 2: Run it.** `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_checkpoints.py -v`. Expected: FAIL (no module).
- [ ] **Step 3: Implement `open_saver`.**
  - Open a connection with `psycopg.connect(database_url, autocommit=True, prepare_threshold=None, row_factory=dict_row)`.
  - Yield `PostgresSaver(conn, serde=JsonPlusSerializer(allowed_msgpack_modules=STATE_TYPES))`.
  - Close the connection on exit.
- [ ] **Step 4: Run the test again.** Expected: PASS. Then run `ruff check`.
- [ ] **Step 5: Checkpoint.** The user commits.

### Task 3: Step log and the step wrapper

**Files:**
- Create `backend/app/repositories/agent_steps_repo.py` and `backend/app/graphs/step_log.py`.
- Test `backend/tests/integration/test_step_log.py` (new).

**Interfaces:**
- Produces:
  - **`agent_steps_repo`:**
    - `start(conn, run_id: UUID, node: str) -> int`
    - `finish(conn, step_id: int, summary: str) -> None`
    - `fail(conn, step_id: int, error: str) -> None`
    - `since(conn, run_id: UUID, after: int = 0) -> list[dict[str, Any]]`, oldest first

    `finish` and `fail` set `finished_at = clock_timestamp()`.
  - **`step_log.StepInfo(NamedTuple)`:**
    - `label: str`
    - `kind: Literal["step", "ai", "check"]`
    - `summary: Callable[[dict[str, Any]], str]`
  - **`step_log.logged_step(node: str, fn, info: StepInfo)`** returns a node function `(state, runtime: Runtime) -> dict`. Its second parameter must be named `runtime`, because that is how LangGraph knows to pass the context in. The context must have `.conn` and `.run_id`.
    1. If `run_id` is None: run `fn` and commit, with no log rows.
    2. Otherwise:
       - insert a `running` row and commit
       - run `fn`
       - `finish` with `info.summary(update)`, then commit
    3. If `info.summary` raises: log a warning and use the summary `"Done"`.
    4. If `fn` raises:
       - `conn.rollback()`
       - `fail` with `f"{type(e).__name__}: {e}"[:500]`
       - commit
       - re-raise

- [ ] **Step 1: Write the failing tests.** Use a toy context dataclass (`conn`, `run_id`), a `graph_runs` row created with `runs_repo.start(conn, "resume", {})`, and a toy node that inserts an `events` note row.
  - `test_a_step_commits_its_work_with_its_log_row`: after the step, a second connection sees the event row and one `agent_steps` row (`done`, with the summary text).
  - `test_a_running_step_is_visible_while_it_works`: inside the node, a second connection sees the step as `running`.
  - `test_a_failed_step_keeps_no_work_and_logs_the_error`: the node inserts, then raises `RuntimeError("boom")`. The event row is gone, the step is `error` with `"RuntimeError: boom"`, and the error re-raises.
  - `test_a_broken_summary_still_finishes_the_step` (Review Focus 4): the summary raises `KeyError`. The step is `done` with the summary "Done", and the work is kept.
- [ ] **Step 2: Run them.** `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_step_log.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement both modules.**
- [ ] **Step 4: Run the tests again.** Expected: PASS. Then run `ruff check`.
- [ ] **Step 5: Checkpoint.** The user commits.

### Task 4: The agent runner

**Files:**
- Create `backend/app/graphs/agent_runner.py`.
- Modify `backend/app/graphs/runner.py`: rename `_failed_node` to the public `failed_node`.
- Test `backend/tests/integration/test_agent_runner.py` (new).

**Interfaces:**
- Consumes:
  - `open_saver` / the `saver` fixture (Task 2)
  - `logged_step` and `StepInfo` (Task 3)
  - `runs_repo.start(..., thread_id=)`
  - `runs_repo.finish` and `runs_repo.fail`
  - `GraphRunResult` from `runner.py`
- Produces:
  - `@dataclass(frozen=True) class Agent`, with fields:
    - `build: Callable[..., Any]`: called as `build(checkpointer=saver)`, returns a compiled graph
    - `thread_id: Callable[[dict[str, Any]], str]`
    - `summarise: Callable[[dict[str, Any]], dict[str, Any]]`
    - `steps: dict[str, StepInfo]`
  - `AGENTS: dict[str, Agent]`: empty until Task 5
  - `RECURSION_LIMIT = 50`
  - `run_agent(name: str, graph_input: dict[str, Any], deps: Any, saver: BaseCheckpointSaver, *, fresh: bool = False) -> GraphRunResult`. Its output gains `"resumed": bool`.
  - `step_info(graph: str, node: str) -> StepInfo | None`

- [ ] **Step 1: Write the failing tests.**
  - **Setup:**
    - Register a toy agent with `monkeypatch.setitem(AGENTS, "resume", toy)`.
    - The toy graph has two `logged_step` nodes, `first` and `second`. `first` counts its calls. `second` raises while `deps.fail` is true.
    - Its context dataclass has `conn`, `run_id` and `fail`.
  - `test_a_failed_run_keeps_its_thread`: status `error`, `failed_node == "second"`, steps `first` done and `second` error, and `saver.get_tuple(config)` is not None.
  - `test_the_next_run_carries_on_from_the_failed_step`:
    - status `ok` and `output["resumed"] is True`
    - `first` ran once
    - the thread is deleted
    - `finished_at > started_at`
  - `test_fresh_starts_over`: `fresh=True` after a failure runs `first` again, and `resumed` is False.
  - `test_a_second_run_at_once_is_refused_and_keeps_the_thread` (Review Focus 1):
    1. Leave a failed thread.
    2. Insert a `running` resume row started 1 minute ago.
    3. `run_agent(..., fresh=True)` raises `Conflict`.
    4. The thread still exists.
  - `test_a_thread_from_an_older_graph_starts_fresh` (Review Focus 2):
    1. Save a failed thread with a graph whose failing node is named `gone`.
    2. Run the toy agent, which has no `gone`, on the same thread id.
    3. Status is `ok`, `resumed` is False, and `first` ran.
- [ ] **Step 2: Run them.** `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_agent_runner.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement `run_agent`.**
  1. Get the thread id from `agent.thread_id(graph_input)`.
  2. `runs_repo.start(conn, name, graph_input, graph_input.get("application_id"), thread_id)`, then commit. If it returns None, raise `Conflict("The {name} agent is already running")`.
  3. Set `deps.run_id`.
  4. Compile with `agent.build(checkpointer=saver)`.
  5. Decide whether to resume. `resume` is true only when all of these hold:
     - `snapshot = graph.get_state(config)`, and `snapshot.next` is not empty
     - every name in `snapshot.next` is in `graph.nodes`
     - `fresh` is false
  6. If not resuming, call `saver.delete_thread`.
  7. `graph.invoke(None if resume else graph_input, {"configurable": {"thread_id": …}, "recursion_limit": RECURSION_LIMIT}, context=deps, durability="sync")`
  8. On success:
     - `finish` with `{**agent.summarise(final), "resumed": resume}`
     - commit
     - `delete_thread`
  9. On an exception:
     - roll back
     - `fail` with the message and `failed_node(error)`
     - commit
     - return an error result, as `run_graph` does
- [ ] **Step 4: Run the tests again.** Expected: PASS. Then run the full suite and `ruff check`.
- [ ] **Step 5: Checkpoint.** The user commits.

### Task 5: The Resume agent on the runner

**Files:**
- **Modify the resume graph:**
  - `backend/app/graphs/resume/deps.py`: remove `get_deps`; add `run_id: UUID | None = None`.
  - Every node in `backend/app/graphs/resume/nodes/`: change `(state, config)` to `(state, runtime: Runtime[ResumeDeps])` and `get_deps(config)` to `runtime.context`.
  - `backend/app/graphs/resume/graph.py`:
    - `build(checkpointer=None)`
    - `StateGraph(ResumeState, context_schema=ResumeDeps)`
    - `START` instead of `set_entry_point`
    - each node wrapped with `logged_step(name, x.run, STEPS[name])`
  - `backend/app/graphs/resume/nodes/save_resume.py`: the guard below.
- Create `backend/app/graphs/resume/steps.py`.
- **Modify the runners:**
  - `backend/app/graphs/agent_runner.py`: register `resume`.
  - `backend/app/graphs/runner.py`: remove `resume` and `_summarise_resume`.
- **Modify the queue:**
  - `backend/app/workers/tailor_job.py`
  - `backend/app/repositories/applications_repo.py`: `next_tailoring`, plus the new `resume_state`
- **Modify the docs:** `ARCHITECTURE.md` (LangGraph rules and debugging) and `docs/FOLDER_STRUCTURE.md`.
- **Tests:**
  - `backend/tests/integration/test_tailoring_flow.py`: the 6 `run_graph("resume", …)` calls become `run_agent("resume", …, saver)`.
  - `backend/tests/integration/test_resume_agent.py` (new).

**Interfaces:**
- Consumes: `run_agent`, `AGENTS`, `Agent` (Task 4), `logged_step` / `StepInfo` (Task 3), `open_saver` (Task 2) and `runs_repo.mark_abandoned` (Task 1).
- Produces:
  - **`resume/steps.py`:** `STEPS: dict[str, StepInfo]`, plus `summarise(state) -> dict` (moved from `runner._summarise_resume`, unchanged). The labels are exact:

    | Node | Label | Kind |
    |------|-------|------|
    | `load_application` | "Load the job and your base CV" | step |
    | `prepare_sections` | "Read the sections of your CV" | step |
    | `tailor` | "AI tailors your CV and writes the cover note" | step |
    | `check_facts` | "Fact check: remove anything that is not in your real CV" | check |
    | `render_pdf` | "Make the PDF" | step |
    | `save_resume` | "Save and move the job to ready" | step |

    The summaries are short and plain, with numbers, and are the builder's choice. Examples:
    - "Office Administrator at Riverbank Freight"
    - "Removed 1 unsupported change"
    - "Nothing tailored, so nothing to check" for the `{}` update
  - **The resume agent:** `AGENTS["resume"] = Agent(build=resume_graph.build, thread_id=lambda i: f"resume:{i['application_id']}", summarise=steps.summarise, steps=STEPS)`.
  - **`applications_repo.next_tailoring(conn, skip, only_untried)`:**
    - An `ABANDONED` resume run no longer counts as tried.
    - The row gains `resumable: bool`: an `ABANDONED` resume run exists for this application with `started_at >= a.updated_at`.
  - **`applications_repo.resume_state(conn, application_id) -> dict | None`:** returns `{status, resume_id}`.
  - **`save_resume`:** when `resume_state` says the status is not `tailoring` and a `resume_id` is set, return `{"resume_id": that}` without inserting.
  - **`tailor_job`:**
    - `process_tailoring_queue`:
      - opens `open_saver(settings.database_url)` once for the queue
      - calls `runs_repo.mark_abandoned(conn, "resume")` and commits before picking
      - runs `run_agent("resume", {"application_id": id}, deps, saver, fresh=not row["resumable"])`
    - `tailor_one` uses `fresh=True`.

- [ ] **Step 1: Write the failing tests** in `test_resume_agent.py`, using the tailoring-flow helpers and fake chains. The queue builds its own chains, so monkeypatch `app.workers.tailor_job.get_tailoring_chains` to return the fakes (sections, tailor and check), built as `_ai_deps` in `test_tailoring_flow.py` builds them. The tailor fake counts its calls.
  - `test_a_cut_off_run_carries_on_without_tailoring_again`:
    1. Approve a job with the AI fakes.
    2. Monkeypatch `render_pdf` to raise once.
    3. Run the queue: the run is `error` and the tailor fake has been called once.
    4. Set that `graph_runs` row to `status='running'` with `started_at = now() - interval '11 minutes'`, to simulate a process that died. Also set the application's `updated_at` to `now() - interval '12 minutes'`, so the run started after the job moved into `tailoring`.
    5. Run `process_tailoring_queue(settings)` again.

    Then assert:
    - the application is `ready`
    - the tailor fake still has 1 call
    - the newest run's `output["resumed"] is True`
  - `test_regenerate_starts_fresh`: after a failed run with its thread kept, `tailor_one` calls the tailor fake again.
  - `test_a_job_approved_again_starts_fresh` (Review Focus 3):
    1. Abandon a run as above.
    2. Move the job to `declined`, then back to `tailoring` with `updated_at = clock_timestamp()`, committing between, so `updated_at` is later than the abandoned run's start.
    3. Run the queue: the tailor fake is called again, and `resumed` is False.
  - `test_every_resume_step_is_logged`: after a successful run, `agent_steps_repo.since(conn, run_id)` gives the six nodes in order, all `done`, each with a non-empty summary.
  - `test_saving_twice_keeps_one_resume`: run `save_resume.run(state, Runtime(context=deps))` twice. There is one resume row for the application, and the same `resume_id` is returned.
- [ ] **Step 2: Run them.** `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_resume_agent.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement** the files above. Then update the docs:
  - **`ARCHITECTURE.md`:**
    - Agents on `run_agent` get deps from `runtime.context`. Lead and prep still use `config["configurable"]["deps"]` until part 3.
    - `agent_runner.run_agent` or `runner.run_graph` are the only ways to run a graph.
    - Each step commits its own work, and a failed run keeps its finished steps.
    - Debugging: `select node, status, summary, error from agent_steps where run_id = … order by id`.
  - **`docs/FOLDER_STRUCTURE.md`:**
    - remove the nonexistent `graphs/outreach/` and `workers/outbox_worker.py`
    - add `graphs/prep/`, `agent_runner.py`, `checkpoints.py`, `step_log.py` and `repositories/agent_steps_repo.py`
- [ ] **Step 4: Run the tests again.** Run `test_resume_agent.py` and `test_tailoring_flow.py`, then the full suite and `ruff check`. Expected: PASS, with every existing tailoring test green.
- [ ] **Step 5: Checkpoint.** The user commits.

### Task 6: The steps API

**Files:**
- Create `backend/app/schemas/agents.py` and `backend/app/api/agents.py`.
- Modify:
  - `backend/app/main.py`: include the router
  - `backend/app/repositories/runs_repo.py`: add `graph_of(conn, run_id) -> str | None`
  - `frontend/src/types/api.ts`: regenerate from a dump
- Test `backend/tests/integration/test_agents_api.py` (new).

**Interfaces:**
- Consumes:
  - `agent_steps_repo.since` (Task 3)
  - `agent_runner.step_info` (Task 4)
  - the resume `STEPS` (Task 5)
- Produces:
  - **`AgentStep`** (Pydantic), with fields:
    - `id: int`
    - `node: str`
    - `label: str`
    - `kind: Literal["step","ai","check"]`
    - `status: Literal["running","done","error"]`
    - `summary: str | None`
    - `error: str | None`
    - `started_at: datetime`
    - `finished_at: datetime | None`

    When `step_info` is None, the label falls back to the node name and the kind to `"step"`.
  - **`GET /agents/runs/{run_id}/steps?after=0` → `list[AgentStep]`.** An unknown run gives 404 with the detail "Run not found".

- [ ] **Step 1: Write the failing tests.**
  - `test_unknown_run_is_404`
  - `test_steps_of_a_resume_run_have_their_labels`: after a resume run, the API returns the six steps with the labels from Task 5's table.
  - `test_after_returns_only_newer_steps`: `after=<third step id>` returns the last three steps.
- [ ] **Step 2: Run them.** `timeout 900 .venv/Scripts/python -m pytest tests/integration/test_agents_api.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement the route** (`APIRouter(prefix="/agents", tags=["agents"])`). Then regenerate the types:
  1. From `backend/`: `.venv/Scripts/python -c "import json; from app.main import create_app; print(json.dumps(create_app().openapi()))" > <scratchpad>/openapi.json`
  2. From `frontend/`: `npx openapi-typescript <scratchpad>/openapi.json -o src/types/api.ts`
  3. Then run `npm run build` and `npm test`.
- [ ] **Step 4: Run the tests again.** Run the backend full suite, `ruff check`, and the frontend build and tests. Expected: PASS.
- [ ] **Step 5: Checkpoint.** The user commits.

## After the last task: hand-off to the user

- **Run the migration on your database** from `backend/`: `.venv/Scripts/python -m app.db.migrate`.
- **Your port-8000 backend runs on system Python,** which does not have `langgraph-checkpoint-postgres`. Restart it from the venv with `.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000`, or install the package there yourself.
- **Update `docs/WORK_STATUS.md`:** part 1 is done, and part 2 (the Agents page) is next.
