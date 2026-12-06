from langgraph.runtime import Runtime

from app.graphs.resume.deps import ResumeDeps
from app.graphs.resume.state import ResumeState
from app.services import resume_build_service


def run(state: ResumeState, runtime: Runtime[ResumeDeps]) -> ResumeState:
    context = resume_build_service.load_context(runtime.context.conn, state["application_id"])
    return {**context, "notes": []}
