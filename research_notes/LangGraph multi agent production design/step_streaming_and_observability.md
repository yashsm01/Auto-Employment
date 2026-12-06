# LangGraph 1.x step streaming and observability for a FastAPI + React app

Scope: a single-user app on one machine. LangGraph runs are synchronous, started by APScheduler in background threads. Postgres stores step rows. A React "Agents" page polls the API.

Research date: December 2026. Official docs were used wherever they were reachable. Several claims could not be verified against primary sources; they are marked as gaps or inferences. Roughly 17 tool calls were used, over the suggested budget, because the docs pages needed for callbacks and Runtime were missing or thin.

Version note: LangGraph 1.2.0 is listed in the official changelog (May 12, 2026) per a search snippet; the full 1.2 release notes were not fetched. The official v1 release notes say the 1.x line has no breaking changes to the core graph API and that `langgraph.prebuilt` moved to `langchain.agents` ([LangGraph v1 release](https://docs.langchain.com/oss/python/releases/langgraph-v1); [changelog](https://docs.langchain.com/oss/python/releases/changelog/index.html)).

## 1. Streaming in LangGraph 1.x (stream_mode, multiple modes, subgraphs, event shapes)

### Takeaway
Use `stream_mode=["updates", "custom", "tasks"]` with `version="v2"` (LangGraph 1.1+) and `subgraphs=True`. Every v2 chunk is a dict with `type`, `ns`, and `data`, so filtering is simple. The docs do not document node timings in any stream mode. Timings must be derived from the timestamps your own loop records, or from `tasks` events (verify their fields first).

### Cited Findings
- Stream modes, per the official table:
  - `values`: full state snapshot after each step.
  - `updates`: only the state changes each node returned after each step.
  - `messages`: `(message_chunk, metadata)` tuples from LLM calls, including `.invoke` calls.
  - `custom`: arbitrary data passed to the stream writer.
  - `checkpoints`: same format as `get_state()`; requires a checkpointer.
  - `tasks`: task start and finish events, with the node that ran, its results, and any errors; requires a checkpointer.
  - `debug`: combines `checkpoints` and `tasks` with extra metadata.
  — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Multiple modes: pass a list. `stream_mode=["updates", "custom"]`. In v2, each chunk is a dict; filter on `chunk["type"]`. In v1 (still the default), each item is a `(mode, data)` tuple, e.g. `for mode, chunk in graph.stream(inputs, stream_mode=["updates", "custom"]):`. — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Subgraphs: `subgraphs=True` includes subgraph output, and applies to every stream mode including `messages`. In v2, `ns` is `()` for the root graph and a tuple of `"node_name:<task_id>"` strings for subgraphs (nested example: `("parent_node:<task_id>", "child_node:<task_id>")`). In v1 the item is `(namespace, data)`; with multiple modes plus subgraphs it becomes `(namespace, mode, data)`. — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Event shapes (v2): `updates` data is `{"node_name": {<state update>}}`; `values` data is full state; `messages` data is `(message_chunk, metadata)` where metadata includes `langgraph_node` and `tags`; `custom` data is whatever was passed to the writer. — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Timings: the streaming page says nothing about node timing or duration fields in any mode, and points to LangSmith tracing for latency. — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Version: v2 streaming requires LangGraph 1.1 or later. In v2, `invoke()` returns a `GraphOutput` with `.value` and `.interrupts`. v1 remains the default. — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Exact v2 consumer pattern (from the custom-stream section):
  ```python
  for chunk in graph.stream(inputs, stream_mode="custom", version="v2"):
      if chunk["type"] == "custom":
          ...
  ```
  — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)

### Inferences
- A sync APScheduler thread can call `graph.stream(..., stream_mode=[...], subgraphs=True, version="v2")` and iterate directly. The async-only caveat below does not apply.
- Use `tasks` events (or the `checkpoints` stream) as the source of node start and finish events, and record `time.monotonic()` or wall-clock timestamps in your own loop when each chunk arrives. Arrival timestamps are approximate, but they are good enough for a human-readable timeline.

### Gaps
- The exact field schema of `tasks`, `checkpoints`, and `debug` event payloads is not on the streaming page. Fetch the Python reference or print a sample before writing the step-row parser.
- Whether `messages` chunks carry token usage (`usage_metadata`) is not stated on the page. Verify before relying on it for token cost.

## 2. Custom events: get_stream_writer() and runtime.stream_writer

### Takeaway
`get_stream_writer()` is the documented way to emit custom progress from inside nodes and tools. A `Runtime` object also exposes a `stream_writer` attribute, but its only official reference is a bare signature with no example. Use `get_stream_writer()` in the sync code path.

### Cited Findings
- Emit inside a node:
  ```python
  writer = get_stream_writer()
  writer({"status": "thinking of a joke..."})
  ```
  Consume with `stream_mode="custom"` (see section 1). — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Tools use the same pattern: a tool calls `get_stream_writer()` and emits progress dicts that the caller reads from the custom stream. — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Python below 3.11, async only: `get_stream_writer` does not work in async code, and `asyncio` tasks do not accept the `context` parameter. Workaround: add a `writer: StreamWriter` parameter to the node and pass it in. This does not apply to the sync code path. — [LangGraph streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- Runtime: `Runtime.stream_writer` is a dataclass field documented as "Function that writes to the custom stream," with default `_no_op_stream_writer`. The reference page gives no example and no version. — [Runtime.stream_writer reference](https://reference.langchain.com/python/langgraph/runtime/Runtime/stream_writer)
- A search snippet says recent versions use `get_runtime()` to access the runtime, and that `context_schema` must be passed to `compile` for runtime context. This is from secondary search results, not the official docs. — [get_stream_writer reference](https://reference.langchain.com/python/langgraph/config/get_stream_writer)

### Inferences
- Subgraph nodes: writers emitted inside a subgraph node reach the parent's `stream(..., subgraphs=True, stream_mode="custom")` loop with a non-root `ns`. This is consistent with "subgraphs=True applies to every stream_mode", but the docs have no custom-mode subgraph example, so test it.
- For human-readable step summaries, emit one custom event per meaningful step (e.g. `{"step": "match_jobs", "status": "running", "summary": "Scoring 42 listings"}`), and let the stream loop persist it.

### Gaps
- No official example of `runtime.stream_writer` in a 1.x node. Confirm with a 1.2 install (`runtime = get_runtime()` or the `Runtime` injected parameter) before writing code against it.

## 3. Callbacks and tracing

### Takeaway
LangChain callback handlers passed via `config={"callbacks": [...]}` are inherited by the graph's child runs, so a `BaseCallbackHandler` subclass should receive `on_chain_start` and `on_chain_end` for node executions (node name in `metadata["langgraph_node"]`). This is inferred, not confirmed by an official LangGraph page. Raw `anthropic` SDK calls are not LangChain runnables, so LangChain callbacks should not see them unless you wrap the call.

### Cited Findings
- Handlers passed through config are inherited by all children of the object they are attached to. A compiled LangGraph graph is a Runnable. — [LangChain callbacks concepts](https://python.langchain.com/docs/concepts/callbacks) (secondary search summary; the official docs page was not fetched successfully)
- `on_chain_start` signature (current reference): takes `serialized` and `inputs` dicts, keyword-only `run_id`, plus optional `parent_run_id`, `tags`, `metadata`, and `**kwargs`. — [CallbackManagerMixin.on_chain_start](https://reference.langchain.com/python/langchain-core/callbacks/base/CallbackManagerMixin/on_chain_start)
- Older (v0.1-era) signature takes `serialized`, `inputs`, and `**kwargs` with no `run_id`. — [python.langchain.com callbacks](https://python.langchain.com/v0.1/docs/modules/callbacks)
- An Azure AI tracer's `on_chain_start` docs describe LangGraph node runs as chain runs with a `langgraph_node` metadata key. — [AzureAIOpenTelemetryTracer.on_chain_start](https://reference.langchain.com/python/langchain-azure-ai/callbacks/tracers/inference_tracing/AzureAIOpenTelemetryTracer/on_chain_start)
- LangGraph's own `langgraph.callbacks` lifecycle hooks (`GraphCallbackHandler`) cover interrupt and resume transitions, not per-node start events. — [langgraph.callbacks reference](https://reference.langchain.com/python/langgraph/callbacks)
- LangSmith tracing: set `LANGSMITH_TRACING=true` and `LANGSMITH_API_KEY`. The observability page covers tags and metadata via `config`, and `ls.tracing_context(enabled=True)` for selective tracing. It does not cover custom handlers. — [LangSmith observability](https://docs.langchain.com/oss/python/langchain/observability)

### Inferences
- Pattern for a DB-writing handler: subclass `BaseCallbackHandler`, record `run_id`, `parent_run_id`, `metadata["langgraph_node"]`, and `time.monotonic()` in `on_chain_start`, and write the finish row in `on_chain_end` (or `on_chain_error`). This gives per-node durations without touching node code.
- The handler runs in the thread that calls the graph. Keep the DB write fast or queue it, since it blocks the node.
- Callbacks do not capture the anthropic SDK's token usage automatically. For token cost, read `response.usage` (`input_tokens`, `output_tokens`) in the node and attach it to the step via a custom event or state update.

### Gaps
- The `on_chain_start` firing for LangGraph nodes is inferred from the Azure tracer docs and the config-inheritance rule. No official LangGraph page confirms it. Verify with a 5-line handler that prints `metadata.get("langgraph_node")`.
- The LangChain callbacks how-to page at `docs.langchain.com/oss/python/langchain/callbacks/overview` returned 404. The handler subclassing example could not be verified from an official source.
- Whether raw `anthropic` calls are traced is not verified by any fetched source. The expected answer is no, which means you need an explicit wrapper or an instrumentor (section 6).

## 4. Recording steps to Postgres

### Takeaway
Write step rows from the stream loop (or from one callback handler), not from inside nodes. One writer per run keeps ordering simple and makes node code unaware of the database. Link each row to `run_id` and `thread_id`. Use `get_state_history` only as a replay or debug source, not as the primary step log.

### Cited Findings
- `get_state_history(config)` returns a list of `StateSnapshot` objects for the thread ID in config, most recent first. Each `StateSnapshot` has `values`, `next`, `config` (contains `thread_id`, `checkpoint_ns`, `checkpoint_id`), `metadata` (contains `source`, `writes`, `step`), `created_at` (ISO 8601 string), `parent_config`, and `tasks` (with `id`, `name`, `error`, `interrupts`, optional `state`). — [LangGraph checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers)
- `metadata.source` is one of `"input"`, `"loop"`, or `"update"`. — [LangGraph checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers)
- A checkpointer requires `thread_id` in `configurable`. `checkpoint_ns` is `""` for the root graph and `"node_name:uuid"` for subgraphs, joined with `|` when nested. — [LangGraph checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers)
- Postgres checkpointer: `pip install langgraph-checkpoint-postgres`, then `PostgresSaver.from_conn_string(...)` and `checkpointer.setup()`. Async variant: `AsyncPostgresSaver`. — [LangGraph checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers)
- Exact snippet from the page's encryption section:
  ```python
  from langgraph.checkpoint.postgres import PostgresSaver
  checkpointer = PostgresSaver.from_conn_string("postgresql://...", serde=serde)
  checkpointer.setup()
  ```
  — [LangGraph checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers)

### Inferences
- Recommended schema, one row per node execution, in the app's own Postgres:
  `agent_run(run_id pk, thread_id, agent_name, status, started_at, finished_at, total_tokens_in, total_tokens_out, cost_usd)` and `agent_step(id pk, run_id fk, ns, node_name, step_index, status, started_at, finished_at, duration_ms, summary, decision jsonb, tokens_in, tokens_out, model, error)`.
- Index `agent_step(run_id, step_index)` for the timeline query. Keep `summary` short (under ~200 chars) and store full model output elsewhere if needed.
- Use `thread_id = run_id` so checkpoints and step rows join cleanly.
- `get_state_history` drawbacks, inferred from the fields: each snapshot carries the full `values` dict, so storage and load cost grow with state size and step count. It has no durations, no token counts, and no LLM-level metadata. It also requires a checkpointer for every run, and it cannot reconstruct steps that were not checkpointed. Use it to replay or inspect a failed run, not to drive the live UI.

### Gaps
- Whether `started_at` and `finished_at` can be read from checkpoint `created_at` alone: the docs give only one timestamp per snapshot, so duration from consecutive snapshots is approximate.
- No official guidance on a DB-backed step-log pattern. This section is a design inference.

## 5. Live UI delivery: polling vs SSE vs WebSockets

### Takeaway
For one user on one machine, poll a REST endpoint (e.g. every 1–2 s while a run is active) that returns steps with `id > last_seen`. SSE is a good upgrade and is now built into FastAPI, but it adds connection handling for little gain. WebSockets are not needed for one-way server-to-client updates.

### Cited Findings
- FastAPI SSE is documented as added in FastAPI 0.135.0. Imports: `from fastapi.sse import EventSourceResponse, ServerSentEvent`. Use `@app.get(..., response_class=EventSourceResponse)` and `yield` items. — [FastAPI SSE tutorial](https://fastapi.tiangolo.com/tutorial/server-sent-events/)
- Built-in SSE behavior: a `ping` comment every 15 s when idle, `Cache-Control: no-cache`, and `X-Accel-Buffering: no`. — [FastAPI SSE tutorial](https://fastapi.tiangolo.com/tutorial/server-sent-events/)
- `ServerSentEvent(data=..., event="item_update", id=..., retry=5000)`. `data` is JSON-encoded; `raw_data` sends text unencoded. — [FastAPI SSE tutorial](https://fastapi.tiangolo.com/tutorial/server-sent-events/)
- The FastAPI page does not cover `StreamingResponse` with `media_type="text/event-stream"`. That alternative would require manual `data:` line formatting and manual keep-alives.

### Inferences
- Polling is the simplest reliable option here: no connection state, survives reloads, works behind any proxy, and the Postgres table is the single source of truth. A 1–2 s poll on a single user is negligible load.
- If SSE is wanted later, drive it from the same table (poll inside the generator, or use Postgres LISTEN/NOTIFY). It can use `EventSourceResponse` once the installed FastAPI is at least 0.135.0.
- Keep APScheduler threads out of the event loop. Only the HTTP handlers and SSE generators touch the async side.

### Gaps
- No benchmark or official guidance on polling vs SSE in this setup. The choice is a design judgement.

## 6. LangSmith and self-hosted alternatives

### Takeaway
LangSmith and Langfuse Cloud send prompts, CVs, and contact data to a third party. Langfuse self-hosting keeps the data local but requires four services (Postgres, ClickHouse, Redis, blob storage), which is heavy for a single-user app. OpenLLMetry's Anthropic instrumentor is a lighter self-hosted option that can be pointed at your own collector. For this app, a custom step table (sections 2–4) gives the Agents page what it needs without a second platform. Revisit an observability platform only if you want cross-run analytics or LLM-level traces.

### Cited Findings
- LangSmith: tracing is enabled by environment variables, `LANGSMITH_TRACING=true` and `LANGSMITH_API_KEY`, and all LangChain agents support it automatically. — [LangSmith observability](https://docs.langchain.com/oss/python/langchain/observability)
- LangGraph Studio (`langgraph dev`) requires a LangSmith account and API key to connect, even though tracing can be turned off with `LANGSMITH_TRACING=false`. Setup: `pip install --upgrade "langgraph-cli[inmem]"` (Python 3.11+), then `langgraph dev`. Local agent at `http://127.0.0.1:2024`. Studio shows each step, prompts, tool calls, and exceptions, and allows re-running from any step. — [LangGraph Studio](https://docs.langchain.com/oss/python/langgraph/studio)
- Langfuse LangGraph integration (Python): `from langfuse.langchain import CallbackHandler`; `config={"callbacks": [langfuse_handler]}`. Credentials from `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`. Requires Python 3.11+. — [Langfuse LangGraph integration](https://langfuse.com/integrations/frameworks/langgraph)
- Langfuse cloud regions include EU, US, Japan, and HIPAA endpoints. — [Langfuse LangGraph integration](https://langfuse.com/integrations/frameworks/langgraph)
- Langfuse self-hosting: Docker Compose is for "Local use and testing" on a "Single VM without high availability, scaling, or backups." Production options are Kubernetes (Helm), AWS, Azure, GCP. Required components: PostgreSQL, Redis/Valkey, ClickHouse, and S3/Blob storage. Langfuse "can be deployed within a VPC or on-premises" and "Internet access is optional." — [Langfuse self-hosting](https://langfuse.com/self-hosting)
- Langfuse docs say some add-on features require a license key and some are marked "(EE)". — [Langfuse self-hosting](https://langfuse.com/self-hosting)
- OpenLLMetry (Traceloop): PyPI package `opentelemetry-instrumentation-anthropic` (latest seen: 0.62.1). Usage: `AnthropicInstrumentor().instrument()` from `opentelemetry.instrumentation.anthropic`. Set `TRACELOOP_TRACE_CONTENT=false` to stop prompt and completion capture. — [PyPI: opentelemetry-instrumentation-anthropic](https://pypi.org/project/opentelemetry-instrumentation-anthropic/); [OpenLLMetry README](https://raw.githubusercontent.com/traceloop/openllmetry/main/README.md) (search summaries; not fetched directly)
- A Coralogix guide notes the Anthropic instrumentation package comes from OpenLLMetry (Traceloop), not official OTel contrib. — [Coralogix Anthropic guide](https://coralogix.com/docs/user-guides/ai/otel-integration/code-examples/anthropic-claude/index.md) (secondary, unofficial)
- OTel GenAI semantic conventions have moved to a separate repository. The old spec page no longer carries the attribute list. — [OTel GenAI spans spec (moved)](https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-spans/); new home: https://github.com/open-telemetry/semantic-conventions-genai

### Inferences
- Privacy: this app processes CV and contact data. Any hosted service (LangSmith, Langfuse Cloud) would send that data off-machine. Self-hosting Langfuse keeps it local but adds Postgres, ClickHouse, Redis, and blob storage to a one-machine setup. OpenLLMetry with `TRACELOOP_TRACE_CONTENT=false` and an OTel exporter to a local collector is the lightest self-hosted option, but it only traces LLM calls, not graph steps.
- Cost: LangSmith and Langfuse Cloud are paid above free tiers; self-hosted Langfuse is free to run but costs local resources and maintenance. The free-tier limits were not checked.
- Worth it for a single-user app: probably not. The custom step table gives the Agents page everything it needs. A platform is worth adding if you later want cross-run dashboards or per-prompt evaluation.

### Gaps
- Langfuse OSS license (MIT or other) was not stated on the self-hosting page. Check the repository LICENSE before relying on it.
- Langfuse's Anthropic-SDK support was not verified; its LangGraph page only shows `ChatOpenAI` examples.
- Current LangSmith and Langfuse Cloud pricing and free-tier limits were not verified.
- The OpenLLMetry details come from search snippets and a PyPI listing, not a fetched primary page.

## 7. LangGraph Studio and visualising graphs

### Takeaway
`langgraph dev` with Studio is the easiest way to inspect step-by-step runs during development, but it requires a LangSmith API key. For in-app visualisation, export the graph topology with `draw_mermaid()` and render it in the React page.

### Cited Findings
- Visualising: `print(graph.get_graph().draw_mermaid())`. The docs describe this as a way to "review topology and debug routing." — [LangGraph use-graph-api](https://docs.langchain.com/oss/python/langgraph/use-graph-api)
- Studio: see section 6. Studio needs `langgraph.json` with `dependencies`, `graphs` (e.g. `"agent": "./src/agent.py:agent"`), and `env` keys. — [LangGraph Studio](https://docs.langchain.com/oss/python/langgraph/studio)

### Inferences
- The Agents page can call a small endpoint that returns `graph.get_graph().draw_mermaid()` (or the node and edge list from `get_graph()`), so the UI can show the pipeline with live node status overlaid from the step table. This needs no extra service.

### Gaps
- The Studio page did not confirm graph visualisation or streaming features. Those claims are not verified here.

## Recommended design (summary of inferences above)

1. In the APScheduler thread, run `graph.stream(input, stream_mode=["updates", "custom", "tasks"], subgraphs=True, version="v2", config={"configurable": {"thread_id": run_id}, "callbacks": [StepRecorder(run_id)]})`.
2. Nodes emit `get_stream_writer()` progress events with a short `summary` and, for LLM steps, `usage` tokens from the SDK response.
3. The loop (or the callback handler) writes `agent_step` rows to Postgres, linked by `run_id` = `thread_id`.
4. The React page polls `GET /agents/runs/{id}/steps?after=<last_id>` every 1–2 s while status is `running`.
5. Use the Postgres checkpointer for resume and replay. Use `get_state_history` for debugging only.
6. Skip LangSmith, Langfuse, and OpenLLMetry for now. Add OpenLLMetry only if you need LLM-call-level traces.

## Open items to verify before coding
- Print a sample of each v2 chunk type (`updates`, `custom`, `tasks`) to confirm field names.
- Confirm `on_chain_start` fires for graph nodes with a 5-line handler, and that `metadata["langgraph_node"]` is set.
- Confirm `runtime.stream_writer` or `get_stream_writer()` works inside a subgraph node under `subgraphs=True`.
- Confirm the installed FastAPI version is at least 0.135.0 if SSE is used.
- Check the `langgraph` version pinned in the project (target 1.2.x) against these notes.
