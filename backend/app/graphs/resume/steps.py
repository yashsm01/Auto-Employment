"""The labels and summaries of the resume agent's steps, as the Agents page shows them."""

from typing import Any

from app.graphs.resume.nodes.render_pdf import DOCX_FAILED
from app.graphs.step_log import StepInfo


def _loaded(update: dict[str, Any]) -> str:
    job = update["job"]
    return f"{job.title} at {job.company}"


def _sections(update: dict[str, Any]) -> str:
    sections = update.get("sections")
    if sections is None:
        return "No sections could be read"
    return f"{len(sections.roles)} roles and {len(sections.skills)} skills"


def _tailored(update: dict[str, Any]) -> str:
    if not update.get("ai_used"):
        return "Wrote a plain cover note, without AI"
    bullets = sum(len(role.bullets) for role in update["tailored"].roles)
    return f"AI tailored {bullets} bullets and wrote the cover note"


def _checked(update: dict[str, Any]) -> str:
    if not update:
        return "Nothing tailored, so nothing to check"
    changes = update.get("fact_changes", 0)
    unavailable = update.get("ai_check_unavailable", False)
    if changes == 0:
        if unavailable:
            return "AI check unavailable; automatic checks found nothing to change"
        return "No unsupported changes found"
    found = f"{changes} unsupported change{'' if changes == 1 else 's'}"
    if unavailable:
        return f"AI check unavailable; automatic checks reverted or removed {found}"
    return f"Reverted or removed {found}"


def _pdf(update: dict[str, Any]) -> str:
    return "PDF made, Word file failed" if DOCX_FAILED in update["notes"] else "PDF made"


def _saved(update: dict[str, Any]) -> str:
    return "Saved, and the job is ready to review" if update.get("resume_id") else "Saved"


STEPS: dict[str, StepInfo] = {
    "load_application": StepInfo("Load the job and your base CV", "step", _loaded),
    "prepare_sections": StepInfo("Read the sections of your CV", "step", _sections),
    "tailor": StepInfo("AI tailors your CV and writes the cover note", "step", _tailored),
    "check_facts": StepInfo(
        "Fact check: remove anything that is not in your real CV", "check", _checked
    ),
    "render_pdf": StepInfo("Make the PDF", "step", _pdf),
    "save_resume": StepInfo("Save and move the job to ready", "step", _saved),
}


def summarise(state: dict[str, Any]) -> dict[str, Any]:
    resume_id = state.get("resume_id")
    return {
        "resume_id": str(resume_id) if resume_id else None,
        "ai_used": state.get("ai_used", False),
        "notes": state.get("notes", []),
    }
