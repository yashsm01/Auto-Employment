# Architecture

## Layers

Arrows point down only. A lower layer never imports a higher one.

```mermaid
flowchart TB
    FE[frontend · React] -->|HTTP JSON| API[api/ · FastAPI routers]
    SCH[workers/ · scheduler] --> RUN[graphs/runner.py]
    API --> SVC[services/]
    API --> RUN
    RUN --> G[graphs/ · graph.py wires nodes]
    G --> N[graphs/*/nodes/ · one step each]
    N --> SVC
    N --> CH[chains/ · LLM prompt + parser]
    CH --> LLM[providers/llm/]
    SVC --> REPO[repositories/ · DB only]
    SVC --> PROV[providers/ · external APIs only]
    REPO --> DB[(Supabase Postgres)]
```

| Layer | Responsibility |
|---|---|
| `api/` | Validate input, call a service, return a schema |
| `graphs/` | Pipeline steps. `graph.py` holds wiring only |
| `services/` | Business rules. May call a chain that is passed in, and choose which sources to use |
| `chains/` | Model calls and scoring methods, each with a free fallback where possible |
| `repositories/` | Database reads and writes only |
| `providers/` | External APIs only |
| `schemas/`, `core/` | Shared shapes and plumbing, no business logic |

## LangGraph rules

- `graph.py` contains only `StateGraph`, `add_node`, `add_edge` and `compile`.
- Each node is one file in `nodes/`, with a `run` function.
- Branch decisions live in `routes.py`.
- Agents on `run_agent` get deps from `runtime.context`. Lead and prep still use `config["configurable"]["deps"]` until part 3 of the agents plan.
- `agent_runner.run_agent` or `runner.run_graph` are the only ways to run a graph.
- Each step commits its own work, and a failed run keeps its finished steps. Only `run_graph` (lead and prep) still wraps the whole run in one transaction.
- `workers/lead_job.py` builds a run's dependencies for both the Run button and the daily schedule.

## Debugging a failed search

1. Query the newest row: `select status, failed_node, error, output from graph_runs order by started_at desc limit 1;`
2. `failed_node` names the file to open in `graphs/lead/nodes/`.
3. A failed lead run keeps no partial data, so it is safe to run again. A failed resume run keeps its finished steps and carries on from the failed one.
4. Source failures such as `trademe: HTTP 401` appear in `output.errors` and do not fail the run.
5. `output.ai_scored` and `output.keyword_scored` show whether AI scoring ran or fell back.

## Debugging a resume agent run

1. Query the newest resume run: `select id, status, error, failed_node, output from graph_runs where graph = 'resume' order by started_at desc limit 1;`
2. List its steps in order: `select node, status, summary, error from agent_steps where run_id = '<id>' order by id;`
3. A run marked `Abandoned: run did not finish` was cut off. The next queue run carries on from its saved progress, without tailoring again. If the run began before the last CV change (choosing a CV or uploading one), it starts fresh instead.
