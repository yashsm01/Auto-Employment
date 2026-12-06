# Route five agents by database status, checkpoint everything else

Build the manager as a deterministic `StateGraph` that routes on each job's **database status**, and run each agent as a short, resumable invocation keyed to that job. The database owns workflow state across days; the LangGraph Postgres checkpointer owns progress inside one invocation, so a crashed run resumes from its last saved super-step. Keep the stack **synchronous** (psycopg3, `PostgresSaver`, `graph.stream` in scheduler worker threads), because the brief specifies sync psycopg3; the async variant needs `AsyncPostgresSaver` and async nodes. Pass the connection pool and API clients through `context_schema` and `Runtime`, keep state to ids and short fields, and bound every Claude tool loop with an in-state step counter and a cost ledger, using `recursion_limit` only as a backstop. The biggest risk is replay: a node that crashes after its external side effect runs again on resume, so every send must go through an idempotent outbox. The notes are strongest on the LangGraph API surface and weakest on the Postgres pool, the durability parameter's placement, and whether runtime context is checkpointed, so those need checking against the installed packages before building.

## Verification scheme used in this report

Each claim carries one tag. **Official** means read from an official LangChain, LangGraph, Anthropic, FastAPI or APScheduler page or repository. **Official (summary-level)** means the research read it through a summarising fetch, so the wording is close but the exact snippet needs a check. **Unofficial** means a community post, forum thread or third-party skill. **Inferred** means a design conclusion drawn from the sources above it. **Unverified** means recalled from training or not confirmed in the research.

## Multi-agent structure: a deterministic manager with narrow agents

