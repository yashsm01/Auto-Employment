# Bounded Claude tool-calling loops in LangGraph 1.x (anthropic SDK, no langchain-anthropic)

Research date: 2026-12-06. Verification status is marked per point: **[fetched]** = read from the cited page in this session; **[training]** = from prior knowledge, not re-verified here (check before relying on it).

## Key Question 1: Canonical LangGraph 1.x ReAct loop, and create_react_agent

### Takeaway
The loop is agent node -> conditional edge -> tools node -> back to agent. In 1.x, `langgraph.prebuilt.create_react_agent` is deprecated in favor of `langchain.agents.create_agent`. For a custom loop that uses the raw Anthropic SDK, the official docs do not prescribe a prebuilt; you write the graph yourself.

### Cited Findings
- `create_react_agent` is marked deprecated in the LangGraph reference; the migration path is `from langchain.agents import create_agent` (replacing `from langgraph.prebuilt import create_react_agent`); the `prompt` parameter is renamed `system_prompt` — [LangGraph v1 migration](https://docs.langchain.com/oss/python/migrate/langgraph-v1); [LangChain v1 migration](https://docs.langchain.com/oss/python/migrate/langchain-v1); [API reference](https://reference.langchain.com/python/langgraph.prebuilt/chat_agent_executor/create_react_agent) — [fetched via search result summary]
- `create_agent` is built on LangGraph, but it is a LangChain-package factory that expects a LangChain chat model. It is not a fit when the model call must be a raw `anthropic.Anthropic().messages.create` call. [fetched via search summary; the claim that it requires a LangChain model is [training]]
- The canonical loop pattern from the community-visible LangGraph tutorial code: `graph.add_conditional_edges("agent", should_continue, ["tools", END])` then `graph.add_edge("tools", "agent")` — quoted from the community skill page, which is **unofficial** ([davila7 SKILL.md](https://github.com/davila7/claude-code-templates/blob/main/cli-tool/components/skills/ai-research/langgraph/SKILL.md)). The same loop shape is in the official docs: `route_on_tool_calls` returns `"tools"` or `END` based on `last_message.tool_calls` — [official agentic-RAG page](https://docs.langchain.com/oss/python/langgraph/agentic-rag) (this page's own graph is a RAG graph, not a ReAct loop, so the loop shape is taken from the routing function only).
- State: `messages: Annotated[list[AnyMessage], add_messages]` or subclass `MessagesState`; `add_messages` appends and updates by message ID; plain `operator.add` only appends — [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) [fetched].
- Conditional edges signature: `add_conditional_edges(source_node, routing_function, optional_path_map)`; the routing function receives state and returns a node name, `END`, a list, or `Send` objects — [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) [fetched].
- The docs warn that a node should use either static edges or dynamic routing (conditional edge or `Command`), not both — [Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) [fetched].

### Inferences
- Since `create_react_agent` is deprecated and `create_agent` assumes a LangChain model, the cleanest fit for a raw-SDK model call is a hand-written `StateGraph` with two nodes (agent, tools) and one conditional edge. The graph is about 40 lines and has no hidden model wrapper.
- The community skill's ChatOpenAI + `eval` calculator examples should not be copied (see the "Community skill" section).

### Gaps
- I could not fetch the official "build a ReAct agent from scratch" page in this session; the LangGraph docs site uses JS-rendered navigation. The exact official snippet should be checked before implementation.

## Key Question 2: Can langgraph.prebuilt ToolNode be used with the raw anthropic SDK?

### Takeaway
Technically yes, but it requires converting Anthropic `tool_use` blocks into LangChain `AIMessage(tool_calls=...)` and results back into `ToolMessage`s, and it pulls in `langchain_core`. For this app, a small hand-written tool node is simpler and has fewer failure modes. Use ToolNode only if you want its validation and error templates.

### Cited Findings
- ToolNode constructor: `ToolNode(tools, *, name="tools", tags=None, handle_tool_errors=_default_handle_tool_errors, messages_key="messages", wrap_tool_call=None, awrap_tool_call=None)`. Non-`BaseTool` callables are converted with `create_tool` — [ToolNode source, libs/prebuilt tool_node.py](https://raw.githubusercontent.com/langchain-ai/langgraph/main/libs/prebuilt/langgraph/prebuilt/tool_node.py) [fetched]
- Input reading: it takes the most recent `AIMessage` and reads `.tool_calls`. A list input whose last item has `type == "tool_call"` is used directly. Missing messages raise `"No message found in input"`; no AIMessage raises `"No AIMessage found in input"` — same source [fetched].
- Default error handling: `_default_handle_tool_errors` returns `e.message` for `ToolInvocationError` and **re-raises all other exceptions**. Set `handle_tool_errors=True` to turn errors into `ToolMessage(status="error")` — same source [fetched]. Note: this means a tool that raises a normal exception crashes the graph by default.
- Injection: `InjectedState("field")` or `InjectedState()` for whole state; `InjectedStore`; a parameter typed `ToolRuntime` (or named `runtime`) gets `state`, `context`, `config`, `stream_writer`, `tool_call_id`, `store`, `tools`, `execution_info`, `server_info`. Model-supplied values for injected parameters are discarded — same source [fetched].
- Unknown tool names produce an `INVALID_TOOL_NAME_ERROR_TEMPLATE` listing available tools; sync and async paths exist (`tool.invoke` / `tool.ainvoke`) — same source [fetched].
- Anthropic tool result format: each `tool_result` has `tool_use_id`, optional `content` (string or blocks), optional `is_error: true`. All `tool_result` blocks for one assistant turn go in ONE user message, and they must come FIRST in that message's content (text after them is allowed; text before them returns 400). The `tool_result` must immediately follow the `tool_use` message — [Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) [fetched].
- Anthropic says to return `is_error` results even when the tool failed, and to limit retries in your loop because Claude may re-call the tool — [Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) [fetched].
- `@tool` from `langchain_core.tools` is the LangChain tool decorator. Anthropic's own `@beta_tool` (anthropic SDK) derives the JSON schema from type hints and docstring — [Tool runner](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-runner) [fetched].

### Inferences
- **Recommendation: hand-write the tool node.** Keep conversation state as Anthropic-format message dicts (`{"role":..., "content":[...]}`) in state, which avoids a lossy conversion layer and keeps thinking blocks intact. The tool node is then: iterate `tool_use` blocks of the last assistant message, call your dispatcher, build one user message of `tool_result` blocks (with `is_error` on exceptions). This is roughly 25 lines and has no `langchain_core` dependency.
- If you do use ToolNode, the conversion is: Anthropic `tool_use {id,name,input}` -> `AIMessage(content="", tool_calls=[{"id","name","args"}])`; `ToolMessage(tool_call_id=..., content=...)` -> Anthropic `tool_result`. Doable, but you must keep thinking blocks and any non-text content yourself because `AIMessage` does not carry them faithfully.
- Injecting per-run context (employer, user settings, budget counters) is simpler as a closure or a `config`/`context` argument passed to your own dispatcher, not via `InjectedState`, because you control the dispatcher.

### Gaps
- Not tested: whether ToolNode round-trips Anthropic thinking blocks. Treat as unknown.

## Key Question 3: Structured output "next action" alternative

### Takeaway
Structured output (one pydantic schema per step, executed by a code node) trades native tool-use features (parallel calls, per-tool schemas, `is_error`) for a single schema that encodes the whole action space. It is viable for strictly sequential, one-action-per-step loops, but it is weaker for parallel searches. The docs point to structured outputs for fixed JSON shapes and to strict tool use for guaranteed inputs.

### Cited Findings
- On models without forced tool use, the docs recommend "`auto` with strict tool use to guarantee schema-valid tool inputs, or structured outputs when you need a response in a fixed JSON shape" — [Implement tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use) [fetched].
- Strict tool use: `strict: true` on a tool definition constrains sampling to the schema (grammar-constrained sampling). Tool `input` strictly follows `input_schema`, and the `name` is always valid. Supported JSON Schema is a subset; `additionalProperties: false` is shown in examples — [Strict tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use) [fetched].
- Strict-mode schemas are cached up to 24 hours since last use; PHI must not appear in schema property names/enums — same page [fetched].

### Inferences
- Native tool use with `strict: true` gives most of the structured-output benefit (typed args, valid names) while keeping parallel tool calls and per-tool descriptions. Prefer it over a single "next action" pydantic union.
- A structured "next action" union is reasonable only if you want to forbid tool calls on some models that reject forced `tool_choice`, or if you want a plain JSON plan. The "pydantic schema per step" approach needs a separate parse/validate/retry path that native tool use does not.

### Gaps
- I did not verify a current Anthropic structured-outputs page (`build-with-claude/structured-outputs`) in this session; only its link from strict tool use was seen.

## Key Question 4: Step limits (recursion_limit vs in-state counter vs RemainingSteps)

### Takeaway
Use both: an explicit counter (and cost ledger) in state, checked in the conditional edge to route to a graceful END node, plus `recursion_limit` as a hard backstop that should never be hit in normal operation. Catch `GraphRecursionError` only as a last resort.

### Cited Findings
- Default recursion limit: 10,007 super-steps starting in 1.1.4; 10,000 in 1.0.6 to 1.1.3. Override with env `LANGGRAPH_DEFAULT_RECURSION_LIMIT` or a top-level `recursion_limit` config key (not under `configurable`). Exceeding it raises `GraphRecursionError` — [Recursion limit, Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api) [fetched]. Note: a super-step is per node execution in a sequential chain, so one agent->tools cycle is about 2 super-steps. Set the limit to about 2x your max agent turns plus slack.
- Recipe "Access and handle the recursion counter" exists and shows `RemainingSteps` — [fetched link only; page not retrieved, since the recursion-limit page returned 404 for the second attempt].
- The community skill uses a manual iteration counter in state (`state["iterations"] > 10`) as its loop guard and does not mention `recursion_limit` — [davila7 SKILL.md](https://github.com/davila7/claude-code-templates/blob/main/cli-tool/components/skills/ai-research/langgraph/SKILL.md) [fetched; unofficial].

### Inferences
- **Graceful stop:** the agent node should increment `steps` and accumulate cost; the conditional edge should return `"finish"` (a node that writes a `stop_reason="step_limit"` summary and ends) when `steps >= MAX_STEPS` or `cost_usd >= BUDGET`, rather than raising. Do not rely on `GraphRecursionError` for user-facing behavior.
- `RemainingSteps` (a managed value declared as `remaining_steps: RemainingSteps` in the state TypedDict) gives the number of super-steps left before the recursion limit. [training] Use it only as a secondary guard, because it counts super-steps, not agent turns.

### Gaps
- Exact `RemainingSteps` declaration and semantics were not retrieved this session; verify on the "recursion counter" recipe page before using.

## Key Question 5: Anthropic tool-use rules (as of the docs fetched 2026-12-06)

### Takeaway
Forced `tool_choice` (`any`/`tool`) is rejected by several current models, so the loop must be written to work with `auto`. Parallel tool results must come back in one user message with `tool_result` blocks first. Adaptive thinking is on by default on some models and affects forced calls.

### Cited Findings
- Tool definition: `name` (regex `^[a-zA-Z0-9_-]{1,128}$`), `description`, `input_schema`; optional `input_examples`, `cache_control`, `strict`, `defer_loading`, `allowed_callers` — [Define tools](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools) [fetched].
- `tool_choice`: `auto` (default with tools), `any`, `tool` (named), `none` (default without tools) — [Implement tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use) [fetched].
- Forced tool use table: manual extended thinking (`thinking: {type: "enabled"}`) rejects `any`/`tool`. Claude Fable 5.2, Mythos 5.2, **Opus 5.5, Sonnet 5.5**, Fable 5.1, Mythos 5.1 return a 400 for `any`/`tool` ("Forced tool use not supported"). Adaptive thinking does not block forced use; models with thinking on by default (Opus 5, Haiku 5.5) accept it, but a forced call skips the thinking block — [Implement tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/implement-tool-use) [fetched]. Implication: `tool_choice: any` is not safe on Opus 5.5 or Sonnet 5.5; test on Haiku 5.5 and use `auto` in the loop.
- With `any`/`tool`, the response starts with the tool call and has no natural-language preface — same page [fetched].
- Strict tool use + `any` gives a guaranteed call and schema-valid input where supported — same page [fetched].
- stop_reason values and handling — [Handling stop reasons](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons) [fetched]:
  - `end_turn`: use the response.
  - `tool_use`: run tools and return results. Never `pause_turn` for client tools.
  - `pause_turn`: only for server-tool loops hitting the iteration limit (default 10). Resend the assistant content unchanged with the same tools and no user message.
  - `refusal`: arrives as HTTP 200. Read `stop_details`. Haiku 5.5 has no server-side fallback, so retry needs client-side fallback. A `reasoning_extraction` refusal needs a prompt change, not a model fallback.
  - `max_tokens`: if the cut-off response contains an incomplete `tool_use` block, retry with higher `max_tokens`.
  - `model_context_window_exceeded`: treat as truncated.
  - `stop_sequence`: read which one fired.
- Error handling with `is_error`: set `is_error: true` on failed or invalid tool calls; Claude may retry, so cap retries — [Handle tool calls](https://platform.claude.com/docs/en/agents-and-tools/tool-use/handle-tool-calls) [fetched].
- Tool-result content is untrusted: keep webpage/employer-site text inside `tool_result` blocks, not system prompts or user text — same page warning [fetched]. Relevant here because the "read a page on an employer's website" tool returns attacker-influenced text.
- Tool runner: `client.beta.messages.tool_runner(...)` with `@beta_tool`; it loops until a message has no tool use or until `max_iterations` (beta). Inside the loop you may break, read each message, and change state; if you replace messages yourself, the runner drops the assistant/tool-result turn of that iteration. Streaming is supported with `stream=True` — [Tool runner](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-runner) [fetched, first 2 KB and grep of the full page].
- Tool runner fit: it works as a whole-loop replacement, and `max_iterations` is a per-run cap. However, it owns the loop, which conflicts with a LangGraph graph whose routing and persistence live in graph state. **Verdict: not a good fit inside a LangGraph node** if you want per-step checkpointing, human approval between steps, or graph-level routing. It is a fit for a single-node "run one bounded research subtask" pattern. [inference]
- Adaptive thinking and effort: thinking is adaptive (the model decides whether and how much to think). Set effort at `output_config.effort` (levels `low`, `medium`, `high`, `xhigh`, `max`; default `medium` on Opus 5.5 and Haiku 5.5, `high` on most others) — [Steering thinking](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost) [fetched]. Enable with `thinking={"type": "adaptive"}`. Thinking blocks should be passed back unmodified in tool workflows — same page and [Thinking in tool workflows] [fetched in part].
- Max tokens: thinking counts toward `max_tokens`, which is a per-request cap, not a per-turn cap — [Steering thinking](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost) [fetched].
- Pricing check: `usage.output_tokens_details.thinking_tokens` gives the reasoning-token breakdown; `output_tokens` is the billed total — same page [fetched].

### Inferences
- Do not use `tool_choice: {"type":"any"}` as the loop's safety net. Use `auto`, and enforce "must call a tool" in code if needed.
- Forced calls skip thinking, so do not force on steps where you want the model to plan.
- Use `effort` to tune cost per step (e.g., `low` for routing, `medium` for planning), but keep effort fixed per conversation to preserve the cache (see below).

### Gaps
- I did not verify the full tool-use overview page for parallel-tool-use flags (`disable_parallel_tool_use`); the parallel-tool-use page was linked but not fetched.
- Whether Haiku 5.5 supports `tool_choice: any` in practice was inferred from its absence in the rejected list, not tested.

## Key Question 6: Cost control per loop

### Takeaway
Count tokens from every response's `usage`, cache the stable prefix (tools + system) with `cache_control`, and keep thinking configuration and effort constant per conversation so the cache is not invalidated.

### Cited Findings
- Cache hierarchy: prefix order is `tools`, then `system`, then `messages`. Changes at one level invalidate that level and all later ones. Modifying tool definitions invalidates everything; `tool_choice` changes invalidate tools+system? (table: tool choice invalidates tools and system, messages unaffected per the table row shown) — [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) [fetched].
- Enable: explicit `cache_control: {"type":"ephemeral"}` on blocks, or automatic top-level `cache_control` that puts one breakpoint on the last cacheable block (uses one of 4 breakpoint slots; not supported on Bedrock — 400) — same page [fetched].
- Minimum cacheable length: 512 tokens for Haiku 5.5 and Opus/Sonnet 5.5; 1,024 for Sonnet 4.6 and older; 2,048 for Opus 4.7; 4,096 for Opus 4.6/4.5 and Haiku 4.5. Shorter prompts are processed without caching and no error — same page [fetched].
- Pricing multipliers: 5-minute cache write = 1.25x base input; 1-hour write = 2x; cache read = 0.1x (0.05x on Opus 5.5 and Sonnet 5.5 per the table; 0.025x on Fable/Mythos 5.x) — same page [fetched].
- Usage fields: `input_tokens` (after last breakpoint), `cache_creation_input_tokens`, `cache_read_input_tokens`; total input = sum of the three — same page [fetched].
- Cache-busting example from the docs: changing `output_config.effort` from `medium` to `low` between requests caused a cache miss (`cache_creation_input_tokens=3546`, `cache_read=0`). Changing the `thinking` configuration or `budget_tokens` can also invalidate cache breakpoints — [Steering thinking](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost) [fetched].
- Haiku 5.5 is listed with the 512-token minimum — [Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) [fetched].

### Inferences
- Per-loop budget: keep a `cost_usd` ledger in state, updated from each response's `usage` with the model's price table (input, output, cache write, cache read). Stop with the graceful-stop node when the budget is exceeded. Keep the price table in the app's own settings file, not hard-coded, since prices change.
- Keep the system prompt and tool list byte-identical across loop iterations so the cache hits. Put the growing transcript after the last breakpoint.
- With short tool results, the message history grows each step; truncate or summarize old tool results (not the system/tools) to bound input tokens.

### Gaps
- I did not fetch current per-model prices. Use the pricing page before setting budgets.

## Key Question 7: API key handling (constraint)

### Takeaway
Pass the key explicitly from the app's settings to every client. Do not rely on environment defaults.

### Cited Findings
- The Anthropic Python SDK reads `ANTHROPIC_API_KEY` from the environment when `api_key` is not given. Passing `anthropic.Anthropic(api_key=settings_key)` overrides it — [training; not re-verified in this session because the SDK README fetch was not done].
- `langchain_anthropic.ChatAnthropic` defaults its API key from the `ANTHROPIC_API_KEY` environment variable (via a secret-from-env default). I attempted to verify this in `langchain_anthropic/chat_models.py` on GitHub; the URL returned 404, so this is **unverified**. Treat as a risk and confirm before relying on either behavior.
- Project memory for this user says the shell has an unrelated Anthropic key that this app must never use. Therefore the raw SDK client must always receive the app's key explicitly, and the app should fail closed if the settings key is empty rather than fall back to the environment.

### Inferences
- Using the raw SDK with an explicit key is the safest option here. It avoids `ChatAnthropic`'s env default altogether. Consider also passing `base_url` explicitly and verifying no `ANTHROPIC_*` env vars are consumed.

## Community skill (unofficial): davila7/claude-code-templates LangGraph SKILL.md

Unofficial source; I read it via a fetch summary, not the raw file. Findings:
- Uses `ChatOpenAI(model="gpt-4o").bind_tools(tools)` and `langchain_openai` — OpenAI-based; this app must not use it.
- Uses `ToolNode` from `langgraph.prebuilt`, the `add_conditional_edges("agent", should_continue, ["tools", END])` plus `add_edge("tools","agent")` loop shape (consistent with the official routing pattern).
- Loop guard is a manual counter (`state["iterations"] > 10`); no `recursion_limit` mention — OK as a pattern, but it lacks a cost cap and a graceful stop.
- Calculator example uses `eval(expression)` — security risk; do not copy.
- Says "Python 3.9+" — likely outdated for LangGraph 1.x.
- Does not mention `create_react_agent` deprecation or `create_agent`.
- Claims about "LinkedIn, Uber, and 400+ companies" are unverified marketing text; ignore.
- Fetch of the raw SKILL.md via raw.githubusercontent returned 404 for the second URL; the summary above came from the first attempt's page fetch.

## Sketch: recommended bounded loop (hand-written, raw SDK)

Pattern only; verify the exact API against your installed versions. Anthropic message dicts are kept in state; no langchain_core dependency.

```python
from typing import Annotated, Any, TypedDict
from langgraph.graph import StateGraph, START, END
from langgraph.graph.message import add_messages  # not needed if list is managed manually
import anthropic

MAX_STEPS = 8          # agent turns
BUDGET_USD = 0.50      # per run; prices from app settings

class State(TypedDict):
    messages: list[dict[str, Any]]   # Anthropic-format; append in nodes
    steps: int
    cost_usd: float
    stop_reason: str | None

def agent(state: State, *, client: anthropic.Anthropic, system: list, tools: list, model: str) -> dict:
    resp = client.messages.create(
        model=model,
        max_tokens=2048,
        system=system,                      # stable, cache_control on last block
        tools=tools,                        # stable; strict: true where supported
        tool_choice={"type": "auto"},       # NOT "any"/"tool" on Opus/Sonnet 5.5
        messages=state["messages"],
    )
    content = [b.model_dump(exclude_none=True) for b in resp.content]
    u = resp.usage
    cost = price_usd(model, u)               # app-side price table; includes cache rates
    return {
        "messages": state["messages"] + [{"role": "assistant", "content": content}],
        "steps": state["steps"] + 1,
        "cost_usd": state["cost_usd"] + cost,
        "stop_reason": resp.stop_reason,
    }

def tools_node(state: State, *, dispatch) -> dict:
    last = state["messages"][-1]["content"]
    results = []
    for b in last:
        if b["type"] != "tool_use":
            continue
        try:
            out, err = dispatch(b["name"], b["input"]), False
        except Exception as e:               # never let a tool crash the graph
            out, err = f"Error: {e}. Try a different input or stop.", True
        results.append({"type": "tool_result", "tool_use_id": b["id"],
                        "content": str(out), **({"is_error": True} if err else {})})
    # tool_result blocks FIRST, one user message for all tool_use blocks
    return {"messages": state["messages"] + [{"role": "user", "content": results}]}

def finish(state: State) -> dict:
    return {"stop_reason": state["stop_reason"] or "step_or_budget_limit"}

def route_after_agent(state: State) -> str:
    if state["stop_reason"] == "tool_use":
        if state["steps"] >= MAX_STEPS or state["cost_usd"] >= BUDGET_USD:
            return "finish"
        return "tools"
    return "finish"

g = StateGraph(State)
g.add_node("agent", agent)      # bind deps with functools.partial or a closure
g.add_node("tools", tools_node)
g.add_node("finish", finish)
g.add_edge(START, "agent")
g.add_conditional_edges("agent", route_after_agent, ["tools", "finish"])
g.add_edge("tools", "agent")
g.add_edge("finish", END)
app = g.compile()
# app.invoke(init, config={"recursion_limit": 2 * MAX_STEPS + 4})  # backstop
```

Notes on the sketch:
- A `tool_use` stop with no `tool_use` blocks is impossible by contract; if `stop_reason` is `max_tokens` with an incomplete `tool_use`, the sketch finishes, which is the safe choice.
- `pause_turn` is not produced without server tools; the sketch does not handle it. Add handling if server tools (e.g., web search) are ever enabled.
- `refusal` routes to `finish`; add a client-side fallback model only if needed (Haiku 5.5 has no server-side fallback).
- `price_usd` and `dispatch` are app code; `dispatch` should enforce the tool allow-list and per-tool rate limits.
- Keep `thinking`/`effort` fixed per run to preserve the cache; if thinking is enabled, pass thinking blocks back unmodified (the sketch currently does this via `model_dump`).
- Compare: ToolNode would require converting to `AIMessage` and back; the sketch avoids that.

## Cross-cutting gaps (not resolved in this session)
- Official LangGraph "build a ReAct agent from scratch" page not retrieved; re-check the exact snippet.
- `RemainingSteps` declaration and semantics not retrieved.
- `ChatAnthropic` key-from-env behavior not verified from source (GitHub URL 404).
- Per-model prices and the parallel-tool-use page not retrieved.
- LangGraph 1.2.x / langgraph-prebuilt 1.1.x version-specific changes beyond the recursion-limit default were not checked against release notes.
