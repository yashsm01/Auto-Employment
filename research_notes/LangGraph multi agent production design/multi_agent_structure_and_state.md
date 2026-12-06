# LangGraph 1.x multi-agent structure, state and dependency design

Scope: Python LangGraph 1.x (app pins langgraph 1.2.x, langgraph-prebuilt 1.1.x). Target: a code-routed manager graph running five agents (Job Finder, Resume, Outreach, Follow-up, Prep) inside an automated job-application app, with a psycopg3 database, HTTP clients and the Anthropic SDK.

Source quality note: the docs pages were read through a summarising fetch, so the code snippets below are close to the official text but should be checked against the live page before being pasted. Three official URLs returned 404 during research and are listed under Gaps. Anything marked "(unofficial)" or "(inference)" is not from an official LangGraph source.

Official docs root used: https://docs.langchain.com/oss/python/langgraph/ and https://docs.langchain.com/oss/python/langchain/multi-agent

## Supervisor patterns: subgraph as node vs. call inside a node vs. separate graphs

### Takeaway
LangGraph's docs describe three ways to nest a graph. Use a compiled subgraph directly as a node only when parent and child share state keys. Use a wrapper node that calls the subgraph when schemas differ, which fits five agents with their own narrow state. Keep the agents' runs separate (their own invocations keyed by job) when the work spans days.

