from app.graphs.catalog import PAGE_AGENTS, run_summary, steps_of
from app.graphs.resume import steps as resume_steps


def test_the_page_lists_the_five_agents_in_order():
    assert [name for name, _ in PAGE_AGENTS] == ["lead", "resume", "outreach", "follow_up", "prep"]
    assert [label for _, label in PAGE_AGENTS] == [
        "Job Finder",
        "Resume",
        "Outreach",
        "Follow-up",
        "Prep",
    ]


def test_steps_come_from_the_agent_or_are_empty():
    assert steps_of("resume") is resume_steps.STEPS
    assert steps_of("lead") == {}


def test_lead_summary_counts_jobs_and_failed_sources():
    output = {"new_jobs": 4, "shortlisted": 2, "errors": [], "sources": []}
    assert run_summary("lead", "ok", output) == "4 new jobs, 2 shortlisted"

    output["sources"] = [{"source": "Trade Me", "status": "error"}]
    assert run_summary("lead", "ok", output) == "4 new jobs, 2 shortlisted, 1 source failed"

    output["sources"] = [
        {"source": "Trade Me", "status": "error"},
        {"source": "Seek", "status": "error"},
    ]
    assert run_summary("lead", "ok", output) == "4 new jobs, 2 shortlisted, 2 sources failed"


def test_lead_summary_counts_only_failed_sources_not_other_errors():
    output = {
        "new_jobs": 4,
        "shortlisted": 2,
        "errors": ["scoring: timeout", "enrich: HTTP 500"],
        "sources": [{"status": "ok"}, {"status": "ok"}],
    }
    assert run_summary("lead", "ok", output) == "4 new jobs, 2 shortlisted"

    output["sources"] = [{"status": "ok"}, {"status": "error"}, {"status": "error"}]
    assert run_summary("lead", "ok", output) == "4 new jobs, 2 shortlisted, 2 sources failed"


def test_lead_summary_ignores_a_sources_value_that_is_not_a_list():
    assert run_summary("lead", "ok", {"errors": ["x"], "sources": "trademe"}) == (
        "0 new jobs, 0 shortlisted"
    )


def test_lead_summary_is_singular_for_one_and_counts_missing_keys_as_zero():
    assert run_summary("lead", "ok", {"new_jobs": 1, "shortlisted": 1}) == (
        "1 new job, 1 shortlisted"
    )
    assert run_summary("lead", "ok", {}) == "0 new jobs, 0 shortlisted"


def test_resume_and_prep_summaries():
    assert run_summary("resume", "ok", {"resume_id": "x"}) == "CV saved and ready to review"
    assert run_summary("resume", "ok", {}) == "Finished"
    assert run_summary("prep", "ok", {"facts": 1}) == "1 fact found"
    assert run_summary("prep", "ok", {"facts": 3}) == "3 facts found"


def test_only_finished_runs_get_a_summary():
    assert run_summary("lead", "running", {"new_jobs": 1, "shortlisted": 1}) is None
    assert run_summary("lead", "error", {"new_jobs": 1, "shortlisted": 1}) is None
