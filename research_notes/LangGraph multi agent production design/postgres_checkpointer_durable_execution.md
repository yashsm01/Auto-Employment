# LangGraph 1.x Postgres Checkpointer and Durable Execution (sync, psycopg3)

Research date context: 2026-12-06. Sources are official LangChain docs, the langgraph-checkpoint-postgres README and pyproject (GitHub main), PyPI pages, and a few LangChain forum posts (marked unofficial). Several items could not be verified from primary sources; they are listed under Gaps.

## Package and versions

### Takeaway
Use `langgraph-checkpoint-postgres` 3.2.x (latest seen: 3.2.1) with `langgraph-checkpoint` >=4.3.0,<5.0.0. The package needs psycopg 3 and psycopg-pool. Python is >=3.11 per pyproject, but PyPI lists >=3.10, so check the wheel metadata before pinning.

### Cited Findings
- Latest checkpoint-postgres on PyPI: 3.2.1, released Nov 14, 2026; Requires-Python >=3.10 on the PyPI page. Recent history: 3.2.0 (Oct 14, 2026), 3.1.3 (Oct 12), 3.1.2 (Aug 7), 3.1.1 (Jul 30), 3.1.0 (May 12, 2026). — [PyPI langgraph-checkpoint-postgres](https://pypi.org/project/langgraph-checkpoint-postgres/)
- pyproject for 3.2.1 on GitHub main: `requires-python >=3.11`; runtime deps `langgraph-checkpoint >=4.3.0,<5.0.0`, `orjson >=3.11.5`, `psycopg >=3.2.0`, `psycopg-pool >=3.2.0`; no optional extras; `psycopg[binary]` appears only in the test group. — [pyproject.toml](https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/pyproject.toml)
- Python-version conflict: PyPI says >=3.10 while main pyproject says >=3.11. Treat main as newer and verify with `pip show`/wheel METADATA. — both pages above
- README install: `uv add langgraph-checkpoint-postgres`; it pulls `psycopg` with no extras; the README suggests `psycopg[binary]` as the alternative. — [README](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres)
- langgraph-checkpoint PyPI: latest 4.3.2 (Nov 14, 2026), Requires-Python >=3.10; 4.0.0 released Jan 12, 2026. Dependency list not shown on the page. — [PyPI langgraph-checkpoint](https://pypi.org/project/langgraph-checkpoint/)
- langgraph PyPI: latest 1.2.25 (Dec 1, 2026), Requires-Python >=3.10. 1.2.3 is yanked ("unintended merging strategy regression"); 1.2.4 and later are fine. Dependency constraints not shown on the page. — [PyPI langgraph](https://pypi.org/project/langgraph/)

### Inferences
- A working pin for LangGraph 1.2.x is `langgraph>=1.2.4,<1.3` (or the current 1.2.25), `langgraph-checkpoint>=4.3,<5`, and `langgraph-checkpoint-postgres>=3.2.1,<4`. Confirm that `langgraph` 1.2.x requires `langgraph-checkpoint` 4.x by reading its METADATA; this was not verified.
- Nothing here is 0.x-specific, but older checkpoint-postgres 2.x/3.0.x releases on the 4.0 line may behave differently.

### Gaps
- Exact langgraph 1.2.x -> langgraph-checkpoint pin: not read from metadata.
- Whether `psycopg-pool` is a hard dependency or only used in the pool example: the pyproject lists it as runtime.

## Setup: from_conn_string vs manual connection vs pool

### Takeaway
`PostgresSaver.from_conn_string(...)` is the simplest sync path. A manually created psycopg connection must use `autocommit=True` and `row_factory=dict_row`, or setup and reads break. A `ConnectionPool` pattern is not shown in the README, so verify it before relying on it.

### Cited Findings
- Sync from_conn_string usage:
  ```python
  DB_URI = "postgres://postgres:postgres@localhost:5432/postgres?sslmode=disable"
  with PostgresSaver.from_conn_string(DB_URI) as checkpointer:
      checkpointer.setup()
  ```
  — [README](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres)
- Manual connection must include `autocommit=True` and `row_factory=dict_row` (`from psycopg.rows import dict_row`). Without autocommit, `.setup()` may not persist tables; without dict_row, reads fail with `TypeError: tuple indices must be integers or slices, not str`. — [README](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres)
- Pool settings used in a community report (unofficial): `ConnectionPool(..., kwargs={"autocommit": True, "row_factory": dict_row, "prepare_threshold": 0})`. The poster's background runs failed with "server closed the connection unexpectedly" after fewer than 10 runs and did not recover until restart. No accepted fix was posted; the poster also used `open=False` and never opened the pool. — [LangChain forum thread (unofficial, unresolved)](https://forum.langchain.com/t/postgres-checkpointer-error-with-the-pool/1195)
- `thread_id` must be under 255 characters for PostgresSaver. — [LangChain persistence docs](https://docs.langchain.com/oss/python/langgraph/persistence)
- The `.setup()` call creates tables with indexes. README says to call it the first time you use the checkpointer. — README; persistence docs
- Tables from the migration list in `base.py`: `checkpoint_migrations (v INTEGER PRIMARY KEY)`, `checkpoints` (PK `thread_id, checkpoint_ns, checkpoint_id`; `checkpoint` and `metadata` JSONB), `checkpoint_blobs` (PK `thread_id, checkpoint_ns, channel, version`; `blob` BYTEA), `checkpoint_writes` (PK `thread_id, checkpoint_ns, checkpoint_id, task_id, idx`). Migrations are versioned strings in a MIGRATIONS list; `setup()` applies those not yet recorded. — [base.py](https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/langgraph/checkpoint/postgres/base.py)
- Schema placement: the constructor takes `schema` (default `"public"`). — forum post on service-owned migrations (unofficial), [link](https://forum.langchain.com/t/production-use-of-postgressaver-service-owned-migrations-and-checkpoint-retention-in-node-js/4481)
- Migration advice from that unofficial forum thread: run `setup()` once as a deploy step before app startup, which the poster called "a reasonable production pattern". Copying the SQL into your own migrations is discouraged because `checkpoint_migrations` must stay in sync or `setup()` may re-run migrations. Same source.

### Inferences
- The app should call `setup()` once at process startup (or as a deploy step), not on every run. Calling it repeatedly is safe because it is migration-versioned, but it costs round trips.
- Using the checkpointer's tables alongside your own app tables is fine: they live in the same database under their own names. Keep your app's writes and the checkpointer on separate connections unless you deliberately share a transaction (see the transaction section). Do not hand-edit the checkpoint tables.
- For a sync APScheduler app, a dedicated pool or one connection per worker thread is safer than sharing a single connection across threads. The sharing rule for `Connection` objects was not verified in the source.

### Gaps
- The README gives no `ConnectionPool` example and no `prepare_threshold` guidance. The `prepare_threshold: 0` setting appears only in the forum post; its effect was not explained.
- Whether `PostgresSaver` is thread-safe when shared across threads was not verified.

## thread_id design, checkpoint_ns, subgraphs

### Takeaway
One thread per long-lived business entity (for example, one per job application) gives a durable, resumable history per entity. One thread per run is simpler for one-shot pipelines. Subgraph checkpoints are keyed by `checkpoint_ns`; the default behavior for subgraph checkpointers was not confirmed.

### Cited Findings
- A `thread_id` is required whenever a checkpointer is used; config looks like `{"configurable": {"thread_id": "1"}}`. Without it, state cannot be saved or resumed. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- `checkpoint_ns` is `""` for the parent graph. A subgraph gets `"node_name:uuid"`, and nested subgraphs are joined with `|`. A node can read its namespace from `config["configurable"]["checkpoint_ns"]`. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- The persistence docs say each subgraph manages its own checkpoint namespace, and a parent may not immediately see subgraph updates. Suggested fixes: shared state through a store, or having the subgraph write to the parent checkpoint. — [Persistence docs](https://docs.langchain.com/oss/python/langgraph/persistence)
- The Postgres primary key for `checkpoints` includes `checkpoint_ns`, so parent and subgraph checkpoints for one thread sit in the same table, split by namespace. — base.py (see above)

### Inferences
- Recommended key: `thread_id = f"job-application:{application_id}"` (or a UUID mapped in your own table). Keep it under 255 characters. Add a per-run field in state, not in the thread id, if you need run history.
- Avoid using a fresh thread per attempt for the same application: retries would then not see prior progress.

### Gaps
- `checkpointer=True/False` on subgraphs: the docs I reached did not describe the behavior. Read the subgraph section of the LangGraph Graph API / subgraph docs before using it.
- Behavior of parent and subgraph checkpoints during resume was described only briefly.

## Resuming a failed or interrupted run

### Takeaway
Call `graph.invoke(None, config)` with the same `thread_id` to continue from the latest checkpoint. Successful sibling nodes in a failed super-step are not re-run. The node that failed (or was mid-run) starts again from its beginning.

### Cited Findings
- To retry unfinished work, call `graph.invoke(None, config)` with the same thread config; it "loads the latest checkpoint and retries unfinished work". To resume from a specific snapshot, pass that snapshot's config. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- When a node fails in a super-step, LangGraph stores the successful nodes' writes from that step. On resume, those nodes are not re-run. Writes are saved per task, and the full checkpoint is committed when the super-step completes. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- Interrupts: `graph.invoke(Command(resume=answer), config)`. The interrupted node restarts from its beginning on resume. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- `graph.get_state(config)` returns a `StateSnapshot` for the latest checkpoint; passing `checkpoint_id` returns that one. `graph.get_state_history(config)` returns snapshots newest first. `StateSnapshot` has `values`, `next`, `config`, `metadata`, `created_at`, `parent_config`, `tasks`. `metadata["source"]` is `"input"`, `"loop"`, or `"update"`; `metadata["step"]` is the super-step counter. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- Thread completion: a finished thread has an empty `next` tuple on `get_state(config)`. (Inferred from StateSnapshot.next; the docs excerpt did not state this explicitly.)
- Functional API resume: "Resume starts at the beginning of the entrypoint"; completed task results are restored from the checkpointer, not recomputed. Interrupt values are matched by index, so changing the order of interrupts can attach a resume value to the wrong interrupt. — [Functional API docs](https://docs.langchain.com/oss/python/langgraph/functional-api.md)

### Inferences
- For the app: on startup, scan for threads whose latest snapshot has non-empty `next` and whose last run is older than a timeout, then `invoke(None, config)` from the APScheduler job. Mark a run as complete only when `next` is empty and your own status row says so.
- Graph API nodes that fail re-run from their start. Anything a node did before raising will happen again.

### Gaps
- No official recipe for detecting a crashed (vs. paused) run was found. Use your own status table.
- Exact `next` semantics on a finished thread were not confirmed from the docs.

## Durability modes (1.x)

### Takeaway
`durability=` is passed to any execution call (for example `graph.stream(..., durability="sync")`). `"exit"` is fastest and loses everything on a crash mid-run. `"sync"` is the safest choice for a graph that makes external calls.

### Cited Findings
- `"exit"`: "LangGraph persists changes only when graph execution exits" (success, error, or interrupt). Best performance; intermediate state is lost on a crash. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- `"async"`: persists while the next step runs. Good balance; checkpoints can be lost if the process crashes mid-execution. — same source
- `"sync"`: persists before the next step starts; highest durability at a performance cost. On a new thread, the input checkpoint and step 0 commit before the first user node runs. — same source
- On `"exit"`, a crash before exit leaves no checkpoint for a new thread at all. — same source

### Inferences
- For this app (external side effects, slow LLM/web calls), use `durability="sync"`. The cost is one checkpoint write per super-step, which is small compared with a web fetch or an LLM call.

### Gaps
- No benchmark numbers for the per-mode cost were found. Measure with the actual graph.

## Serialization, encryption, and state size

### Takeaway
The default `JsonPlusSerializer` (ormsgpack plus JSON) handles LangChain/LangGraph objects, datetimes, enums, and similar. Pydantic models and UUIDs were not explicitly listed in the sources read, so test them. Pickle is an opt-in fallback. Large state (full page text) is written at every super-step, so keep big blobs out of state.

### Cited Findings
- Default serializer: `JsonPlusSerializer`, ormsgpack and JSON; handles LangChain/LangGraph primitives, datetimes, enums. Pandas DataFrames are not supported by msgpack. Pickle fallback: `JsonPlusSerializer(pickle_fallback=True)` passed as the `serde` argument. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- Encryption: pass `EncryptedSerializer` as `serde` on any `BaseCheckpointSaver`. `EncryptedSerializer.from_pycryptodome_aes()` reads `LANGGRAPH_AES_KEY` or accepts `key`. A custom cipher implements `CipherProtocol`. — same source
- Security note: restrict deserialization with `LANGGRAPH_STRICT_MSGPACK=true` or an explicit `allowed_msgpack_modules` list. — [README](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres)
- Checkpoint growth: `checkpoint_blobs` can grow faster than `checkpoints` because channel values are stored there. Forum report (unofficial). — [forum search summary](https://forum.langchain.com/t/how-to-handle-growing-checkpoint-blob/4448)
- Functional API: task outputs must be JSON-serializable. — [Functional API docs](https://docs.langchain.com/oss/python/langgraph/functional-api.md)

### Inferences
- Store only IDs, status, and small structured fields in graph state. Put full page text in your own table (or on disk) keyed by a content hash, and reference that key in state. This keeps each checkpoint small and avoids re-writing the page at every step.
- Use Pydantic models only after round-trip tests with the actual serializer; the sources read did not confirm that Pydantic or UUID serialize without pickle.

### Gaps
- Exact support for Pydantic models, UUID, and Decimal in `JsonPlusSerializer` was not confirmed from source.
- Size cost per checkpoint for a given state was not measured.

## Cleanup, TTL, table growth

### Takeaway
There is no built-in TTL in the Python library. Growth is real. Prune by thread age with your own job calling `delete_thread`. Built-in `prune` for PostgresSaver was tracked in issue #8531, which closed on Oct 14, 2026 via PR #9290; verify whether your installed version includes it.

### Cited Findings
- Checkpoints accumulate; the docs advise pruning old checkpoints or a retention policy. — [Persistence docs](https://docs.langchain.com/oss/python/langgraph/persistence)
- Issue #8531 "[Feature] Add safe prune support to Postgres checkpoint savers": Postgres savers did not implement `prune`/`aprune`; the proposal has `delete` (remove all rows for given threads) and `keep_latest` (keep latest checkpoint per thread+namespace plus the writes and blobs needed to resume) strategies, and fails closed for `DeltaChannel`. Status: closed Oct 14, 2026 (PR #9290); PR #9247 auto-closed. — [GitHub issue #8531](https://github.com/langchain-ai/langgraph/issues/8531)
- Unofficial: `keep_latest` pruning that removes blobs naively can break resumes, because blobs are shared across checkpoints. — [forum thread](https://forum.langchain.com/t/production-use-of-postgressaver-service-owned-migrations-and-checkpoint-retention-in-node-js/4481)
- Unofficial: a 287 GB `checkpoints` table and a 40 GB growth in six weeks were reported with no retention policy (anecdotes). — [search summary of forum/blog posts](https://forum.langchain.com/t/how-to-handle-growing-checkpoint-blob/4448); not verified individually.
- Custom checkpointer guide: a delete of a thread must remove checkpoint rows and write rows. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)

### Inferences
- Run a daily cleanup job that calls `checkpointer.delete_thread(thread_id)` for completed threads older than N days (your own table holds `thread_id`, `status`, `finished_at`). Confirm that `delete_thread` exists on `PostgresSaver` in the installed version before relying on it.
- Monitor row counts and size of all three tables, not just `checkpoints`.

### Gaps
- `delete_thread` method signature on PostgresSaver was not read from source.
- Whether `prune` shipped in a specific 3.x release was not confirmed (only the issue close date).

## Idempotency and side effects

### Takeaway
Official guidance: put side effects (emails, writes, API calls) in tasks, and make them idempotent, because a task that started but did not finish runs again on resume. Idempotency keys and check-before-write are the standard patterns.

### Cited Findings
- "Put side effects (writing a file, sending an email) in tasks so resume does not run them again." — [Functional API docs](https://docs.langchain.com/oss/python/langgraph/functional-api.md)
- "A task that started but did not finish may run again, so use idempotency keys or check existing results before writing." — same source
- "Place API calls and other writes inside tasks, and design those tasks to be safe if they run again." — same source
- "Keep values that change between attempts (random numbers, wall-clock time) inside tasks." — same source
- `@task` calls start immediately; the entrypoint blocks only on `.result()`. Tasks can only be called from an entrypoint, another task, or a Graph API node. — same source
- Snippet: `checkpointer = InMemorySaver()`, `@entrypoint(checkpointer=checkpointer)`, `@task def slow_computation(...)`, `future = slow_computation(x); return future.result()`. — same source
- Graph API: after an interrupt or retry the node reruns from the start of its function; side effects before a pause run again; recommended mitigations are idempotency keys, upserts, or read-before-write. — [durable execution search summary](https://docs.langchain.com/oss/python/langgraph/functional-api) (from search excerpts; the durable-execution page itself was not retrievable: returned 404 on the URL tried)

### Inferences (practical patterns for this app)
- Email/WhatsApp send: write an `outbox` row first in a DB transaction with a unique `idempotency_key` (for example `sha256(application_id + template + recipient)`), then have a separate sender that claims the row (`SELECT ... FOR UPDATE SKIP LOCKED`), sends with the key as the provider's idempotency header if supported, and then marks it sent. The graph node only inserts the outbox row, so a re-run inserts zero or one row via `ON CONFLICT DO NOTHING`.
- DB writes in a node: use `INSERT ... ON CONFLICT (natural_key) DO UPDATE/NOTHING` so a re-run is a no-op. Avoid check-then-insert without a unique constraint.
- Check-then-act: do the check and the act in one transaction with a unique constraint or advisory lock; a bare "select, then send" can double-send if two workers overlap.
- Outbox pattern makes the external side effect idempotent at the sender (keys + status), not in the graph.

### Gaps
- No official LangGraph guidance was found specifically on email/WhatsApp providers' idempotency headers; check each provider's docs.

## Atomicity: node DB writes vs checkpoint

### Takeaway
The node's own DB writes and LangGraph's checkpoint are not one atomic transaction unless you deliberately share a connection and transaction with the checkpointer, and that is not a documented pattern. Assume a crash between the node's commit and the checkpoint commit causes the node to run again. Make the node's writes idempotent.

### Cited Findings
- Checkpoint commit happens at the end of a super-step, and writes are saved per task as they complete. — [Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers.md)
- Source comment in the Postgres saver: "A run saves a superstep's writes in the background, where they can commit before their checkpoint does." — [base.py](https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/langgraph/checkpoint/postgres/base.py)
- Durability `"exit"` can lose all progress on a crash; `"async"` can lose the latest checkpoint. — Checkpointers docs

### Inferences
- If the process dies after a node commits its DB rows but before the checkpoint is saved, the resumed run re-executes that node. Its inserts must therefore be idempotent (unique constraints / ON CONFLICT). Its external sends must go through an outbox with keys.
- If the process dies before a node commits, the node re-runs from scratch; nothing extra is needed for correctness beyond idempotency.
- Do not try to share the checkpointer's connection with app writes to get atomicity; it would couple the library's internals to your transactions and the library does not document that pattern.

### Gaps
- Exact transactional behavior of `put()` and `put_writes()` was not visible in the fetched source (only base.py was read). Read `libs/checkpoint-postgres/langgraph/checkpoint/postgres/__init__.py` or `shallow.py` to confirm before making claims about commit order.

## Flags: 0.x or async only

- Anything `AsyncPostgresSaver`/`aput`/`alist` is async-only; this app is sync, so use `PostgresSaver`.
- The README's `AsyncPostgresSaver` example does not call `.setup()`; do not copy that to sync code. Sync requires `.setup()`.
- Older `langgraph-checkpoint` 2.x/3.x APIs differ; this note assumes 4.x.
- The `pickle_fallback` and `EncryptedSerializer` options are the 1.x public surface named in the docs read.

## Overall Gaps (summary)

- Verified: package versions and pins, pyproject deps, durability modes, resume behavior, pending-write semantics, idempotency guidance, table names.
- Not verified: `ConnectionPool` setup, `prepare_threshold` effects, `delete_thread` on PostgresSaver, subgraph `checkpointer=True/False` semantics, exact transactional commit order in put(), Pydantic/UUID serialization round trip, and whether `prune` is in a given release.
- The LangGraph durable-execution page at `/oss/python/durable-execution` returned 404 and `/oss/python/langgraph/durable-execution` returned no durability text; the durability facts above come from the Checkpointers page.
