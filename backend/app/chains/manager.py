from collections.abc import Sequence
from dataclasses import dataclass

from app.chains.business_types_chain import BusinessTypesChain
from app.chains.prep_chains import ExploreChain, ExtractChain, PlanChain, WriteChain
from app.chains.recruiter_chain import RecruiterChain
from app.chains.resume_profile_chain import ResumeChain, ResumeProfileChain
from app.chains.resume_sections_chain import ResumeSectionsChain
from app.chains.score_chain import (
    FallbackScoreChain,
    KeywordScoreChain,
    LLMScoreChain,
    ScoreChain,
)
from app.chains.speculative_chain import SpeculativeChain
from app.chains.tailor_chain import FactCheckChain, TailorChain
from app.core.config import Settings
from app.providers.llm.factory import build_claude
from app.schemas.feedback import Decision


def get_resume_chain(settings: Settings) -> ResumeChain | None:
    """The AI resume reader, or None when no Claude key is configured."""
    llm = build_claude(settings, settings.resume_model, effort="medium")
    return ResumeProfileChain(llm) if llm else None


def get_recruiter_chain(settings: Settings) -> RecruiterChain | None:
    """The AI check for named hiring contacts, or None when no Claude key is configured."""
    llm = build_claude(settings, settings.scoring_model, effort="low")
    return RecruiterChain(llm) if llm else None


def get_chain(
    name: str, settings: Settings | None = None, decisions: Sequence[Decision] = ()
) -> ScoreChain:
    """Build a chain. Without a Claude key, scoring is free keyword matching."""
    if name != "score":
        raise ValueError(f"Unknown chain: {name}")
    llm = build_claude(settings, settings.scoring_model, effort="low") if settings else None
    if llm is None:
        return KeywordScoreChain()
    return FallbackScoreChain(
        LLMScoreChain(llm, decisions), KeywordScoreChain(), llm, settings.max_ai_scores_per_run
    )


def get_tailoring_chains(
    settings: Settings,
) -> tuple[ResumeSectionsChain | None, TailorChain | None, FactCheckChain | None]:
    """Chains for tailoring. All None without a Claude key."""
    sections_llm = build_claude(settings, settings.resume_model, effort="medium")
    tailor_llm = build_claude(settings, settings.tailor_model, effort="medium")
    check_llm = build_claude(settings, settings.scoring_model, effort="low")
    return (
        ResumeSectionsChain(sections_llm) if sections_llm else None,
        TailorChain(tailor_llm) if tailor_llm else None,
        FactCheckChain(check_llm) if check_llm else None,
    )


@dataclass
class PrepChains:
    plan: PlanChain
    extract: ExtractChain
    explore: ExploreChain
    write: WriteChain


def get_prep_chains(settings: Settings) -> PrepChains | None:
    """Chains for deep search, or None without a Claude key."""
    small = build_claude(settings, settings.prep_model, effort="low")
    writer = build_claude(settings, settings.prep_write_model, effort="medium")
    if small is None or writer is None:
        return None
    return PrepChains(
        plan=PlanChain(small, settings.prep_model),
        extract=ExtractChain(small, settings.prep_model),
        explore=ExploreChain(small, settings.prep_model),
        write=WriteChain(writer, settings.prep_write_model),
    )


def get_speculative_chain(settings: Settings) -> SpeculativeChain | None:
    """The AI cover note for Google Maps outreach, or None without a Claude key."""
    llm = build_claude(settings, settings.tailor_model, effort="medium")
    return SpeculativeChain(llm) if llm else None


def get_business_types_chain(settings: Settings) -> BusinessTypesChain | None:
    """The AI suggestion of business types from the resume, or None without a Claude key."""
    llm = build_claude(settings, settings.scoring_model, effort="low")
    return BusinessTypesChain(llm) if llm else None
