from langgraph.runtime import Runtime

from app.core.errors import ProviderError
from app.graphs.resume.deps import ResumeDeps
from app.graphs.resume.state import ResumeState
from app.repositories import skills_repo
from app.services import resume_build_service, tailoring_service

AI_UNAVAILABLE = "The AI fact check was unavailable, so only the automatic checks ran."


def run(state: ResumeState, runtime: Runtime[ResumeDeps]) -> ResumeState:
    tailored, sections = state["tailored"], state["sections"]
    if tailored is None or sections is None:
        return {}

    source = tailoring_service.source_text(state["raw_text"], sections)
    # A declined skill is only allowed when the master CV shows it. Uploaded text does not count.
    declared = tailoring_service.master_text(sections)
    declined = skills_repo.declined_names(runtime.context.conn, state["profile_id"])
    tailored, notes = tailoring_service.check_facts(
        sections, source, tailored, declined, declared
    )
    ai_unavailable = False
    check_chain = runtime.context.check_chain
    if check_chain is not None:
        try:
            result = check_chain.run(
                sections, tailored, state["facts"], state["job"], state.get("ai_contact")
            )
        except ProviderError:
            ai_unavailable = True
        else:
            tailored, ai_notes = tailoring_service.apply_ai_check(sections, tailored, result)
            notes.extend(ai_notes)

    # The AI check may rewrite the cover note, so the declined skills are removed again.
    cover, declined_notes = tailoring_service.drop_declined_sentences(
        tailored.cover_note, declined, declared
    )
    notes = list(dict.fromkeys([*notes, *declined_notes]))
    # Each note is one reverted or removed change. The unavailable note is not a change.
    fact_changes = len(notes)
    if ai_unavailable:
        notes.append(AI_UNAVAILABLE)
    tailored = tailored.model_copy(update={"cover_note": cover})

    # The checks above only ever see the body. The greeting and sign-off are added last.
    body = tailored.cover_note or resume_build_service.plain_cover_body(state["job"])
    note = tailoring_service.frame_cover_note(body, state["contact"].name)
    tailored = tailored.model_copy(update={"cover_note": note})
    return {
        "tailored": tailored,
        "cover_note": note,
        "notes": notes,
        "fact_changes": fact_changes,
        "ai_check_unavailable": ai_unavailable,
    }
