from uuid import UUID

import pytest
from langgraph.graph import END, START, StateGraph

from app.graphs.resume.state import ResumeState
from app.schemas.job import JobDraft
from app.schemas.tailoring import BaseSections, Bullet, ContactDetails, RoleSection, TailoredResume
from tests.factories import make_job

pytestmark = pytest.mark.postgres


def _full_state() -> ResumeState:
    sections = BaseSections(
        headline="Data Engineer",
        summary="Builds pipelines.",
        roles=[
            RoleSection(
                title="Data Engineer",
                employer="Example Retail Ltd",
                location="Auckland",
                dates="2022 - 2024",
                bullets=[Bullet(id="r0b0", text="Built data pipelines with Python.")],
            )
        ],
        skills=["Python", "SQL"],
    )
    return ResumeState(
        application_id="app-1",
        profile_id="profile-1",
        company_id=UUID("11111111-1111-4111-8111-111111111111"),
        job=make_job(),
        base_resume_id=UUID("22222222-2222-4222-8222-222222222222"),
        raw_text="Sample Person\nData Engineer",
        cached_sections={"roles": 1},
        template="classic",
        contact=ContactDetails(name="Sample Person", email="sample@example.invalid"),
        ai_contact=ContactDetails(name="[name]", email="[email]"),
        facts=["Built pipelines for 3 teams."],
        sections=sections,
        tailored=TailoredResume(**sections.model_dump(), cover_note="Kia ora."),
        cover_note="Kia ora.",
        notes=["Kept the employer name."],
        fact_changes=1,
        ai_check_unavailable=True,
        ai_used=True,
        pdf_path="/tmp/resume.pdf",
        resume_id=UUID("33333333-3333-4333-8333-333333333333"),
    )


def test_the_round_trip_state_covers_every_resume_state_key():
    assert set(_full_state()) == set(ResumeState.__annotations__)


def test_a_full_resume_state_round_trips(saver):
    state = _full_state()
    graph = StateGraph(ResumeState)
    graph.add_node("fill", lambda _: state)
    graph.add_edge(START, "fill")
    graph.add_edge("fill", END)
    compiled = graph.compile(checkpointer=saver)
    config = {"configurable": {"thread_id": "t:roundtrip"}}

    compiled.invoke({"application_id": "app-1"}, config)

    values = compiled.get_state(config).values
    assert values == state
    assert isinstance(values["job"], JobDraft)
    assert isinstance(values["resume_id"], UUID)
