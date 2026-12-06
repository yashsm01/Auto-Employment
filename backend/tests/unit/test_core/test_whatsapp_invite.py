import time

import pytest

from app.core.whatsapp_invite import _mobiles, invited_numbers, nz_mobile


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("021 555 0101", "+64215550101"),
        ("022-555-0102", "+64225550102"),
        ("+64 27 555 0103", "+64275550103"),
        ("64 28 555 0104", "+64285550104"),
        ("(021) 555 0101", "+64215550101"),
        ("+64 (0)21 555 0101", "+64215550101"),
        ("020 555 0105", "+64205550105"),
        ("029 555 0106", "+64295550106"),
    ],
)
def test_nz_mobiles_become_plus_64(raw, expected):
    assert nz_mobile(raw) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "03 688 1234",       # landline
        "+64 3 688 1234",    # landline, international
        "0800 123 456",      # freephone
        "09 555 0101",       # Auckland landline
        "+61 2 5555 0101",   # Australia
        "21 555 0101",       # no trunk prefix, not a national form
        "021 555 01",        # too short
        "",
        None,
    ],
)
def test_landlines_and_other_numbers_are_not_mobiles(raw):
    assert nz_mobile(raw) is None


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("WhatsApp your CV to 021 555 0101", ["+64215550101"]),
        ("Text or WhatsApp 022-555-0102 to apply", ["+64225550102"]),
        ("txt your resume to +64 27 555 0103", ["+64275550103"]),
        ("Send your CV by SMS to 021 555 0101 to apply", ["+64215550101"]),
        ("Apply by WhatsApp: 021 555 0101.", ["+64215550101"]),
        ("WHATSAPP YOUR CV TO 021 555 0101", ["+64215550101"]),
        ("Text 021 555 0101 with your résumé to apply", ["+64215550101"]),
    ],
)
def test_an_invitation_sentence_finds_the_mobile(text, expected):
    assert invited_numbers(text) == expected


@pytest.mark.parametrize(
    "text",
    [
        "Call us on 021 555 0101",                              # number alone
        "WhatsApp your CV to 03 688 1234",                      # landline in an invitation
        "Text or WhatsApp 0800 123 456 to apply",               # freephone
        "WhatsApp us about our latest news at 021 555 0101",    # no apply/CV word
        "Our context and contact page: 021 555 0101 to apply",  # "text" only inside a word
        "",
    ],
)
def test_text_without_an_invitation_finds_nothing(text):
    assert invited_numbers(text) == []


def test_a_landline_and_a_mobile_in_one_invitation_keeps_only_the_mobile():
    text = "Text 021 555 0101 or call 03 688 1234 to apply"

    assert invited_numbers(text) == ["+64215550101"]


def test_the_same_number_twice_is_returned_once_and_in_order():
    text = (
        "WhatsApp your CV to 022 555 0102. Text 021 555 0101 to apply. "
        "Send your CV on WhatsApp to 022 555 0102 today."
    )

    assert invited_numbers(text) == ["+64225550102", "+64215550101"]


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Send your CV to jobs@firm.co.nz or text 021 555 0101", ["+64215550101"]),
        ("Text 021.555.0101 to apply with your CV", ["+64215550101"]),
        ("WhatsApp your CV to 021 555 0101 7 days a week", ["+64215550101"]),
        ("Text 021 555 0101 24/7 to apply", ["+64215550101"]),
        ("WhatsApp your CV to 021 555 0101 03 688 1234", ["+64215550101"]),
        ("Whats App your CV to 021 555 0101", ["+64215550101"]),
        ("Text or WhatsApp 022 555 0102 to apply", ["+64225550102"]),
        ("Text 021 555 0101 or 022 555 0102 to apply", ["+64215550101", "+64225550102"]),
    ],
)
def test_invitations_keep_the_right_number(text, expected):
    assert invited_numbers(text) == expected


