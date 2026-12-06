"""WhatsApp or text invitations: an NZ mobile that an advert or employer page asks applicants to
message by WhatsApp or text, with a word about applying nearby.

An invitation is, all in one sentence, an NZ mobile and a channel word (WhatsApp, whats app, text,
txt, SMS) within CHANNEL_WINDOW characters of it, with no negation (not, no, never, don't, do not,
cannot, can't, won't) earlier in that sentence before the channel word. Its applying word (apply,
application, CV, résumé) must lie within APPLY_WINDOW characters of the channel word, in the same
sentence or the one before. A sentence is cut at . ! or ? followed by a space or the end of the
text, and at a line break; "e.g." and "i.e." do not cut it. A sentence longer than MAX_SENTENCE
characters is never an invitation, which keeps flattened page text from matching. A number alone
is never an invitation.
"""

import re
from bisect import bisect_right
from collections.abc import Iterator

_CHANNEL = re.compile(
    r"\b(?:whatsapp|whats\s?app|txt|sms|text(?:ing|s)?)\b", re.IGNORECASE
)
_APPLY = re.compile(
    r"\b(?:apply|applying|applications?|cvs?|r[eé]sum[eé]s?)\b", re.IGNORECASE
)
# A phone-like run: digits with at most two spaces, dashes, dots or brackets between them.
_NUMBER = re.compile(r"\+?\(?\d(?:[\s().-]{0,2}\d)*")
_DIGITS = re.compile(r"\d+")
# A channel word inside a social-media phrase ("follow us on WhatsApp", "join our WhatsApp group")
# is a link to a profile or group, not an invitation to apply.
_SOCIAL_BEFORE = re.compile(
    r"\b(?:follow|find|like|join)\s+(?:us|our)\s+(?:on\s+)?$", re.IGNORECASE
)
_SOCIAL_AFTER = re.compile(r"\s+(?:group|channel)\b", re.IGNORECASE)
# A negation word, which rules out a channel word that comes after it in the same sentence.
_NEGATION = re.compile(
    r"\b(?:not|no|never|don['’]?t|do\s+not|cannot|can['’]?t|won['’]?t)\b",
    re.IGNORECASE,
)
# A sentence ends at . ! or ? followed by whitespace or the end of the text, or at a line break.
# The dot in "e.g." or "i.e." does not end one.
_SENTENCE_END = re.compile(r"(?<!\be\.g)(?<!\bi\.e)[.!?](?=\s|$)|\r?\n", re.IGNORECASE)
# NZ mobile prefixes 020, 021, 022, 027, 028 and 029: 8 to 10 digits after the 0.
_MOBILE = re.compile(r"\+642[012789]\d{6,8}")
# How close (in characters, between the two) a channel word and the NZ mobile must be.
CHANNEL_WINDOW = 40
# How close (in characters, between the two) a channel word and an applying word must be.
APPLY_WINDOW = 60
# The most digits a NZ mobile can be written with, including the 64 or the 0 trunk prefix.
MAX_DIGITS = 12
# A sentence longer than this is flattened page text, never an invitation.
MAX_SENTENCE = 250


def nz_mobile(text: str | None) -> str | None:
    """The number in +64 form when the text holds an NZ mobile, else None."""
    digits = re.sub(r"\D", "", text or "")
    if digits.startswith("64"):
        national = digits[2:]
        national = national[1:] if national.startswith("0") else national
    elif digits.startswith("0"):
        national = digits[1:]
    else:
        return None
    number = f"+64{national}"
    return number if _MOBILE.fullmatch(number) else None