### Cited Findings
- Option 1, compiled subgraph added directly as a node, for shared state keys: `builder.add_node("node_1", subgraph)`. The subgraph reads and writes the parent's state channels automatically. Source: [Use subgraphs](https://docs.langchain.com/oss/python/langgraph/use-subgraphs)
- Option 2, call the subgraph inside a node function, for different schemas or state transformation: the wrapper maps parent state to child input, calls `subgraph.invoke({...})`, and maps the output back (`return {"foo": subgraph_output["bar"]}`). The docs state that child or parent keys are not accessible across the boundary. Source: [Use subgraphs](https://docs.langchain.com/oss/python/langgraph/use-subgraphs)
- Option 3, separate graphs: the docs do not describe a separate top-level graph as a nesting option. Each top-level graph is its own compiled object with its own invocations. The subgraph docs say each subgraph manages its own checkpoint namespace, and a store is suggested for data that must cross graph boundaries. Source: [Streaming](https://docs.langchain.com/oss/python/langgraph/streaming) (namespace note) and [Persistence](https://docs.langchain.com/oss/python/langgraph/persistence) (store suggestion).
- Subgraph checkpointer options on `.compile()` (per the subgraphs page):
  - `None` (default): each call starts fresh and inherits the parent's checkpointer; interrupts work inside that call.
  - `True`: per-thread; state accumulates across calls on the same thread.
  - `False`: stateless; no interrupts and no durable execution.
  - The parent must be compiled with a checkpointer for these features. Interrupts propagate to the top-level graph at any depth. Source: [Use subgraphs](https://docs.langchain.com/oss/python/langgraph/use-subgraphs)
- Streaming: call the parent's `stream()` with `subgraphs=True`. In v1 (default) the chunk is `(namespace, data)`, and the namespace shows the path, e.g. `("parent_node:<task_id>", "child_node:<task_id>")`. With `version="v2"`, each chunk is a `StreamPart` dict with `type`, `ns` and `data`, and the format is the same regardless of mode count or subgraph setting. Source: [Streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- `v2` requires LangGraph 1.1 or later (per the streaming page summary). With `version="v2"`, `invoke()` returns a `GraphOutput` with `.value` and `.interrupts`. Source: [Streaming](https://docs.langchain.com/oss/python/langgraph/streaming)
- `get_state(config, subgraphs=True)` can see subgraph state only if LangGraph can statically discover the subgraph (added as a node, or called inside a node). It does not work when the subgraph is called from inside a tool function. Source: [Use subgraphs](https://docs.langchain.com/oss/python/langgraph/use-subgraphs)
- Multi-agent overview: the docs list five patterns (subagents, handoffs, skills, router, custom workflow). Custom workflow is described as "bespoke execution flows with LangGraph, mixing deterministic logic and agentic behavior" and "embed other patterns as nodes in your workflow". Source: [Multi-agent](https://docs.langchain.com/oss/python/langchain/multi-agent)

### Inferences
- For five agents with narrow, different state, a wrapper node per agent (option 2) is the better fit. It keeps each agent's schema private and makes the manager's state the only shared contract. Option 1 suits a case where an agent really needs the manager's full state.
- Interrupts across subgraphs are supported, so a human-approval step inside Outreach can pause the whole run. Wrapper nodes do not break this, because the interrupt propagates up.
- Streaming with `subgraphs=True` is useful for the app's activity log: it lets the UI show which agent emitted each event, using `ns`.

### Gaps
- The docs do not give a recommended pattern for a supervisor that is deterministic code (as opposed to an LLM). The multi-agent page covers only LLM-driven patterns, plus "custom workflow" in general terms.
- The subgraph page does not state whether a wrapper-node subgraph call inherits the parent's `context` (see the dependencies section).

## Code-routed (deterministic) supervisors

### Takeaway
A code-routed manager is a normal `StateGraph` whose router is a plain Python function reading state (or the database) and returning a node name. The docs support this through `add_conditional_edges` and through `Command(goto=...)` returned from a node. `langgraph-supervisor` is LLM-routed and is archived.

### Cited Findings
- `add_conditional_edges` signature: `add_conditional_edges(source, routing_function, path_map=None)`. The routing function receives state and returns a node name, `END`, a list of names for fan-out, or `Send` objects. Dict form:
  ```python
  graph.add_conditional_edges(
      "node_a",
      routing_function,
      {"path_a": "node_b", "path_b": "node_c"},
  )
  ```
  Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- `Command` routing from a node, with a typed return so LangGraph knows the destinations:
  ```python
  def my_node(state: CommandState) -> Command[Literal["my_other_node"]]:
      return Command(update={"foo": "bar"}, goto="my_other_node")
  ```
  The docs warn that static edges from the same node still run, so do not mix `Command` routing with `add_edge` from that node. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- From a subgraph, `Command(goto=..., graph=Command.PARENT)` routes to a node in the parent. If the subgraph updates a parent key, the parent needs a reducer for that key. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- `Send` fan-out, returned from a conditional edge; first argument is the target node, second is that invocation's input:
  ```python
  from langgraph.types import Send

  def continue_to_jokes(state: OverallState):
      return [Send("generate_joke", {"subject": s}) for s in state["subjects"]]

  graph.add_conditional_edges("node_a", continue_to_jokes)
  ```
  Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- `langgraph-supervisor-py` README: "We now recommend using the **supervisor pattern directly via tools** rather than this library for most use cases." Routing is LLM-driven: the supervisor model chooses handoff tools created with `create_handoff_tool`. The repo is reported as archived by its owner on Sep 20, 2026 (read-only). Source: [langgraph-supervisor-py](https://github.com/langchain-ai/langgraph-supervisor-py) (archive date was read from a summarised fetch; verify on the repo page.)
- The multi-agent docs say the Router pattern "uses an **LLM for routing**" and that routers are stateless, with "each request requiring an LLM routing call". Source: [Multi-agent](https://docs.langchain.com/oss/python/langchain/multi-agent)
- Community skill (unofficial): the davila7 LangGraph SKILL.md shows `add_conditional_edges` with a dict path map and `ToolNode`/`add_messages` patterns. It uses `ChatOpenAI` and an `eval()`-based calculator tool, which is unsafe, and it does not cover `Send`, `Command`, runtime context or the 1.x-specific wiring. Treat it as a pattern reference only. Source: [SKILL.md](https://github.com/davila7/claude-code-templates/blob/main/cli-tool/components/skills/ai-research/langgraph/SKILL.md) (unofficial)

### Inferences
- Deterministic routing for the app: a `route` node reads `job.status` from Postgres via a dependency, then `add_conditional_edges` maps statuses to agents. Use `Command(goto=...)` when the node also writes state, so the update and the route are one return value. Pick one style per node.
- `Send` is for fan-out over independent items of the same kind, for example Outreach over N employer contacts, or Job Finder over N sources. It is not the right tool for moving a job through the five stages, which are sequential and status-driven.
- `langgraph-supervisor` should not be adopted for this app. It is archived, LLM-routed, and the docs recommend writing the supervisor directly.

### Gaps
- No official example of a status-driven, database-routed graph was found.
- The docs do not cover `Send` with deterministic routing across runs (only within one run).

## Database status handoff vs. in-graph handoff; multi-day workflows

### Takeaway
The official docs do not give specific guidance for multi-day, poll-driven application pipelines. The docs do support the building blocks: `interrupt()` with a durable checkpointer, `thread_id` to resume, and the note that a paused node re-runs from its start on resume. Given those, a design that keeps the job's status in the application database and runs each stage as its own short run is the safer choice. This is an inference, not an official recommendation.

### Cited Findings
- `interrupt()` pauses a node, saves state, and "waits indefinitely until you resume". Resume with `Command(resume=...)` on the same `thread_id`. Source: [Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)
  ```python
  from langgraph.types import interrupt, Command

  approved = interrupt("Do you approve this action?")
  # later, same thread_id:
  graph.invoke(Command(resume=True), config={"configurable": {"thread_id": "thread-1"}})
  ```
- On resume, the node restarts from its beginning, so code before `interrupt()` runs again. Interrupts match by order, so do not conditionally skip them. Side effects before an interrupt should be idempotent, or moved after it. After a long pause, re-read external state before a mutating action. For external approvals, check the job's status on resume and call `interrupt()` again if still pending. Source: [Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)
- Checkpointers store thread-scoped graph state snapshots. Checkpoints accumulate over long conversations and should be pruned. The docs suggest a store for cross-thread data. Source: [Persistence](https://docs.langchain.com/oss/python/langgraph/persistence)
- The durable-execution and durability-mode pages returned no usable content during research (see Gaps).

### Inferences
- Separate runs per stage: each scheduler tick (or status change) starts one stage run, keyed by `thread_id = job_id` (or a per-stage thread). The run reads the job row, does its work, writes the new status, and exits. Nothing waits in memory for days. The database status column is the source of truth, which survives restarts and is easy to inspect.
- One graph that waits for 5 working days: possible with `interrupt()`, but then a multi-day pause lives in checkpoint tables and depends on the checkpointer and the thread staying valid. Use it only for short human-in-the-loop waits (for example, "approve this draft"), not for timers.
- Use `interrupt()` inside a stage for approval gates, and status rows for the time-based follow-up (day 5 of "sent").
- Make each node idempotent (upsert, check "already sent" before sending) because stage runs can be retried.

### Gaps
- The durable-execution page (`/oss/python/langgraph/durable-execution`) returned no durability-mode content. Durability modes (`exit`, `async`, `sync`) could not be verified from official pages.
- No official guidance found on multi-day workflows or on combining DB polling with LangGraph.

## Triggering graphs from APScheduler inside FastAPI

### Takeaway
APScheduler's AsyncIOScheduler fits an async FastAPI app, with `max_instances=1` and `coalesce=True` as the concurrency guard. LangGraph's `ainvoke` or `astream` is the call. Those APScheduler details are from its official docs; the LangGraph call pattern is an inference.

### Cited Findings
- APScheduler schedulers: BlockingScheduler is for when the scheduler is the only thing running. BackgroundScheduler runs in a thread without blocking. AsyncIOScheduler is for applications using asyncio. Source: [APScheduler user guide](https://apscheduler.readthedocs.io/en/3.x/userguide.html)
- By default only one instance of each job may run at once; a run that starts while the previous is still going counts as a misfire. `max_instances` raises the limit. `coalesce`, when enabled, runs a job once if several executions were queued, and the skipped runs do not produce misfire events. Source: [APScheduler user guide](https://apscheduler.readthedocs.io/en/3.x/userguide.html) (defaults are in the BaseScheduler API reference; not verified here.)
- The user guide's example is `scheduler.add_job(myfunc, 'interval', minutes=2, id='my_job_id')`. The user guide does not state whether `async def` jobs are supported by AsyncIOScheduler, though it is generally supported in APScheduler 3.x. Source: [APScheduler user guide](https://apscheduler.readthedocs.io/en/3.x/userguide.html)
- The LangGraph streaming page: `astream` is the async counterpart of `stream`, and `stream_mode` accepts `values`, `updates`, `messages`, `custom`, `checkpoints`, `tasks`, `debug`. Source: [Streaming](https://docs.langchain.com/oss/python/langgraph/streaming)

### Inferences
- Use `AsyncIOScheduler` started from FastAPI's lifespan, so it shares the event loop with the app. Do not use `BlockingScheduler`.
- Per-tick concurrency guard: `max_instances=1, coalesce=True` on each stage job. Add an application-level claim too: a `UPDATE jobs SET status='claimed' ... WHERE id=... AND status=...` with `RETURNING`, so two processes (or a restarted process) cannot run the same job. This protects against duplicate sends.
- Use `ainvoke` for a run that only needs the final result (the scheduled stage), and `astream` with `stream_mode="updates"` if you want progress in the activity log. `invoke` is for sync code paths only.
- One run per job per tick: the tick selects candidate job ids, and each job is dispatched as its own run. Do not run the entire backlog in one graph run.
- Note: the existing backend in this repo runs on system Python (per user notes); new dependencies must be installed there or the app restarted inside its venv.

### Gaps
- No official LangGraph guidance on scheduler integration was found; this section is inference from the APScheduler docs and the LangGraph async docs.

## Dependencies: context_schema / Runtime vs. config['configurable']

### Takeaway
LangGraph 1.x's documented way to pass dependencies into nodes is `context_schema` plus `Runtime[Ctx]`, passed at call time with `context=`. Keep database pools, HTTP clients and the Anthropic client there, and keep them out of state. Use `configurable` for the `thread_id` only. The docs fetched do not state that `configurable` is deprecated, and they do not state whether context is saved in checkpoints. The runtime-configuration page returned 404 during research.

### Cited Findings
- Declaration and use, from the Graph API docs:
  ```python
  @dataclass
  class ContextSchema:
      llm_provider: str = "openai"

  def node_a(state: State, runtime: Runtime[ContextSchema]):
      llm = get_llm(runtime.context.llm_provider)
      return {"output": llm}

  graph = StateGraph(State, context_schema=ContextSchema)
  graph.invoke({"input": "hi"}, context={"llm_provider": "anthropic"})
  ```
  Source: [Graph API, Runtime context](https://docs.langchain.com/oss/python/langgraph/graph-api#runtime-context)
- The docs describe runtime context as passing "dependencies into nodes without putting them in graph state", for example "a model name or a database handle". Source: same page.
- Thread identity is still passed through `config={"configurable": {"thread_id": ...}}`, as shown in the interrupts and persistence docs. Source: [Interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts), [Persistence](https://docs.langchain.com/oss/python/langgraph/persistence)
- The recursion limit is a top-level config key, not under `configurable`. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- Summary-level note: the runtime-context section fetched in this research does not state whether context is persisted to checkpoints, nor does it describe streaming with `context=`. Treat both as unverified.

### Inferences
- Build one `Ctx` dataclass holding `pool` (psycopg3 `AsyncConnectionPool`), `http` (`httpx.AsyncClient`), `anthropic` (`AsyncAnthropic`), and settings. Create it once in FastAPI's lifespan, and pass it into every `ainvoke` or `astream` call as `context=ctx`.
  ```python
  @dataclass(frozen=True)
  class Deps:
      pool: AsyncConnectionPool
      http: httpx.AsyncClient
      anthropic: AsyncAnthropic

  async def find_jobs(state: FinderState, runtime: Runtime[Deps]):
      async with runtime.context.pool.connection() as conn:
          ...
  ```
- Because context is runtime-only and not state, objects like pools and clients should not appear in state. Assume they are not serialised, and do not rely on them being in checkpoints. Verify before relying on it.
- Do not put secrets in state or in `configurable`. The Anthropic key should come from the project environment only (per the user's memory note) and be read once in settings.
- Tests: pass a fake `Deps` via `context=`. This avoids monkeypatching module globals.
- Alternative (inference): closures or `functools.partial` over node functions that capture deps, which also works on 0.x and avoids depending on the context API. Use it if the context API proves awkward in 1.2.x.

### Gaps
- The runtime-configuration page (`/oss/python/langgraph/add-runtime-configuration`) returned 404. Stream signature for `context=`, checkpoint persistence of context, and any migration statement from `configurable` could not be verified. Check the Runtime API reference.
- No official source confirmed the Postgres checkpointer API. The `langgraph-checkpoint-postgres` README returned 404. From memory (unverified, not from fetched docs): it uses psycopg 3 with `psycopg_pool`, is built with `AsyncConnectionPool(..., kwargs={"autocommit": True, "prepare_threshold": 0, "row_factory": dict_row})` and `AsyncPostgresSaver(pool)`, and needs `await saver.setup()` once. Verify before use. The package was reported at `langgraph-checkpoint-postgres==3.2.1` in the releases page.

## State design: reducers, schemas, private state, big data

### Takeaway
Keep one small typed state per agent, with a thin shared manager state holding only the job id, the status and the references the other agents need. Use reducers only where an append or merge is needed. Keep big data (page text, job lists) in the database or a blob store and pass ids through state.

### Cited Findings
- Reducers attach with `Annotated`. The reducer takes the current value and the node's update. Fields with no reducer are overwritten:
  ```python
  import operator
  from typing import Annotated
  class State(TypedDict):
      foo: int
      bar: Annotated[list[str], operator.add]
  ```
  Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- `add_messages` on a `messages` key lets updates replace messages by id. `MessagesState` is a prebuilt state using it. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- The davila7 skill (unofficial) shows custom reducers such as `Annotated[int, lambda a, b: a + b]` and a `Annotated[dict, merge_dicts]` pattern, and recommends an iteration cap in routing. Source: [SKILL.md](https://github.com/davila7/claude-code-templates/blob/main/cli-tool/components/skills/ai-research/langgraph/SKILL.md) (unofficial)
- Input and output schemas can be narrowed; they constrain what `invoke` accepts and returns. The Graph API page links to "Define input and output schemas" but its parameter names were not shown in the fetch. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- In subgraph wrappers, parent and child keys are not visible to each other; mapping is explicit. Source: [Use subgraphs](https://docs.langchain.com/oss/python/langgraph/use-subgraphs)
- Recursion limit: the Graph API page says it caps super-steps per run and raises `GraphRecursionError` when exceeded. Default reported as 10,007 from 1.1.4 (10,000 for 1.0.6 to 1.1.3). The default was read from a summarised fetch; verify against the release note. Override with `LANGGRAPH_DEFAULT_RECURSION_LIMIT` or top-level `recursion_limit`. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)

### Inferences
- Why one giant shared state is an anti-pattern (inference from the subgraph isolation rules and the wrapper pattern): every node sees and can overwrite every key, keys without reducers are overwritten on each write, and checkpoints grow with every field. Narrow per-agent state with explicit mapping at the boundary keeps the contract small.
- Suggested manager state: `job_id: int`, `status: str`, `artifact_refs: dict[str, int]` (ids for resume version, outreach message, etc.), `errors: Annotated[list[str], operator.add]`. Each agent's private state holds only its working fields.
- Big data: full page text, scraped job lists and generated documents go in Postgres rows or files; state holds ids and short summaries. This keeps checkpoints small and avoids re-serialising large payloads at every super-step.
- Private state between nodes: use a separate schema for a sub-flow (wrapper pattern) rather than extra keys on the shared state. The docs' input/output schema support is the route for this, once the exact parameters are verified.

### Gaps
- Exact parameter names for `input_schema` and `output_schema` in 1.2.x were not verified.
- No official source on checkpoint size guidance beyond "prune old checkpoints".

## Graph wiring API and compile options (1.x)

### Takeaway
Wire with `START` and `END` edges. The docs do not mention `set_entry_point`, so use `add_edge(START, ...)` for the entry, and expect `set_entry_point` to be absent from current examples. `recursion_limit` defaults to a large value (verify) and is a top-level run config key.

### Cited Findings
- Entry and exit: `graph.add_edge(START, "node_a")` and `graph.add_edge("node_a", END)`. For a conditional entry: `graph.add_conditional_edges(START, routing_function)`. The Graph API page does not mention `set_entry_point`. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- Compile with a checkpointer and store: `graph = builder.compile(checkpointer=checkpointer, store=store)`. Source: [Persistence](https://docs.langchain.com/oss/python/langgraph/persistence)
- Recursion limit: default reported as 10,007 (1.1.4+), override via `LANGGRAPH_DEFAULT_RECURSION_LIMIT` or top-level `recursion_limit`. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) (summarised; verify)
- Retry and cache policies: the Graph API page does not show `add_node` retry parameters. Caching uses a cache at compile time and a `CachePolicy` on the node; retry behaviour is on the fault-tolerance page, which was not retrieved. Source: [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- Latest Python release seen on the releases page: `langgraph==1.2.25` (dated 01 Dec in the page, no year shown); `langgraph-prebuilt==1.1.3`, `langgraph-checkpoint-postgres==3.2.1`, `langgraph-checkpoint==4.3.2`. Source: [LangGraph releases](https://github.com/langchain-ai/langgraph/releases)

### Inferences
- Pin `langgraph>=1.2,<1.3` and the prebuilt and checkpoint packages to matching versions, since the app already runs these.
- Anything in the community skill or older tutorials using `set_entry_point`, `create_react_agent` from `langgraph.prebuilt`, or `langgraph-supervisor` should be treated as 0.x-era or archived and not copied.

### Gaps
- Release-note history for `set_entry_point` deprecation, and when `context_schema` was introduced, could not be confirmed from the releases page (first page only).

## Source status and unverified items

Official pages read: Use subgraphs; Graph API; Multi-agent; Persistence; Streaming; Interrupts; langgraph-supervisor-py README (GitHub); LangGraph releases page; APScheduler 3.x user guide (official project docs, third-party to LangGraph).

Unofficial: davila7 LangGraph SKILL.md (community, contains an unsafe `eval()` calculator and OpenAI-only examples).

Not retrieved (404 or no content): `/oss/python/langgraph/add-runtime-configuration`, `/oss/python/langgraph/durable-execution` (no durability-mode content), `langgraph-checkpoint-postgres` README (404). Those items are marked unverified above.

Not researched within budget: LangChain blog posts on LangGraph 1.0 and multi-agent architecture; the fault-tolerance (retry) page; the LangGraph 1.0 migration guide.

## Summary of recommended design (for the developer)

1. Manager graph: a top-level `StateGraph` with a deterministic `route` node that reads `job.status` from Postgres through `runtime.context`, then `add_conditional_edges` to the five agents. Use `Command(goto=...)` if the node also writes state.
2. Agents: five subgraphs with private state, attached through wrapper nodes that map the narrow manager state to each agent's input and back. Use direct subgraph-as-node only if an agent needs the manager state unchanged.
3. Long-running: the job's status column is the source of truth. Each stage is a separate short run keyed by `job_id`, triggered by an APScheduler tick with `max_instances=1`, `coalesce=True` and a database claim. Use `interrupt()` only for short approval gates inside a stage.
4. `Send`: only for fan-out over independent items within one stage.
5. Dependencies: a frozen `Deps` dataclass (pool, httpx client, Anthropic client) passed as `context_schema` and `context=` on every call. Keep `configurable` for `thread_id` only. Verify the context-in-checkpoint question before relying on it.
6. State: small typed state per agent, reducers only where needed, ids and references instead of page text or job lists.
7. Streaming: `version="v2"` with `subgraphs=True` for the activity log; `ns` identifies the agent.
8. Do not adopt `langgraph-supervisor` (archived, LLM-routed).

## Gaps (collected)
- Official guidance for deterministic, database-routed supervisors and for multi-day pipelines was not found.
- Durability modes, runtime-config page, Postgres checkpointer README, and retry parameters could not be verified in this pass.
- Context persistence in checkpoints, and the `configurable` deprecation status, could not be confirmed.
- `input_schema`/`output_schema` parameter names for 1.2.x not verified.
- Recursion-limit default and `set_entry_point` status come from summarised fetches; verify before citing.
