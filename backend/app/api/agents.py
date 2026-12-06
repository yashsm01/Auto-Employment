from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query

from app.core.deps import ConnDep
from app.graphs import agent_runner
from app.schemas.agents import AgentStep
from app.services import agent_service

router = APIRouter(prefix="/agents", tags=["agents"])


@router.get("/runs/{run_id}/steps")
def list_steps(
    run_id: UUID,
    conn: ConnDep,
    after: Annotated[int, Query(ge=0)] = 0,
) -> list[AgentStep]:
    graph, rows = agent_service.steps_since(conn, run_id, after)
    steps = []
    for row in rows:
        info = agent_runner.step_info(graph, row["node"])
        steps.append(
            AgentStep(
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
        )
    return steps
