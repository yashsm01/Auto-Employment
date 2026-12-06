# LangGraph 0.6 to 1.x: Breaking Changes, Deprecations, and Production Pitfalls

Scope: Python only. Target: langgraph 1.2.x, langgraph-prebuilt 1.1.x, langgraph-checkpoint 4.3.x, langgraph-checkpoint-postgres 3.2.x. Research date context: 2026-12-06.

Legend: **[official]** = fetched from docs.langchain.com or github.com/langchain-ai. **[unverified]** = from training knowledge or a secondary source, not confirmed in this research. **[unofficial]** = third-party write-up.

Note on tooling: several fetches returned summaries from a small model rather than verbatim page text. Where a claim matters, re-check the cited page before acting on it.

---

## Key question 1: LangGraph 1.0 release

### Takeaway
1.0 was a stability release. The graph primitives (state, nodes, edges) and execution model were stated to be unchanged, and the breaking-change surface was small: `create_react_agent` and related prebuilt helpers moved to LangChain `create_agent`, `MessageGraph` moved to `StateGraph`, and `ValidationNode` was removed. Verify each item below against your own code.

### Cited Findings
- 1.0 is a stable LTS release; "no breaking changes until 2.0"; 1.0 stays ACTIVE until 2.0 ships, then MAINTENANCE for at least one year. [LangChain 1.0 announcement](https://blog.langchain.com/langchain-langgraph-1dot0); [release policy](https://docs.langchain.com/oss/python/release-policy)
- Graph primitives (state, nodes, edges) and the execution/runtime model are unchanged. [LangGraph v1 release docs](https://docs.langchain.com/oss/python/releases/langgraph-v1) (search summary; re-verify)
- Minimum Python is 3.10 (3.9 dropped). LangChain 1.5 and langchain-core 1.8 require Python 3.11. [LangGraph v1 migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1)
- Minimum versions: `langgraph>=1.0.0`, `langchain-core>=0.3.0`. [migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1)
- `create_react_agent` (`langgraph.prebuilt`) is replaced by `create_agent` (`langchain.agents`). The argument `prompt=` becomes `system_prompt=`. [migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1)
- `AgentState`, `AgentStatePydantic`, `AgentStateWithStructuredResponse`, and the Pydantic variant map to `langchain.agents.AgentState`. The two Pydantic variants no longer use Pydantic state. [migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1)
- `HumanInterruptConfig` and `ActionRequest` map to `langchain.agents.middleware.human_in_the_loop.InterruptOnConfig`. `HumanInterrupt` maps to `...human_in_the_loop.HITLRequest`. [migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1)
- `MessageGraph` is replaced by `StateGraph` with a `messages` key (use `add_messages` reducer). [migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1)
- `ValidationNode` was removed; the migration page says tools validate input automatically under `create_agent`. **Conflict:** a PyPI page for langgraph-prebuilt 1.1.0a2 still documents `ValidationNode`. Treat its removal as "removed from the 1.0 migration path, confirm in your installed version with `python -c "from langgraph.prebuilt import ValidationNode"`". [migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1); [PyPI 1.1.0a2 via search](https://pypi.org/project/langgraph-prebuilt/1.1.0a2/)
- `interrupt()`, `Command`, `Send`, checkpointers, and `MemorySaver` are stated to work unchanged. [migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1)
- The 1.0.0 GitHub release lists only packaging, cursory Python 3.14 support, and docs style changes. No breaking-change list is in the release note itself. [GitHub release 1.0.0](https://github.com/langchain-ai/langgraph/releases/tag/1.0.0)
- LangGraph 0.4 is in MAINTENANCE until December 2026. [release policy](https://docs.langchain.com/oss/python/release-policy)

### Items NOT confirmed in this research (check your code and the reference docs)
- `set_entry_point`: not on any fetched page. [unverified] Believed to remain as shorthand for `add_edge(START, node)`. Prefer `add_edge(START, ...)`, which the official Graph API page uses.
- `config["configurable"]` for dependencies vs `context_schema` / `Runtime`: the official Graph API page shows `StateGraph(State, context_schema=ContextSchema)`, a `Runtime[ContextSchema]` node parameter, and `graph.invoke(..., context={...})`. Use this for injected dependencies. [official, Graph API page; summary-verified] Whether `configurable` for dependencies is deprecated or only discouraged is not confirmed here. [unverified]
- `checkpoint_during` and `durability`: the durable-execution and persistence pages could not be fetched or did not cover them. [unverified] Believed: `checkpoint_during` was superseded by a `durability` parameter with values `"sync"`, `"async"`, `"exit"` (introduced in 0.6). Confirm exact names in the `compile()` / `invoke()` reference before changing code.
- Namespace renames beyond the list above: not confirmed. Grep your imports for `langgraph.prebuilt` and `langchain` agent helpers.

### Inferences
- A 0.6 app most likely breaks at imports (`create_react_agent`, `AgentState*`, `HumanInterrupt*`, `MessageGraph`, `ValidationNode`), not at graph-building code.
- Custom `StateGraph` code using `add_edge`, reducers, `interrupt`, and `Command` should run unchanged.

### Gaps
- No official, complete 0.6 to 1.0 diff table was found. The changelog page links to the migration guide and does not list 1.0.0 details itself. [changelog](https://docs.langchain.com/oss/python/langgraph/changelog-py)

---

## Key question 2: Changes in 1.1, 1.2, prebuilt 1.1, checkpoint 3.x/4.x

### Takeaway
1.1 added the v2 streaming / invoke output format (opt-in). 1.2 added per-node timeouts, node error handlers, graceful drain, DeltaChannel (beta), and streaming v3 (beta). Patch releases in late 2026 fixed message-reducer and streaming edge cases, so pin a patch floor.

### Cited Findings
**langgraph 1.1.0 (Mar 10, 2026)** [official changelog](https://docs.langchain.com/oss/python/langgraph/changelog-py)
- `version="v2"` on `stream()` / `astream()` returns unified `StreamPart` chunks with `type`, `ns`, `data`. Per-mode TypedDicts are importable from `langgraph.types`.
- `version="v2"` on `invoke()` / `ainvoke()` returns a `GraphOutput` with `.value` and `.interrupts`.
- With v2, `invoke()` and `values`-mode stream output are coerced to the declared Pydantic/dataclass type.
- Fixes: time travel with interrupts no longer reuses stale RESUME values on replay; subgraphs restore the right checkpoint for parent historical state.
- Deprecation: dict-style access on `GraphOutput` is deprecated (kept for gradual migration). The page names no replacement; use `.value` / `.interrupts`.
- The page lists no breaking changes; v2 is opt-in.

**langgraph 1.2.0 (May 12, 2026)** [official changelog](https://docs.langchain.com/oss/python/langgraph/changelog-py)
- `DeltaChannel` (beta): stores per-step deltas instead of full accumulated values; `snapshot_frequency=K` writes a full snapshot every K steps.
- Per-node timeouts: `timeout=` on `add_node` with `TimeoutPolicy` (`run_timeout`, `idle_timeout`). Raises `NodeTimeoutError`, clears that attempt's writes, hands off to the retry policy. **Async nodes only.** [official changelog]
- Node error handlers: `error_handler=` on `add_node`, runs after retries are exhausted, receives `NodeError`, can return a `Command`. Python-only. [official changelog]
- Graceful shutdown: `RunControl` with `request_drain()` stops after the current superstep, saves a resumable checkpoint, and the run raises `GraphDrained`. [official changelog]
- Event streaming v3 (beta): `version="v3"` on `stream_events()` / `astream_events()` exposes `run.values`, `run.messages`, `run.lifecycle`, `run.subgraphs`. v1 and v2 unchanged. [official changelog]
- Some secondary sources say streaming v3 is GA in 1.2. The official changelog says beta. Follow the official changelog. [unofficial conflict: [byteiota write-up](https://byteiota.com/langgraph-1-2-per-node-timeouts-deltachannel-and-streaming-v3/)]

**1.2.x patch releases (from GitHub releases summary)** [official, via fetch summary](https://github.com/langchain-ai/langgraph/releases)
- 1.2.22 (14 Nov): streaming child graphs on own thread; `add_messages` skips conversion for plain messages; performance work on wide states.
- 1.2.23 (19 Nov): `Send`-dispatched tool calls get the same state as an edge.
- 1.2.24 (20 Nov): `REMOVE_ALL_MESSAGES` handled in `_messages_delta_reducer`; `None` checkpoints handled in `DeltaChannel`.
- 1.2.25 (01 Dec): `add_messages` writes and `StateGraph` input message IDs assigned before save; `stream_mode="tools"` streams tool events live and is in the public `StreamMode` type; `__root__` channel renamed to a `ROOT` constant.
- Note: a fetch summary said `__root__` renamed to `ROOT`. If your code or a custom checkpointer references `__root__`, verify it.

**langgraph-prebuilt 1.1.x** [official releases page summary]
- 1.1.3 (19 Nov): `wrap_tool_call` state overrides reach the tool; includes the `Send` state fix.
- 1.1.2 (14 Nov): error message formatting only when raising.
- 1.1.0a1 (alpha): ToolRuntime tools default to an empty list (per release page). [prebuilt 1.1.0a1 release via search](https://newreleases.io/project/github/langchain-ai/langgraph/release/prebuilt==1.1.0)

**langgraph-checkpoint 4.3.x / langgraph-checkpoint-postgres 3.2.x** [official releases page summary]
- checkpoint 4.3.2 (14 Nov): `InMemoryStore` search stops at the requested page; batched store reads deduped.
- checkpoint-postgres 3.2.1 (14 Nov): lone store read outside a pipeline; async saver lock skipped for connection pools; no pending-writes thread hop.
- checkpoint-sqlite 3.1.3 and checkpoint 4.3.1 exist; contents not checked.

### Inferences
- Upgrading 0.6 to 1.2 needs no graph-logic change unless you use removed prebuilt helpers or `MessageGraph`.
- If you adopt `version="v2"` streaming, update code that reads `chunk["..."]` tuples.
- If `Node` calls are synchronous, do not expect `timeout=` to apply (async only).

### Gaps
- Release notes for 1.2.1 to 1.2.21 were not read. Only the 1.2.22 to 1.2.25 window was fetched via summary.
- The official changelog did not expose a `1.1.x` patch list. Read GitHub release notes for exact patch contents before pinning a patch floor.

---

## Key question 3: Production pitfalls and fixes

### Takeaway
Most production failures are: unbounded loops hitting `GraphRecursionError`, parallel writes to a key without a reducer (`INVALID_CONCURRENT_GRAPH_UPDATE`), non-idempotent code before `interrupt()`, and large state checkpointed every step.

### 3.1 Infinite loops and GraphRecursionError
- Recursion limit caps super-steps per run; exceeded raises `GraphRecursionError`. Override with the top-level config key `recursion_limit` (NOT under `configurable`) or env var `LANGGRAPH_DEFAULT_RECURSION_LIMIT`. [official, Graph API page, summary-verified](https://docs.langchain.com/oss/python/langgraph/graph-api)
- Default: a fetch summary says 10,007 starting in 1.1.4, and 10,000 in 1.0.6 to 1.1.3. [unverified: single summary; check the Graph API page directly]
- Fix: every conditional-edge cycle needs an explicit exit (a counter in state, or a max-iterations check that routes to END). Raising `recursion_limit` only hides a loop that has no exit. [inference from official guidance]

### 3.2 Giant shared state
- Store references (IDs, paths, short summaries), not full documents, binary blobs, or raw tool output. Each checkpoint serializes state. [general practice; unverified specific source]
- Use private or input/output schemas to hide internal channels from callers. [official, use-graph-api page, summary]
- For large accumulated state, consider `DeltaChannel` (1.2 beta) to avoid full-state serialization each step. [official changelog]

### 3.3 Non-serializable objects in state
- State is checkpointed. Clients, sessions, locks, open file handles, and LLM client objects must NOT be in state. Pass them via `context_schema` / `Runtime` or closures set at build time. [inference from checkpoint design; official "Runtime context passes dependencies into nodes without putting them in graph state" quote, summary-verified]
- `interrupt()` payloads must be JSON-serializable. [official, interrupts page, summary]

### 3.4 Mutating state in place
- Nodes should return partial update dicts, not mutate the input state object. Keys without a reducer are overwritten by returned values. [official, Graph API and use-graph-api pages, summary-verified]
- Fix: `return {"key": new_value}`; copy lists/dicts before changing them.

### 3.5 Two nodes writing the same key in one super-step without a reducer
- Error: `INVALID_CONCURRENT_GRAPH_UPDATE` (`InvalidUpdateError`). Triggered by parallel fan-out writing a key with no reducer. [official error page](https://docs.langchain.com/oss/python/langgraph/errors/INVALID_CONCURRENT_GRAPH_UPDATE)
- Fix: declare a reducer, e.g. `some_key: Annotated[list, operator.add]` (append) or `add_messages` for message lists. [official error page]
- Also check: returned dict containing keys not declared in State or type mismatch can produce the same symptom. [unofficial: search summary of third-party guides]

### 3.6 Non-idempotent work before interrupt()
- On resume, the node restarts from the beginning, so "any code before the interrupt runs again." Side effects before `interrupt()` must be idempotent (upsert, or move the side effect after `interrupt()`). [official, interrupts page, summary-verified]
- Do not wrap `interrupt()` in a bare `try/except`; it catches the pause exception. Catch specific exception types. [official]
- Keep interrupt calls in the same order on each run; matching is index-based. [official]
- Avoid `while True` + `interrupt()` in one node; loop with a conditional edge. [official]
- Re-read external state (price, inventory, policy) after a long pause before a mutating action. [official]
- Static `interrupt_before` / `interrupt_after` are for debugging, not human-in-the-loop; they must be re-passed each call. [official]

### 3.7 Long-running blocking calls inside nodes
- Use async nodes for I/O-bound work. Per-node `TimeoutPolicy` works only for async nodes in 1.2. [official changelog]
- Use `retry_policy=` on `add_node` for flaky calls; `error_handler=` for post-retry handling (1.2). [official changelog; use-graph-api page]
- [unverified] Blocking sync calls in an async graph stall the event loop; use `asyncio.to_thread` or async clients.

### 3.8 Thread safety with a shared compiled graph
- [unverified / general] A compiled graph is intended to be reused across calls; isolate concurrent runs with distinct `thread_id` values. Do not share one mutable object across runs via closures or global state. Use a fresh checkpointer or verify concurrency behaviour for your checkpointer.
- Official testing guidance warns that calling a node directly via `graph.nodes[...]` bypasses checkpointers. [official, test page, summary]

### 3.9 Compiling per call vs once
- [unverified / general] Compile once at module or app startup and reuse. Recompiling per request wastes time and may create separate checkpointer connections. Confirm against your checkpointer lifecycle.

### 3.10 Database transactions held across a graph run
- [unverified / general] Do not open a DB transaction and hold it across node execution or `interrupt()`; a pause can hold locks for hours. Open short transactions inside each node that needs them. Checkpointer writes are per-step; keep app transactions inside nodes.
- Postgres: call `checkpointer.setup()` once to create tables. Keep `thread_id` under 255 characters. [official persistence page, summary]

### 3.11 Durability setting
- [unverified] Use the `durability` setting (`"sync"`, `"async"`, `"exit"`) to trade durability for latency. Confirm the exact names in the reference before pinning.

---

## Key question 4: Testing LangGraph graphs

### Takeaway
Official testing guidance is plain pytest with `InMemorySaver`. No dedicated LangGraph testing utilities or fake chat model helpers were found in the official test page.

### Cited Findings
- Build the graph in a factory function and call it before each test to avoid state leakage; compile inside each test with a new checkpointer, then invoke with `thread_id` in config. [official test page, summary](https://docs.langchain.com/oss/python/langgraph/test)
- Unit-test individual nodes via `compiled.nodes["name"].invoke(...)`. This bypasses checkpointers. [official test page, summary]
- Partial execution: compile with a checkpointer, `update_state(..., as_node=...)` to seed input, then invoke with `None`, same `thread_id`, and `interrupt_after=` the last node in scope. [official test page, summary]
- `InMemorySaver` "will suffice for testing." [official test page, summary]
- The test page examples use `MemorySaver` from `langgraph.checkpoint.memory`; the persistence overview names `InMemorySaver`. Both appear in official docs; check which your installed version exports. [official; naming inconsistency noted]
- Fake chat models, tracing, and evals were not covered on the fetched pages. For `create_agent` agents, the page points to a separate LangChain testing guide. [official test page, summary]

### Gaps
- No official listing of fake-model helpers was retrieved. Common choice: `langchain_core` fake chat models (verify class names in your installed `langchain-core`). [unverified]

---

## Key question 5: Version pinning

### Takeaway
LangGraph follows backward-compatible minors within 1.x. Pin a range that excludes 2.0.

### Cited Findings
- LangChain: breaking public API changes only in major releases; minor releases add features without breaking; deprecated features work "throughout the entire 1.x release series." [official release policy](https://docs.langchain.com/oss/python/release-policy)
- LangGraph: "We maintain backward compatibility for stable features within a major version." Breaking changes only in majors, including "Removal of deprecated APIs" and "Changes to required parameters." Deprecated features remain functional "for at least one minor version." [official release policy, summary]

### Suggested pyproject ranges (inference from the policy above; not an official template)
```toml
dependencies = [
  "langgraph>=1.2,<2",
  "langchain-core>=1.4,<2",          # 1.1.0 of langgraph pinned core to 1.4.0 per release page
  "langgraph-checkpoint-postgres>=3.2,<4",
  "langgraph-checkpoint>=4.3,<5",
  "langgraph-prebuilt>=1.1,<2",
]
```
- Verify each floor with `uv pip index versions` / PyPI before committing. The langchain-core floor was derived from a 1.1.0 release-page mention, not a compatibility matrix. [unverified]
- Keep `langgraph-checkpoint-postgres` and `langgraph-checkpoint` in step; the checkpoint package major is the interface boundary. [inference]
- Python >=3.11 is advisable given the LangChain 1.5 / core 1.8 floor. [official migration guide]

---

## Priority checklist for an existing 0.6 codebase

1. Grep imports for `create_react_agent`, `langgraph.prebuilt` agent helpers, `AgentState*`, `HumanInterrupt*`, `MessageGraph`, `ValidationNode`, `set_entry_point`, `checkpoint_during`. Migrate per the table above.
2. Replace `prompt=` with `system_prompt=` where `create_agent` is used.
3. Audit every state key written by parallel nodes; add reducers (`add_messages`, `operator.add`).
4. Move dependencies (clients, settings) out of state into `context_schema` / `Runtime`; confirm `configurable` usage in your version.
5. Add an explicit exit to every cycle; set `recursion_limit` deliberately (top-level key).
6. Audit code before every `interrupt()` for non-idempotent side effects.
7. Make long I/O nodes async; add `retry_policy`; add `TimeoutPolicy` only on async nodes (1.2+).
8. Use `PostgresSaver` / durable checkpointer in production; run `.setup()` once; keep transactions out of graph runs.
9. Test nodes directly and graphs with `InMemorySaver` and a new `thread_id` per test.
10. Pin `langgraph>=1.2,<2` plus matching checkpoint and prebuilt floors; run the test suite after bumping any patch.

---

## Source list (official unless marked)
- LangGraph v1 migration guide: https://docs.langchain.com/oss/python/migrate/langgraph-v1
- LangGraph v1 release docs: https://docs.langchain.com/oss/python/releases/langgraph-v1
- LangGraph Python changelog: https://docs.langchain.com/oss/python/langgraph/changelog-py
- LangGraph releases (GitHub): https://github.com/langchain-ai/langgraph/releases
- Release policy: https://docs.langchain.com/oss/python/release-policy
- Graph API: https://docs.langchain.com/oss/python/langgraph/graph-api
- Interrupts: https://docs.langchain.com/oss/python/langgraph/interrupts
- Testing: https://docs.langchain.com/oss/python/langgraph/test
- INVALID_CONCURRENT_GRAPH_UPDATE: https://docs.langchain.com/oss/python/langgraph/errors/INVALID_CONCURRENT_GRAPH_UPDATE
- LangChain 1.0 announcement: https://blog.langchain.com/langchain-langgraph-1dot0
- Unofficial: byteiota 1.2 write-up https://byteiota.com/langgraph-1-2-per-node-timeouts-deltachannel-and-streaming-v3/ (conflicts on streaming v3 GA status)
