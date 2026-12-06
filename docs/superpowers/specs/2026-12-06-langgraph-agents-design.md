# LangGraph agents: design

Date: 2026-12-06. Status: waiting for your review.
Priority note this design serves: [docs/MAIN_PLAN.md](../../MAIN_PLAN.md).
Clickable page and code sketch: https://claude.ai/artifact/ThJWa1Y5Pskc2fWSaSLAUm (names there are sketches; this document wins).

**Two things your approval covers, beyond the rest of this document:**
1. Building with full LangGraph and LangGraph's Postgres saver (option 1, until now "to confirm").
2. Building in five parts, one plan each, starting with part 1 (section 9).

## 1. Why

The app's AI work does not run as separate agents. Three straight-line graphs (`lead`, `resume`, `prep`) sit beside plain jobs (`auto_service.run`, `outbox_job`) that do outreach and follow-up. A run is one database transaction, so a cut-off run keeps nothing (the 27 Nov lead run kept nothing). Run times are stamped wrong. Prep's AI choices are thrown away. Nothing shows you the steps as they happen.

The goal, from MAIN_PLAN: five separate agents run by a manager, finding jobs and applying step by step. One page lets you run and watch every step live. The safety rules stay as fixed code checks.

## 2. Goals, non-goals, anti-goals

**Goals**
- Five agents, each a LangGraph graph:
  - Job Finder (`lead`)
  - Resume (`resume`)
  - Outreach (`outreach`)
  - Follow-up (`follow_up`)
  - Prep (`prep`)
- One manager that starts each agent when its jobs are waiting.
- Every step commits its own work and is saved by LangGraph. A crash or restart carries on from the last saved step, without paying the AI twice for finished steps.
- Every step is written to a step log that the Agents page reads.
- Three AI-decided loops, each with a hard step and cost limit (section 7).
- One Agents page: the workflow view from the clickable design.

**Non-goals**
- New job sources, new channels, or changes to the scoring, tailoring or prep prompts.
- Hosted tracing such as LangSmith. Your CV and contacts stay on your machine.
- Changing how the outbox sends (SMTP, the WhatsApp service, calls).
- Several users. The app stays single-profile.

**Anti-goals: failure even if it "works"**
- An AI-decided step that can send, queue or contact anything.
- A message sent twice because a step re-ran after a crash.
- An agent loop that can run past its limit, including after a resume.
- A rebuild that breaks today's behaviour covered by the existing tests (`test_outbox_flow`, `test_tailoring_flow`, `test_auto_mode`, `test_employer_whatsapp`, `test_prep_graph`, `test_lead_graph`).

## 3. Constraints

These come from MAIN_PLAN, `AGENT.md` and `ARCHITECTURE.md`.
- The 8 rules in MAIN_PLAN "Rules that never change".
- **Database:**
  - Change the database only by adding a migration file in `supabase/migrations/`.
  - RLS is on for every new table.
  - SQL lives only in `repositories/`, and external HTTP only in `providers/`.
- **Graph code:**
  - `graph.py` is wiring only, with one node per file in `nodes/` and branch decisions in `routes.py`.
  - Imports point down the layers.
- **AI and tests:**
  - AI clients are built only from `Settings`, with the key from `backend/.env`.
  - Tests never call a paid API: use fakes.
  - Integration tests use real Postgres.
- **Python:** 3.12. The backend on port 8000 runs on system Python, so every new package is installed into both the venv and system Python.
- **Budget:** NZ$5–10 a month.

## 4. Approaches considered

| | What | Trade-off |
|---|---|---|
| **1. Full LangGraph with the Postgres saver** (chosen, to confirm) | Each agent is a graph compiled with LangGraph's `PostgresSaver`. One saved thread per job. Steps commit their own work. The manager is a graph that routes on statuses. | Resume-after-crash and per-step history come from LangGraph itself. It adds one package and four saver tables, and nodes that write must be safe to run twice. |
| 2. Keep today's graphs, add per-step commits and a log, no saver | Commit after each node and log it. Re-run whole graphs after a crash. | Smaller change. But a crash re-runs finished AI steps (cost) and gives no real resume point. The AI loops stay hand-written while-loops. It does not answer "not proper LangGraph". |
| 3. A job queue instead of graphs | Each step is a queued task. | Durable, but replaces LangGraph rather than using it properly. Most churn. |