The docs give three ways to nest work, and the choice should follow how much state each agent needs. A compiled subgraph added directly as a node shares state keys with its parent, while a wrapper node that calls `subgraph.invoke` maps state explicitly across a schema boundary ([Use subgraphs](https://docs.langchain.com/oss/python/langgraph/use-subgraphs), official (summary-level)). The subgraph page also documents the `checkpointer` option on `compile()`: `None` (default) starts fresh per call and inherits the parent's checkpointer, `True` accumulates state per thread, and `False` is stateless with no interrupts or durable execution (same page, official (summary-level)). For five agents with different, narrow state, **inferred**: use a wrapper node per agent, so the manager's state is the only shared contract and each agent's working fields stay private. Reserve direct subgraph-as-node for an agent that truly needs the manager's full state.

The manager itself should be code-routed. `add_conditional_edges` takes a routing function that returns a node name, `END`, a list, or `Send` objects, and `Command(goto=...)` lets a node write state and route in one return value, though a node should use one style, not both ([Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api), official (summary-level)). The multi-agent overview describes a router pattern that uses an LLM for every routing call, and a "custom workflow" option that mixes deterministic logic with agents ([Multi-agent](https://docs.langchain.com/oss/python/langchain/multi-agent), official (summary-level)). The prebuilt `langgraph-supervisor` is LLM-routed, and its README recommends writing the supervisor pattern directly with tools; the repository is reported archived, which should be checked on the repository page ([langgraph-supervisor-py](https://github.com/langchain-ai/langgraph-supervisor-py), official (summary-level)). **Inferred:** do not adopt it for a pipeline whose stages are status-driven.

Handoff should go through the database. A job's status column is the source of truth, and each scheduler tick selects candidate jobs and starts one short graph invocation per job, keyed to the job's thread. Nothing waits in memory for days. The docs support the building blocks, since `interrupt()` pauses until resumed with `Command(resume=...)` on the same `thread_id` ([Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts), official (summary-level)), but they give no guidance on multi-day, poll-driven pipelines, so this split is **inferred**. Use `interrupt()` only for short approval gates inside a stage. `Send` is for fan-out across independent items inside one stage (for example, contacts for Outreach), not for moving a job through the five stages.

The scheduler choice needs one decision. The structure notes sketch an `AsyncIOScheduler` calling `ainvoke`, while the streaming notes assume synchronous runs in background threads. With sync psycopg3 and `PostgresSaver`, the coherent choice is a `BackgroundScheduler` (or an `AsyncIOScheduler` whose jobs hand off with `asyncio.to_thread`) calling the synchronous graph. APScheduler's defaults of one running instance per job and misfire handling apply, so set `max_instances=1` and `coalesce=True` on each stage job ([APScheduler user guide](https://apscheduler.readthedocs.io/en/3.x/userguide.html), official). Add an application-level claim as well, an `UPDATE ... WHERE status = ... RETURNING` on the job row, so a restart or a second process cannot run the same stage twice (**inferred**).

Dependencies belong in runtime context, not state. The Graph API documents `context_schema=` at graph construction, a `Runtime[Ctx]` parameter in nodes, and `graph.invoke(..., context={...})` at call time ([Graph API, runtime context](https://docs.langchain.com/oss/python/langgraph/graph-api), official (summary-level)). The docs describe this as passing "dependencies into nodes without putting them in graph state," with a database handle as the example. For this app, **inferred**, use a frozen dataclass holding the psycopg sync `ConnectionPool`, an `httpx.Client`, and an `anthropic.Anthropic` client:

```python
@dataclass(frozen=True)
class Deps:
    pool: ConnectionPool
    http: httpx.Client
    anthropic: anthropic.Anthropic

def find_jobs(state: FinderState, runtime: Runtime[Deps]) -> dict:
    with runtime.context.pool.connection() as conn:
        ...
```

Two consequences follow from the sync choice. The per-node `timeout=` (`TimeoutPolicy`) added in 1.2 applies only to async nodes ([LangGraph changelog](https://docs.langchain.com/oss/python/langgraph/changelog-py), official), so **inferred**: put timeouts on the Anthropic and httpx clients themselves. Second, the docs do not confirm whether runtime context is saved into checkpoints, or whether `context=` works on `stream()`, so **unverified**; the runtime-configuration page returned 404 during research. Keep secrets out of both state and `configurable`. The Anthropic key should come from the project environment only and be passed explicitly, never picked up from the shell, which matters here because the shell holds an unrelated key.

State stays small by design. The docs describe reducers via `Annotated[..., reducer]`, where keys without a reducer are overwritten on each write, and input and output schemas that narrow what callers see ([Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api), official (summary-level)). **Inferred:** the manager state should hold `job_id`, `status`, and a dict of artifact ids, with an `errors` list using `operator.add`. Full page text, scraped job lists and generated documents belong in Postgres rows or files, referenced by id. Every super-step writes the full state into the checkpoint, so a large state costs a write on every step.

## Durable execution: thread per job, sync durability, replay-safe nodes

The checkpointer package is `langgraph-checkpoint-postgres`, currently 3.2.1 on PyPI, which depends on `langgraph-checkpoint` 4.x, `psycopg` and `psycopg-pool` ([PyPI](https://pypi.org/project/langgraph-checkpoint-postgres/), official). The package's README shows the sync setup: `PostgresSaver.from_conn_string(DB_URI)` followed by `checkpointer.setup()`, which creates tables through versioned migrations ([README](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres), official). A manually built connection must use `autocommit=True` and `row_factory=dict_row`, or setup and reads fail ([README](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres), official). Call `setup()` once at startup or as a deploy step, not on every run (**inferred**). The tables are `checkpoints`, `checkpoint_blobs`, `checkpoint_writes` and `checkpoint_migrations`, with the schema set by a constructor argument that defaults to `public` ([base.py](https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/langgraph/checkpoint/postgres/base.py), official (summary-level)). Packaging has one conflict: the PyPI page says Python 3.10 and up, while the main-branch `pyproject.toml` says 3.11 and up, so check the wheel metadata.

The pool is the riskiest unverified piece. The README gives no pool example. One unofficial forum report describes a `ConnectionPool` with `autocommit`, `dict_row` and `prepare_threshold: 0` failing with "server closed the connection unexpectedly" after fewer than ten runs, with no accepted fix ([LangChain forum, unofficial and unresolved](https://forum.langchain.com/t/postgres-checkpointer-error-with-the-pool/1195)). **Inferred:** for the first build, use one `PostgresSaver` on a dedicated connection per process, and confirm thread-safety before sharing it across scheduler threads (**unverified**). Keep app writes on their own connections, since no source documents a shared transaction with the checkpointer.

The thread key determines what resume means. The checkpoint docs state that a `thread_id` is required whenever a checkpointer is used, and that `checkpoint_ns` is empty for the root graph and `"node:uuid"` for subgraphs ([Checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers.md), official (summary-level)). The thread-length limit is 255 characters ([Persistence](https://docs.langchain.com/oss/python/langgraph/persistence), official (summary-level)). **Inferred:** key the thread on the business entity, `job-application:{id}`, so each job has one resumable history, and store a separate `run_id` column in the step log for each stage invocation. The structure notes and step-log notes disagree on this (one said per job, one said per run), and the design above reconciles them. Open question: what a new tick does when it sends fresh input to a thread whose last run crashed with a non-empty `next`. Test that before building.

Resume is simple to state. `graph.invoke(None, config)` with the same `thread_id` loads the latest checkpoint and retries unfinished work, and successful sibling nodes in a failed super-step are not re-run because their writes were saved per task ([Checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers.md), official (summary-level)). A node that was mid-run restarts from its first line ([Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts), official). The `durability` parameter, which the checkpoint page places on execution calls, sets when writes are persisted:

| Mode | When state is persisted | Fit for this app |
|---|---|---|
| `"exit"` | Only when execution exits, including error or interrupt | Loses all progress on a crash mid-run |
| `"async"` | While the next step runs | Can lose the latest checkpoint on a crash |
| `"sync"` | Before the next step starts | Recommended for external calls (inferred) |

Source for the table: [Checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers.md), official (summary-level). The checkpoint page places `durability=` on execution calls, for example `graph.stream(..., durability="sync")`. Whether the older `checkpoint_during` name was superseded is **unverified**; the durable-execution page returned no durability text.

Serialization defaults to `JsonPlusSerializer`, which handles LangChain and LangGraph primitives, datetimes and enums, and pickle is an opt-in fallback. Encryption is available through `EncryptedSerializer` and the `LANGGRAPH_AES_KEY` variable, and `LANGGRAPH_STRICT_MSGPACK` restricts deserialization ([Checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers.md) and [README](https://github.com/langchain-ai/langgraph/tree/main/libs/checkpoint-postgres), official (summary-level)). Whether Pydantic models, UUIDs and Decimals round-trip cleanly is **unverified**, so test each type before use. Storage grows without a built-in TTL. The checkpoint docs advise pruning old checkpoints, and a proposed safe `prune` for Postgres savers was closed in October 2026 via PR 9290, but whether the installed 3.2.1 includes it is **unverified** ([issue 8531](https://github.com/langchain-ai/langgraph/issues/8531), official). Until that is confirmed, run a daily job that calls `delete_thread` on finished threads older than N days, after confirming the method exists. Unofficial forum reports describe `checkpoint_blobs` growing faster than `checkpoints` ([forum, unofficial](https://forum.langchain.com/t/how-to-handle-growing-checkpoint-blob/4448)), so monitor all three tables.

Idempotency is the real safety property. The Functional API docs say to put side effects such as emails and writes in tasks, and to use idempotency keys or check existing results, because a task that started but did not finish runs again on resume ([Functional API](https://docs.langchain.com/oss/python/langgraph/functional-api.md), official). For graph nodes, the Interrupts page confirms that a node restarts from its first line on resume ([Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts), official). The recommendation to use upserts or read-before-write for graph nodes comes only from search excerpts of the durable-execution page, which returned 404 on direct fetch, so it is **unverified** against that page. Completed tasks' writes are saved as each task finishes, and the full checkpoint commits at the end of the super-step ([Checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers.md), official (summary-level)). **Inferred:** if the process dies after a node commits its own database rows but before that node's writes are saved, the node runs again on resume. The Postgres saver's source comment says a superstep's writes can commit before its checkpoint does ([base.py](https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/langgraph/checkpoint/postgres/base.py), official (summary-level)). **Inferred** design: a node inserts an outbox row with a unique key such as `sha256(application_id + template + recipient)` using `INSERT ... ON CONFLICT DO NOTHING`, and a separate sender claims rows with `FOR UPDATE SKIP LOCKED`, sends with the key where the provider supports one, and marks them sent. The graph never calls an email or WhatsApp API directly. Check each provider's idempotency documentation, since none was found.

## Bounded Claude tool loops: step counters, cost ledgers, and a hand-written tool node

For the loop, the notes recommend a hand-written tool node over `ToolNode`. `ToolNode` expects LangChain `AIMessage` and `ToolMessage` objects, so Anthropic `tool_use` blocks would need converting both ways, and it re-raises any non-validation exception by default unless `handle_tool_errors` is set ([ToolNode source](https://raw.githubusercontent.com/langchain-ai/langgraph/main/libs/prebuilt/langgraph/prebuilt/tool_node.py), official). Thinking blocks may not survive that conversion, which is **unverified**. A hand-written node keeps messages in Anthropic format in state, has no `langchain_core` dependency, and reads `tool_use` blocks from the last assistant turn. The Anthropic rules that matter here come from the official docs. All `tool_result` blocks for one assistant turn go in a single user message and must come first in its content; `is_error: true` marks failed calls; and Claude may retry a failing tool, so retries need a cap ([Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls), official). Tool results are untrusted text, which matters for pages read from employer websites ([Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls), official).

Step limits should be explicit, not left to `recursion_limit`. The default recursion limit is reported as 10,007 super-steps from 1.1.4, and it is overridden by a top-level `recursion_limit` config key or the `LANGGRAPH_DEFAULT_RECURSION_LIMIT` environment variable, with `GraphRecursionError` on exceeding it ([Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api), official (summary-level)). The exact default is **unverified**, since a single summarised fetch gave it. **Inferred:** one agent-to-tool cycle is about two super-steps, so set the backstop to roughly twice the maximum agent turns plus slack. The graceful stop belongs in state: the agent node increments `steps` and adds the call's cost to `cost_usd`, and the conditional edge routes to a `finish` node that records `stop_reason="step_limit"` when either cap is reached. That keeps user-facing behaviour out of exceptions. The step and budget caps are the design's own; the notes recommend against relying on `GraphRecursionError`.

Tool-choice rules constrain the loop. The implement-tool-use page lists `tool_choice` values `auto`, `any`, `tool` and `none` ([Implement tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use), official). Per that page, forced tool use returns a 400 on several current models, including Opus 5.5 and Sonnet 5.5, and forced calls skip thinking. **Inferred:** use `tool_choice: auto` in the loop and enforce "must call a tool" in code. The page's model list must be checked against the model the app uses. Stop reasons also need handling: `tool_use` continues the loop, `end_turn` finishes it, `max_tokens` with an incomplete `tool_use` block should retry with a larger limit, and `refusal` arrives as HTTP 200 ([Handling stop reasons](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons), official). The loop below routes `max_tokens` to `finish`, the safe choice, and `RemainingSteps` (a managed state value counting remaining super-steps) can serve as a secondary guard; its exact declaration is **unverified**, and it counts super-steps rather than agent turns, so the explicit counter stays primary.

```python
MAX_STEPS = 8        # agent turns
BUDGET_USD = 0.50    # per run; prices from settings (unverified values)

class LoopState(TypedDict):
    messages: list[dict]          # Anthropic-format message dicts
    steps: int
    cost_usd: float
    stop_reason: str | None

def agent(state: LoopState, runtime: Runtime[Deps]) -> dict:
    resp = runtime.context.anthropic.messages.create(
        model=settings.model, max_tokens=2048,
        system=SYSTEM_BLOCKS,     # byte-identical each turn
        tools=TOOLS,              # byte-identical each turn; strict: true where supported
        tool_choice={"type": "auto"},
        messages=state["messages"],
    )
    return {
        "messages": state["messages"] + [{"role": "assistant",
                    "content": [b.model_dump(exclude_none=True) for b in resp.content]}],
        "steps": state["steps"] + 1,
        "cost_usd": state["cost_usd"] + price_usd(settings.model, resp.usage),
        "stop_reason": resp.stop_reason,
    }

def tools(state: LoopState, runtime: Runtime[Deps]) -> dict:
    results = []
    for block in state["messages"][-1]["content"]:
        if block["type"] != "tool_use":
            continue
        try:
            results.append({"type": "tool_result", "tool_use_id": block["id"],
                            "content": dispatch(runtime, block["name"], block["input"])})
        except Exception as exc:  # a failing tool must not crash the graph
            results.append({"type": "tool_result", "tool_use_id": block["id"],
                            "content": f"Error: {exc}", "is_error": True})
    # tool_result blocks first, one user message for all tool_use blocks
    return {"messages": state["messages"] + [{"role": "user", "content": results}]}

def route_after_agent(state: LoopState) -> str:
    if state["stop_reason"] != "tool_use":
        return "finish"
    if state["steps"] >= MAX_STEPS or state["cost_usd"] >= BUDGET_USD:
        return "finish"
    return "tools"

g = StateGraph(LoopState, context_schema=Deps)
g.add_node("agent", agent)
g.add_node("tools", tools)
g.add_node("finish", finish)      # records stop_reason = "step_or_budget_limit"
g.add_edge(START, "agent")
g.add_conditional_edges("agent", route_after_agent, ["tools", "finish"])
g.add_edge("tools", "agent")
g.add_edge("finish", END)
graph = g.compile(checkpointer=saver)
graph.invoke(init, config={"configurable": {"thread_id": thread_id}, "recursion_limit": 2 * MAX_STEPS + 4}, context=deps)
```

The sketch is **inferred** from the bounded-loops design: the Anthropic rules it follows are official, but the names (`dispatch`, `price_usd`, `SYSTEM_BLOCKS`) are app code, and the `state["messages"]` list has no reducer, so each node returns the full list.

Cost control has three levers, all official (summary-level) unless marked. Prompt caching covers the prefix in order (tools, then system, then messages), so changing tool definitions invalidates everything after them ([Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)). The minimum cacheable prompt is 512 tokens for Haiku 5.5 and Opus or Sonnet 5.5, and cache reads cost 0.1x base input, or 0.05x on Opus and Sonnet 5.5 per the table. Changing `output_config.effort` or the thinking configuration between requests caused a cache miss in the docs' own example ([Steering thinking](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost)). **Inferred:** hold system prompt, tools and effort constant per run, and append the transcript after the last breakpoint. The cost ledger should be built from each response's `usage` fields, using a price table kept in settings, because per-model prices were **unverified** in this research. Tool-use `strict: true` gives schema-valid inputs while keeping parallel calls ([Strict tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use), official), which is preferable to a single pydantic "next action" union.

The SDK's tool runner (`client.beta.messages.tool_runner`) owns the whole loop and is a poor fit inside a graph node, because it hides the per-step state that checkpointing and routing depend on ([Tool runner](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-runner), official (summary-level); the fit judgement is **inferred**). Use it only for a single bounded research subtask inside one node.

## Live step visibility: stream into your own table and poll

The streaming API has what the UI needs. In v2 (available from LangGraph 1.1), `stream()` yields `StreamPart` chunks with `type`, `ns` and `data`; `subgraphs=True` adds the namespace path, so the UI can tell which agent emitted an event ([Streaming](https://docs.langchain.com/oss/python/langgraph/streaming), official (summary-level); [changelog](https://docs.langchain.com/oss/python/langgraph/changelog-py), official). The modes are `updates`, `custom`, `tasks`, `checkpoints`, `debug` and `messages` ([Streaming](https://docs.langchain.com/oss/python/langgraph/streaming), official (summary-level)). The recommended call is `graph.stream(..., stream_mode=["updates", "custom", "tasks"], subgraphs=True, version="v2", config=...)` in the scheduler thread. Node progress comes from `get_stream_writer()`, which the docs show emitting dicts inside nodes and tools, and `runtime.stream_writer` appears in the reference only as a bare field, so it is **unverified** ([Streaming](https://docs.langchain.com/oss/python/langgraph/streaming), official; [Runtime reference](https://reference.langchain.com/python/langgraph/runtime/Runtime/stream_writer)). Whether custom events from subgraph nodes reach the parent loop with a non-root namespace is **inferred** and needs a test. The exact field schemas of `tasks` and `checkpoints` payloads were not on the page, so print a sample before writing the parser.

Write step rows from the stream loop, not from inside nodes, so node code stays unaware of the database. **Inferred** schema: an `agent_run` table (run id, thread id, agent, status, timestamps, token totals, cost) and an `agent_step` table (run id, namespace, node, step index, status, timings, short summary, a decision JSON column, token counts, error), indexed on `(run_id, step_index)`. Durations need a timestamp taken as each chunk arrives, because the docs give no timing fields. `get_state_history` returns snapshots with `metadata.source` and `step` ([Checkpointers](https://docs.langchain.com/oss/python/langgraph/checkpointers.md), official (summary-level)), but each snapshot carries the full state, has no token counts, and is better for replay and debugging than for a live feed.

A callback handler is an alternative step logger. **Inferred:** a `BaseCallbackHandler` passed through `config["callbacks"]` could record `on_chain_start` and `on_chain_end` with `metadata["langgraph_node"]` to get per-node durations without touching node code. The LangChain callbacks sources are secondary, and the official how-to page returned 404, so whether the events fire per LangGraph node is **unverified** and needs the five-line test listed below.

Polling is the right first transport. The UI can request `GET /runs/{id}/steps?after=<last_id>` every one or two seconds while a run is active. This is **inferred** from the single-user, single-machine setting, and it survives reloads and proxies with no connection state. SSE is also available: FastAPI added `EventSourceResponse` in 0.135.0, with keep-alive pings built in ([FastAPI SSE tutorial](https://fastapi.tiangolo.com/tutorial/server-sent-events/), official). The version floor should be checked against the installed FastAPI, and the generator would poll the same step table. WebSockets add nothing for one-way updates.

Hosted tracing is a privacy decision. LangSmith tracing is enabled by `LANGSMITH_TRACING` and an API key ([LangSmith observability](https://docs.langchain.com/oss/python/langchain/observability), official (summary-level)), and Langfuse Cloud offers hosted regions ([Langfuse](https://langfuse.com/integrations/frameworks/langgraph), official (summary-level)). Both would send CVs and contact data off the machine. Self-hosted Langfuse needs PostgreSQL, Redis or Valkey, ClickHouse and blob storage, which the self-hosting page describes as heavy and not for high availability ([Langfuse self-hosting](https://langfuse.com/self-hosting), official (summary-level)). **Inferred:** skip a tracing platform and rely on the step table. If LLM-call traces are wanted later, the OpenLLMetry Anthropic instrumentor is the lightest self-hosted option, with content capture switched off by `TRACELOOP_TRACE_CONTENT=false` ([PyPI](https://pypi.org/project/opentelemetry-instrumentation-anthropic/), official package page, not fetched directly). A small "graph structure" endpoint can return `graph.get_graph().draw_mermaid()` so the page shows topology with live status overlaid ([LangGraph use-graph-api](https://docs.langchain.com/oss/python/langgraph/use-graph-api), official (summary-level)).

## Migrating from 0.6: check imports, reducers and cycles first

Most 0.6 breakage is at import sites rather than in graph logic. The 1.0 migration guide moves `create_react_agent` from `langgraph.prebuilt` to `langchain.agents.create_agent`, renames `prompt=` to `system_prompt=`, replaces `MessageGraph` with `StateGraph` plus `add_messages`, and maps the `AgentState*` and `HumanInterrupt*` helpers to `langchain.agents` equivalents ([v1 migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1), official (summary-level)). `create_agent` expects a LangChain chat model, so it does not fit a raw Anthropic SDK call (the model-type claim is **unverified**, from training). The guide says `ValidationNode` was removed, yet a PyPI page for `langgraph-prebuilt` 1.1.0a2 still documents it, so run `from langgraph.prebuilt import ValidationNode` against the installed version. The guide says `interrupt()`, `Command`, `Send` and checkpointers work unchanged ([v1 migration guide](https://docs.langchain.com/oss/python/migrate/langgraph-v1), official (summary-level)), and the 1.0 release is stated to carry no breaking changes until 2.0 ([release policy](https://docs.langchain.com/oss/python/release-policy), official (summary-level)).

Several failure modes are common in production. Parallel writes to a key without a reducer raise `INVALID_CONCURRENT_GRAPH_UPDATE`, and the fix is a reducer such as `operator.add` or `add_messages` ([error page](https://docs.langchain.com/oss/python/langgraph/errors/INVALID_CONCURRENT_GRAPH_UPDATE), official). Code before an `interrupt()` runs again on resume, interrupts match by order, and a bare `try/except` around `interrupt()` swallows the pause ([Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts), official (summary-level)). Every cycle needs an explicit exit in state, because raising `recursion_limit` hides a loop with no exit. In 1.2, `timeout=` and per-node timeouts apply to async nodes only, `error_handler=` runs after retries, and `RunControl.request_drain()` stops a run after the current super-step with a resumable checkpoint ([changelog](https://docs.langchain.com/oss/python/langgraph/changelog-py), official). Streaming v3 is **beta** according to the official changelog, though a secondary source calls it GA, so follow the changelog. In 1.1, dict-style access on `GraphOutput` is deprecated in favour of `.value` and `.interrupts` ([changelog](https://docs.langchain.com/oss/python/langgraph/changelog-py), official). For packages, `langgraph` 1.2.3 is yanked on PyPI for a merging regression, so the floor should be 1.2.4 or later ([PyPI](https://pypi.org/project/langgraph/), official). The 1.2.x patch notes include a `stream_mode="tools"` addition and a rename of `__root__` to a `ROOT` constant, which matters only for custom checkpointers ([releases](https://github.com/langchain-ai/langgraph/releases), official (summary-level)). Testing is plain pytest: build the graph in a factory, compile with `InMemorySaver`, and use a fresh `thread_id` per test ([testing page](https://docs.langchain.com/oss/python/langgraph/test), official (summary-level)).

## Conclusion

The decision that matters most is where state lives. Putting workflow status in a database row, and treating each LangGraph invocation as a short, resumable unit keyed to the job, removes the multi-day waits that the docs do not address, and it means a restarted process needs only a status query to continue. The sync choice has a real cost, since per-node timeouts and async tools are off the table, but the brief specifies sync psycopg3 (the codebase was not checked for this), and the only route to async would need `AsyncPostgresSaver` and an async rewrite of the agents. The genuinely new work is the replay discipline: an outbox with unique keys, `ON CONFLICT` writes, and a step counter in each Claude loop, since LangGraph will faithfully re-run any node that had not yet checkpointed.

## Claims to check against the installed packages before building

1. The default recursion limit (10,007 versus 10,000), taken from one summarised fetch, and that `recursion_limit` is a top-level run config key in the installed `langgraph` 1.2.x.
2. Confirm `durability=` is accepted on `stream()` and `invoke()`, and that `checkpoint_during` is gone.
3. Whether `context=` works on `stream()` and `invoke()`, and whether runtime context is saved into checkpoints.
4. The `PostgresSaver` constructor and pool example: whether it takes a pool or a connection, and whether one saver is thread-safe across scheduler threads. The forum failure is unresolved.
5. Whether `delete_thread` exists on `PostgresSaver`, and whether the 3.2.1 release includes `prune`.
6. Serializer round trips for Pydantic models, UUIDs and Decimals under `JsonPlusSerializer`.
7. Subgraph `checkpointer=None/True/False` behaviour, and whether a wrapper-node subgraph inherits the parent's context.
8. The exact v2 `tasks`, `custom` and `checkpoints` chunk fields, and whether `get_stream_writer()` events from subgraph nodes arrive with a non-root `ns`.
9. Whether `on_chain_start` fires once per node with `metadata["langgraph_node"]` set, if a callback-based step logger is used.
10. Whether `set_entry_point` is still present, and whether `ValidationNode` imports from `langgraph.prebuilt`.
11. Whether the chosen Claude model accepts `tool_choice` of `any` or `tool`, and the current per-model prices and cache minimums used in the cost ledger.
12. The FastAPI version floor (0.135.0) if SSE is used, and the Python floor (3.10 or 3.11) for `langgraph-checkpoint-postgres`.
13. Whether the backend runs on system Python or its venv, so that new packages are installed into the interpreter that actually serves port 8000.
