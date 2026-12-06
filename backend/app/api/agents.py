from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Query

from app.core.deps import ConnDep, SettingsDep
from app.graphs import agent_runner, catalog
from app.schemas.agents import (
    AgentCard,
    AgentRun,
    AgentStep,
    AgentsView,
    StepPlan,
    Timetable,
)
from app.services import agent_service

router = APIRouter(prefix="/agents", tags=["agents"])


@router.get("")
def agents_page(conn: ConnDep, settings: SettingsDep) -> AgentsView:
    names = [name for name, _ in catalog.PAGE_AGENTS]
    runs = agent_service.latest_runs(conn, names)
    cards = []
    for name, label in catalog.PAGE_AGENTS:
        run = runs.get(name)
        cards.append(
            AgentCard(
                name=name,
                label=label,
                steps=[
                    StepPlan(node=node, label=info.label, kind=info.kind)
                    for node, info in catalog.steps_of(name).items()
                ],
                latest_run=_agent_run(run) if run else None,
            )
        )
    timetable = Timetable(
        search_hour=settings.daily_search_hour, scheduler_on=settings.scheduler_enabled
    )
    return AgentsView(timetable=timetable, agents=cards)


@router.get("/runs/{run_id}/steps")
def list_steps(
    run_id: UUID,
    conn: ConnDep,
    after: Annotated[int, Query(ge=0)] = 0,
) -> list[AgentStep]:
    graph, rows = agent_service.steps_since(conn, run_id, after)
    return [_agent_step(graph, row) for row in rows]


def _agent_run(run: dict[str, Any]) -> AgentRun:
    return AgentRun(
        id=run["id"],
        status=run["status"],
        started_at=run["started_at"],
        finished_at=run["finished_at"],
        summary=catalog.run_summary(run["graph"], run["status"], run["output"]),
        error=run["error"],
        job=_job_label(run["job_title"], run["company"]),
        resumed=_resumed(run["output"]),
        steps=[_agent_step(run["graph"], row) for row in run["steps"]],
    )


def _resumed(output: Any) -> bool:
    """True when the run carried on from saved progress instead of starting again."""
    return isinstance(output, dict) and output.get("resumed") is True


def _job_label(title: str | None, company: str | None) -> str | None:
    if not title:
        return None
    return f"{title} at {company}" if company else title


def _agent_step(graph: str, row: dict[str, Any]) -> AgentStep:
    info = agent_runner.step_info(graph, row["node"])
    return AgentStep(
        id=row["id"],
        node=row["node"],
        label=info.label if info else row["node"],
        kind=info.kind if info else "step",
        status=row["status"],
        summary=row["summary"],
        error=row["error"],
        started_at=row["started_at"],
        finished_at=row["finished_at"],
    )