## 5. How it works

### 5.1 Agents, names and hand-off

| Agent | Internal name (`graph_runs.graph`, folder) | Picks up jobs in status | Leaves them in | Thread id |
|---|---|---|---|---|
| Job Finder | `lead`, `graphs/lead/` | (daily search) | `shortlisted` | `lead:<NZ date>` |
| Resume | `resume`, `graphs/resume/` | `tailoring` | `ready` | `resume:<application_id>` |
| Outreach | `outreach`, `graphs/outreach/` (new) | `approved` | `sent` (via outbox) or apply-yourself | `outreach:<application_id>` |
| Follow-up | `follow_up`, `graphs/follow_up/` (new) | `sent`, `followed_up` | `replied`, `followed_up`, `closed` | none: a fresh sweep each tick |
| Prep | `prep`, `graphs/prep/` | prep pack `queued` | pack `done` | `prep:<pack_id>` |

- Folder and internal names stay as they are today. The page shows the friendly names. *(My call: renaming `lead` touches every query and test for no behaviour gain.)*
- The application's status is the only hand-off between agents, as today.
- The two approvals stay plain code, run by the manager before the agents:
  - `auto_service._approve_jobs`: `shortlisted` → `tailoring`
  - `auto_service._approve_resumes`: `ready` → `approved`
- Follow-up checks and queues across many jobs, and every action it takes is already safe to repeat. So it gets the step log but no saved thread.

### 5.2 Running an agent: `graphs/agent_runner.py`

- `run_agent(name, graph_input, deps, saver, *, fresh=False) -> GraphRunResult` is the one way to run an agent. It replaces `run_graph` agent by agent; `run_graph` remains for agents not yet moved.
  1. Create the `graph_runs` row with the thread id. The single-running rule per graph stays.
  2. Set `deps.run_id`.
  3. Compile the agent's graph with `saver`.
  4. Start or resume:
     - If the thread has a saved state with steps still to run and `fresh` is false, resume with input `None`.
     - Otherwise delete the thread and start with `graph_input`.
  5. Call `invoke(input, config, context=deps, durability="sync")` with `recursion_limit=50`, so a broken loop cannot spin.
  6. **On success:**
     - summarise
     - finish the run
     - delete the thread, so saved progress never piles up
  7. **On failure:**
     - record the error and the failed step
     - keep the thread, so the next attempt can carry on
- **Dependencies** come through LangGraph's `context_schema` and `Runtime`. Each agent's `Deps` dataclass is its context schema, gains `run_id: UUID | None = None`, and nodes take `(state, runtime: Runtime[XDeps])`. `config["configurable"]["deps"]` and the `get_deps` helpers go away, agent by agent.
- **Each step commits its own work.** `graphs/step_log.py` provides `logged_step(node, fn, info)`, used in `graph.py` around every node:
  1. Insert an `agent_steps` row with status `running`, then commit, so the page shows the step as running.
  2. Run the node.
  3. On success: mark the step `done` with a one-line summary, in the same transaction as the node's own writes, then commit.
  4. On error: roll back, mark the step `error` with the message, commit, and re-raise.

  The commit happens before LangGraph saves the step. So a crash can only ever cause a finished-but-unsaved step to run once more, never a saved step whose work was lost.
