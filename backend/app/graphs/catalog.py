"""The Agents page's agent order, friendly names, step lists and one-line run summaries."""

from typing import Any

from app.graphs import agent_runner
from app.graphs.step_log import StepInfo

PAGE_AGENTS: tuple[tuple[str, str], ...] = (
    ("lead", "Job Finder"),
    ("resume", "Resume"),
    ("outreach", "Outreach"),
    ("follow_up", "Follow-up"),
    ("prep", "Prep"),
)


def steps_of(name: str) -> dict[str, StepInfo]:
    """The steps of an agent that runs with saved progress, or none for the others."""
    agent = agent_runner.AGENTS.get(name)
    return agent.steps if agent else {}


def run_summary(graph: str, status: str, output: dict[str, Any]) -> str | None:
    """One line saying what a finished run did. None while it runs or if it failed."""
    if status != "ok":
        return None
    if graph == "lead":
        return _lead_summary(output)
    if graph == "resume":
        return "CV saved and ready to review" if output.get("resume_id") else "Finished"
    if graph == "prep":
        return f"{_count(output.get('facts', 0), 'fact')} found"
    return "Finished"


def _lead_summary(output: dict[str, Any]) -> str:
    line = (
        f"{_count(output.get('new_jobs', 0), 'new job')}, "
        f"{output.get('shortlisted', 0)} shortlisted"
    )
    failed = _failed_sources(output)
    if failed:
        line += f", {_count(failed, 'source')} failed"
    return line


def _failed_sources(output: dict[str, Any]) -> int:
    """How many sources failed. Scoring, enrichment and prefilter errors are not sources."""
    sources = output.get("sources")
    if not isinstance(sources, list):
        return 0
    return sum(
        1 for source in sources if isinstance(source, dict) and source.get("status") == "error"
    )


def _count(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"