def _mobiles(run: str) -> Iterator[tuple[str, int, int]]:
    """The NZ mobiles in one phone-like run, as (number, start, end) offsets in the run.

    Each mobile is the longest run of digit groups that is valid. A lone digit group after the
    first (such as the "7" in "021 555 0101 7 days") is never taken in, because a national
    number is written in groups of two or more, apart from the "0" trunk prefix. A following
    number in the same run is found next.
    """
    groups = [(m.start(), m.end()) for m in _DIGITS.finditer(run)]
    start = 0
    while start < len(groups):
        # A NZ mobile has at most 12 digits, so a candidate never grows past that.
        limit, digits = start, 0
        while limit < len(groups):
            digits += groups[limit][1] - groups[limit][0]
            if digits > MAX_DIGITS:
                break
            limit += 1
        for end in range(limit, start, -1):
            members = groups[start:end]
            if any(e - s == 1 and run[s] != "0" for s, e in members[1:]):
                continue
            number = nz_mobile("".join(run[s:e] for s, e in members))
            if number:
                yield number, groups[start][0], groups[end - 1][1]
                start = end
                break
        else:
            start += 1


def invited_numbers(text: str) -> list[str]:
    """The NZ mobiles that an invitation in the text asks for, unique, in order."""
    sentences = _sentences(text)
    starts = [start for start, _ in sentences]
    channels = [m for m in _CHANNEL.finditer(text) if not _social(text, m)]
    applies = list(_APPLY.finditer(text))
    found: list[str] = []
    for run in _NUMBER.finditer(text):
        for number, start, end in _mobiles(run.group()):
            first, last = run.start() + start, run.start() + end
            where = _sentence_of(starts, first)
            if _sentence_of(starts, last) != where:
                continue  # a number that runs across a sentence end is not one number
            begin, close = sentences[where]
            if close - begin > MAX_SENTENCE:
                continue  # flattened text: too long to read as one sentence
            if _invites(text, channels, applies, starts, where, (first, last), begin):
                if number not in found:
                    found.append(number)
    return found


def _sentences(text: str) -> list[tuple[int, int]]:
    """The (start, end) offsets of each sentence, without its closing punctuation."""
    spans: list[tuple[int, int]] = []
    start = 0
    for end in _SENTENCE_END.finditer(text):
        spans.append((start, end.start()))
        start = end.end()
    spans.append((start, len(text)))
    return spans


def _sentence_of(starts: list[int], position: int) -> int:
    """The index of the sentence that holds the position."""
    return bisect_right(starts, position) - 1


def _invites(
    text: str,
    channels: list[re.Match[str]],
    applies: list[re.Match[str]],
    starts: list[int],
    where: int,
    number: tuple[int, int],
    begin: int,
) -> bool:
    """Whether a channel word in the number's sentence, not negated, has an applying word near it
    in the same sentence or the one before."""
    for channel in channels:
        if _sentence_of(starts, channel.start()) != where:
            continue
        if _gap(channel.span(), number) > CHANNEL_WINDOW:
            continue
        if _NEGATION.search(text, begin, channel.start()):
            continue
        for apply in applies:
            if _sentence_of(starts, apply.start()) not in (where, where - 1):
                continue
            if _gap(channel.span(), apply.span()) <= APPLY_WINDOW:
                return True
    return False


def _social(text: str, channel: re.Match[str]) -> bool:
    """Whether the channel word is part of a social-media phrase."""
    before = text[max(0, channel.start() - 40):channel.start()]
    return bool(_SOCIAL_BEFORE.search(before) or _SOCIAL_AFTER.match(text, channel.end()))


def _gap(first: tuple[int, int], second: tuple[int, int]) -> int:
    """The characters between two spans, or 0 where they overlap."""
    if first[1] <= second[0]:
        return second[0] - first[1]
    if second[1] <= first[0]:
        return first[0] - second[1]
    return 0


_INVITED_IN = re.compile(r"\(invited in (the advert|their website)\)")


def employer_subject(invited_in: str) -> str:
    """The subject an employer WhatsApp row is stored with, recording where it was invited."""
    return f"WhatsApp to employer (invited in {invited_in})"


def invited_in_from_subject(subject: str | None) -> str | None:
    """Where the employer invited WhatsApp applications, read back from the row's subject."""
    match = _INVITED_IN.search(subject or "")
    return match.group(1) if match else None