- **Step metadata lives in one place per agent:** `graphs/<agent>/steps.py`, holding `STEPS: dict[str, StepInfo]`. It maps each node to its page label, its kind (`step`, `ai`, `check`) and its summary function, which takes the node's returned update. The Agents page reads the same list.
- **Stale runs.** `runs_repo.mark_abandoned(conn, graph)` marks runs that have been running longer than `STALE_AFTER` as abandoned (`status = 'error'`, error `Abandoned: run did not finish`). It is split out of `runs_repo.start` (`start` still calls it), and every queue calls it before it picks work. An abandoned run counts as not tried, so the queue picks the job up again. If its thread is still saved, the run carries on; otherwise it starts fresh.

### 5.3 Saved progress: the Postgres saver

- **Package:** `langgraph-checkpoint-postgres==3.2.1`, with its dependencies `psycopg-pool>=3.2.0` and `orjson>=3.11.5`. Checked: it supports Python ≥3.10 and langgraph-checkpoint ≥4.3,<5, and the installed langgraph-checkpoint is 4.3.2.
- **Tables are created by our migration, not at runtime.**
  - The saver's own `setup()` runs `CREATE INDEX CONCURRENTLY`, which cannot run in a transaction (`app.db.migrate` runs migrations in one), and it would skip RLS.
  - So migration `0013_agents.sql` creates the saver's final schema exactly:
    - `checkpoint_migrations`, `checkpoints`, `checkpoint_blobs` and `checkpoint_writes`, including `checkpoint_writes.task_path`
    - its three `thread_id` indexes, created without `CONCURRENTLY`
  - It inserts versions 0–9 into `checkpoint_migrations`, so the saver sees itself as up to date, and turns RLS on for all four tables.
  - The app never calls `setup()`.
  - A test pins `len(PostgresSaver.MIGRATIONS) == 10`, so a saver upgrade that adds a migration fails the tests and forces a new migration file.
