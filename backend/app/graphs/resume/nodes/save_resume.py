from pathlib import Path

from langgraph.runtime import Runtime

from app.graphs.resume.deps import ResumeDeps
from app.graphs.resume.state import ResumeState
from app.repositories import applications_repo
from app.services import resume_build_service


def run(state: ResumeState, runtime: Runtime[ResumeDeps]) -> ResumeState:
    conn = runtime.context.conn
    # A run that saved and then stopped before its step was recorded must not save a second copy.
    saved = applications_repo.resume_state(conn, state["application_id"])
    if saved and saved["status"] != "tailoring" and saved["resume_id"]:
        return {"resume_id": saved["resume_id"]}
    resume_id = resume_build_service.save(conn, state, Path(state["pdf_path"]))
    return {"resume_id": resume_id}