def test_a_channel_word_far_from_a_flattened_page_number_is_not_an_invitation():
    text = (
        "Careers Apply now Contact Call us 021 555 0101 Follow us Facebook Instagram "
        "LinkedIn Twitter WhatsApp"
    )

    assert invited_numbers(text) == []


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Text your CV and cover letter to 021 555 0101", ["+64215550101"]),
        ("Text 021 555 010 12 to apply with your CV", ["+642155501012"]),
        ("Text 027 123 456 78 to apply with your CV", ["+642712345678"]),
    ],
)
def test_a_number_written_in_groups_comes_back_whole(text, expected):
    assert invited_numbers(text) == expected


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Send your CV today. WhatsApp 021 555 0101", ["+64215550101"]),
        ("Send your CV to jobs@firm.co.nz. Text 021 555 0101", ["+64215550101"]),
        ("Send your CV to Dr. Smith or text 021 555 0101", ["+64215550101"]),
    ],
)
def test_an_invitation_whose_words_straddle_a_sentence_dot_is_found(text, expected):
    assert invited_numbers(text) == expected


def test_an_apply_now_sentence_followed_by_a_whatsapp_number_is_an_invitation():
    assert invited_numbers("Apply now. WhatsApp 021 555 0101.") == ["+64215550101"]


@pytest.mark.parametrize(
    "text",
    [
        "Phone 021 555 0101. Apply online. Follow us on WhatsApp",
        "Find us on WhatsApp. Apply online. Ph 021 555 0101",
        "Join our WhatsApp group. Apply by CV to 021 555 0101",
    ],
)
def test_a_social_link_to_whatsapp_is_not_an_invitation(text):
    assert invited_numbers(text) == []


@pytest.mark.parametrize(
    "text",
    [
        "Message us on WhatsApp 021 555 0101 with your CV",
        "Please message us on WhatsApp your CV to 021 555 0101",
    ],
)
def test_an_invitation_to_message_us_on_whatsapp_is_found(text):
    assert invited_numbers(text) == ["+64215550101"]


def test_a_long_run_of_digit_groups_is_scanned_quickly():
    run = "1 " * 2000

    started = time.perf_counter()
    found = list(_mobiles(run))
    elapsed = time.perf_counter() - started

    assert found == []
    assert elapsed < 1.0


def test_a_long_run_of_digit_groups_finishes_the_invitation_scan_quickly():
    started = time.perf_counter()
    found = invited_numbers("1 " * 2000)
    elapsed = time.perf_counter() - started

    assert found == []
    assert elapsed < 1.0


@pytest.mark.parametrize(
    "text",
    [
        "Phone 021 555 0101. Our website uses text and cookies. "
        "We only read CVs from our careers form.",
        "Call or text 021 555 0101 to talk about the role. Apply on Seek.",
        "Send your CV to hr@acme.co.nz. Reception is open. "
        "Text 021 555 0101 if you have a question.",
        "Please do not WhatsApp or text 021 555 0101. "
        "Apply by email to jobs@acme.co.nz with your CV.",
        "Please don't text 021 555 0101 to apply with your CV.",
        "Please dont text 021 555 0101 to apply with your CV.",
        "Please don\u2019t WhatsApp 021 555 0101. Apply with your CV.",
        "We cannot read texts from 021 555 0101 about your CV.",
        "Text 021 555 0101\nSend your CV by email instead.",
        "Home Apply Contact Careers Call or text 021 555 0101 Terms "
        + "Privacy Cookies Sitemap " * 15,
        "WhatsApp your CV to 021 555 0101 " + "and our team reads every message " * 8,
    ],
)
def test_a_footer_refusal_or_flattened_text_is_not_an_invitation(text):
    assert invited_numbers(text) == []


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("WhatsApp your CV to 021 555 0101.", ["+64215550101"]),
        ("Send your CV today. WhatsApp 021 555 0101.", ["+64215550101"]),
        ("Message us on WhatsApp 021 555 0101 with your CV", ["+64215550101"]),
        ("Apply with your CV, e.g. by text to 021 555 0101.", ["+64215550101"]),
    ],
)
def test_the_positive_invitations_stay_invited_under_the_sentence_rule(text, expected):
    assert invited_numbers(text) == expected