- **Connection.** The saver needs an autocommit connection with `dict_row`, separate from the nodes' transactional `conn`. Each agent run opens one with `graphs/checkpoints.open_saver(database_url)`, a context manager: `autocommit=True`, `prepare_threshold=None` (prepared statements off, like `app.db.client.connect`, so Supabase's pooler works), `row_factory=dict_row`. That avoids sharing one connection across scheduler threads. *(My call: no pool. Runs are minutes apart.)*
- **What gets saved.**
  - LangGraph saves each state field's new value after every step.
  - Pydantic models, UUIDs and datetimes round-trip (checked locally). But unlisted types only warn today and "will be blocked in a future version".
  - So `open_saver` builds the serializer with `JsonPlusSerializer(allowed_msgpack_modules=STATE_TYPES)`: one explicit list, in `graphs/checkpoints.py`, of every Pydantic type that appears in any agent state.
  - An explicit list blocks every type not on it (checked in langgraph-checkpoint 4.3.2's `_check_allowed`). So a test that saves and restores a full agent state through the real saver proves the list is complete.
- **State stays small.** After the step that stores something in the database, state carries ids, not the full objects. Counters and money spent live in state, never only in deps. A resumed run rebuilds its deps, and a counter kept only there would reset and let a loop pass its limit.

### 5.4 Steps that write must be safe to run twice

A step can run twice: once before a crash, after its commit, and once on resume. Each writing step handles this:

| Step | How it is safe |
|---|---|
| Job Finder stores jobs | Upsert on the job's dedupe hash (as today). |
| Job Finder scores | Skips applications that already have a score, so the AI is not paid again. |
| Resume `save_resume` | If the application is no longer `tailoring`, it returns the resume already saved instead of inserting a second one. |
| Prep `save` | Updates the pack by `pack_id`. |
| Outreach queues a message | The outbox row has a unique key `apply:<application_id>:<channel>`, and the insert is `on conflict do nothing`. |
| Follow-up queues a follow-up | Unique key `follow:<application_id>:<n>`. |
| Notifications | `notify_service.notify` already has a dedupe key. |

Today's `ARCHITECTURE.md` line "a failed run keeps no partial data" becomes: "a failed run keeps its finished steps, and the next attempt carries on".

### 5.5 Fresh start or carry on

- **The queue** (`process_tailoring_queue`, and later the manager) carries on a cut-off run.
- **Retry and Regenerate** (`tailor_one`) always start fresh. You asked for a new version, and `request_tailoring` has already moved the job back to `tailoring`.
- **A thread for a job that has left its agent's status** (for example `ready` after a crash in the last step) is never resumed. Starting that job again starts fresh.
  - The queue resumes only a thread whose abandoned run started after the job last moved into its agent's status.
  - A job that was declined and approved again starts fresh, because your CV may have changed in between.
- **A saved thread whose next step no longer exists** in the graph (after an upgrade renames a node) starts fresh instead of failing.

### 5.6 The manager

- **One graph:** `graphs/manager/`, run every 15 minutes by the scheduler. It replaces the separate `tailoring-queue`, `outbox` and `prep-queue` jobs. Only one manager runs at a time, using the outbox's advisory-lock pattern.
- **Nodes, all plain code:**
  1. `mark_abandoned`
  2. `approve_jobs` (Auto mode)
  3. `approve_resumes` (Auto mode)
  4. `check_work`: count waiting jobs per agent
  5. one node per agent with work, each running that agent through `run_agent` for each waiting job, oldest first
  6. `send`: today's `_send_due`, `_send_employer_whatsapp_due` and `notify_service.deliver`

  `routes.next_agent` picks the next agent that has work and is not paused, or ends. No AI picks the route.
- **The 7:00am search and the startup catch-up** stay their own cron job, running the Job Finder through `run_agent`. The 18:00 summary is unchanged.
- **Pause:** a new table `agent_settings (profile_id, agent, paused)`. The manager skips paused agents, and "Run now" ignores pause.

### 5.7 Outreach and Follow-up agents

They wrap today's functions rather than rewriting them. Each function becomes a node that calls the existing code, made public where it is private today.
- **Outreach nodes:**
  1. `queue_employer_whatsapp`: from `auto_service._queue_employer_whatsapp`
  2. `find_contacts`: the AI loop, section 7
  3. `pick_channel`: code; WhatsApp only if invited and allowed, else email to a published address, else apply-yourself
  4. `queue_send`: `outbox_service.queue_email` with the unique key
- **Follow-up nodes:**
  1. `check_bounces`
  2. `check_replies`
  3. `schedule_follow_ups`
  4. `calls`: poll results and dispatch due calls, only if calls are on

  They come from `outbox_job`.
- **Sending stays outside the agents,** in the manager's `send` node. `process_outbox` stays as a thin function that runs the same nodes in the same order, so the existing outbox tests keep their entry point.

### 5.8 Step log and API

- **Migration 0013:**
  - adds `graph_runs.thread_id text`
  - widens the `graph` check to include `follow_up` and `manager`
  - adds `agent_steps`:
    - `id bigserial`
    - `run_id uuid references graph_runs on delete cascade`
    - `node text`
    - `status` (`running`, `done`, `error`)
    - `summary text`
    - `error text`
    - `started_at timestamptz default clock_timestamp()`
    - `finished_at timestamptz`
    - an index on `(run_id, id)`
    - RLS on
- **Run times use `clock_timestamp()`,** not `now()`, everywhere a run or step finishes: `runs_repo.finish`, `runs_repo.fail`, `mark_abandoned`, and the prep pack's `finished_at`. Today's `now()` inside the run's transaction records the start time, which is why every run shows 0 seconds.
- **API (`api/agents.py`):**
  - `GET /agents/runs/{run_id}/steps?after=<step id>`: steps after that id, oldest first (part 1).
  - `GET /agents`: each agent's
    - friendly name
    - step list from its `steps.py`
    - pause flag
    - latest run (status, times, summary)
    - that run's steps

    (part 2)
  - `POST /agents/{name}/run` and `POST /agents/{name}/pause` (part 5).

### 5.9 The Agents page

- **Where:** route `/agents`, a nav item after Pipeline.
- **Layout:** the workflow view from the clickable design.
  - the timetable and manager card
  - agent cards in order, with the status chips and the two approval gates between them
  - each card's steps, with the AI-decided steps marked
  - the running step highlighted
- **Polling:** every 2 seconds while anything is running, every 30 seconds otherwise.
- **Types** are generated from an OpenAPI dump of `create_app().openapi()`, never from the running backend on port 8000.
- The code panel in the design is a teaching aid and is not built into the app.

## 6. Errors and budget

- A failing source or provider is reported in the run's `output.errors` and never fails a Job Finder run, as today.
- A failing step fails the run, keeps the thread, and shows as an error step.
- Each run's `output.cost_usd` adds up the AI cost of its steps.
- AI loops stop at their step limit or their cost limit, whichever comes first, and the reason goes in the step summary.

## 7. The three AI-decided loops (parts 3 and 4)

**What they share:**
- The pattern is an AI node, then a tool node (code), then a route in `routes.py`.
  - The AI node calls Claude through the app's existing provider, built from `Settings`, with `tool_choice: auto`.
  - The tool node carries out the AI's choice.
  - The route decides whether to go round again.
- The step count, the history of choices and the cost all live in state.
- Every round is one logged step, so its choice shows on the page.
- No loop has a tool that sends, queues or contacts anything.

**The three loops:**

| Loop | The AI picks | Hard limit | The tool can only |
|---|---|---|---|
| Job Finder extra searches: runs when fewer than 3 are shortlisted | up to 3 new search phrases | 2 extra rounds | search Trade Me, employer websites and Gmail alerts |
| Outreach contact pages | which pages on the employer's own site to read | 4 pages | read pages on the employer's own host; code keeps only contacts written on a page that was read (`verify_recruiter`) |
| Prep research: today's `explore` while-loop rebuilt as a graph cycle | search, read or look up the place | 3 steps, within the prep budget | gather facts; each choice is saved to the pack |

## 8. Testing

- **Unit tests:**
  - summaries
  - routes, including each loop's limits
  - the step wrapper, with a toy graph
- **Integration tests (real Postgres):**
  - migration 0013 creates the four saver tables and `agent_steps`, with RLS on
  - a toy two-step agent fails at step 2, then resumes without re-running step 1, and the thread is deleted after success
  - each agent's full state round-trips through the real saver with the explicit type list
  - for each moved agent, its existing tests stay green and a new test shows a cut-off run carrying on
- **Fakes:** the scripted LLM fakes in `tests/fakes.py`. Never a paid API.

## 9. Delivery in five parts

Each part ships working software and gets its own plan, written after the part before it is built, so it can use the real names.

1. **Foundation, with Resume as the pilot.**
   - the saver package and migration 0013
   - the `finished_at` fix
   - `open_saver`, the step wrapper and the step log
   - `run_agent`
   - Resume on `run_agent`, carrying on cut-off runs
   - the steps API
   - docs
2. **The Agents page**, read-only, plus `GET /agents`.
3. **Job Finder and Prep on `run_agent`,** with their two AI loops.
4. **Outreach and Follow-up as agents,** with the contact-pages loop.
5. **The manager graph,** pause and Run now, and the scheduler switch.

## 10. Calls I made (check these while reading)

- Keep `graph_runs` (adding `thread_id`) instead of a new `agent_runs` table; the page reads `graph_runs` + `agent_steps`.
- Keep the folder and internal names (`lead` for Job Finder).
- Saver tables come from our migration, `setup()` is never called, and a test pins the saver's migration count.
- A fresh saver connection per run, with no pool.
- Steps commit their own work through one wrapper, and the step log is written in the same transaction.
- Delete a thread after success. Retry and Regenerate start fresh. Queues carry on cut-off runs.
- Follow-up has no saved thread.
- Sending stays outside the agents.

## 11. Left to the builder

- Exact summary wording for each step (short, plain, with numbers).
- Internal helper names inside a node file.
- Index names in migration 0013.
