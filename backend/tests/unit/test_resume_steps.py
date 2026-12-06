from app.graphs.resume.steps import STEPS

CHECK = STEPS["check_facts"].summary


def test_nothing_to_check_when_nothing_was_tailored():
    assert CHECK({}) == "Nothing tailored, so nothing to check"


def test_no_unsupported_changes_found():
    update = {"fact_changes": 0, "ai_check_unavailable": False}

    assert CHECK(update) == "No unsupported changes found"


def test_ai_check_unavailable_and_nothing_to_change():
    update = {"fact_changes": 0, "ai_check_unavailable": True}

    assert CHECK(update) == "AI check unavailable; automatic checks found nothing to change"


def test_ai_check_unavailable_with_changes_made_by_the_automatic_checks():
    update = {"fact_changes": 2, "ai_check_unavailable": True}

    assert CHECK(update) == (
        "AI check unavailable; automatic checks reverted or removed 2 unsupported changes"
    )


def test_one_change_is_reverted_or_removed():
    update = {"fact_changes": 1, "ai_check_unavailable": False}

    assert CHECK(update) == "Reverted or removed 1 unsupported change"


def test_several_changes_are_reverted_or_removed():
    update = {"fact_changes": 3, "ai_check_unavailable": False}

    assert CHECK(update) == "Reverted or removed 3 unsupported changes"
