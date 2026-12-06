from langgraph.graph import END, START, StateGraph

from app.graphs.resume.deps import ResumeDeps
from app.graphs.step_log import logged_step

from .nodes import check_facts, load_application, prepare_sections, render_pdf, save_resume, tailor
from .state import ResumeState
from .steps import STEPS

NODES = {
    "load_application": load_application.run,
    "prepare_sections": prepare_sections.run,
    "tailor": tailor.run,
    "check_facts": check_facts.run,
    "render_pdf": render_pdf.run,
    "save_resume": save_resume.run,
}


def build(checkpointer=None):
    g = StateGraph(ResumeState, context_schema=ResumeDeps)
    for name, fn in NODES.items():
        g.add_node(name, logged_step(name, fn, STEPS[name]))

    g.add_edge(START, "load_application")
    g.add_edge("load_application", "prepare_sections")
    g.add_edge("prepare_sections", "tailor")
    g.add_edge("tailor", "check_facts")
    g.add_edge("check_facts", "render_pdf")
    g.add_edge("render_pdf", "save_resume")
    g.add_edge("save_resume", END)
    return g.compile(checkpointer=checkpointer)
