from langgraph.runtime import Runtime

from app.graphs.resume.deps import ResumeDeps
from app.graphs.resume.state import ResumeState
from app.services import resume_build_service


def run(state: ResumeState, runtime: Runtime[ResumeDeps]) -> ResumeState:
    deps = runtime.context
    sections = resume_build_service.ensure_sections(
        deps.conn,
        state["base_resume_id"],
        state["cached_sections"],
        state["raw_text"],
        deps.sections_chain,
        state["contact"],
    )
    # Tailoring uses sections only with roles; a roles-less read still shows in the builder.
    return {"sections": resume_build_service.with_roles(sections)}
