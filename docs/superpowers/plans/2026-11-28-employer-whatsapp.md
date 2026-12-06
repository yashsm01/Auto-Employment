# Employer WhatsApp and UI Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Auto mode sends a WhatsApp message with the CV to employers that invite WhatsApp applications; every other NZ mobile found gets a one-tap "Send on WhatsApp" link; the Activity and Outbox pages look clearer.

**Architecture:** Invitation detection is plain code (`app/core/whatsapp_invite.py`), used on advert text at queue time and on employer pages during the contact lookup (stored as the company fact `whatsapp_invite`). Employer WhatsApp messages are outbox rows with `channel='whatsapp'`, sent by the existing outbox pass through a new, locked `/send-employer` path on the WhatsApp service. The one-tap link is a `wa.me` URL in the Outbox contacts list. UI polish touches only Activity and Outbox.

**Tech Stack:** FastAPI, psycopg3, Node (Baileys) WhatsApp service, React 19 + TanStack Query + Tailwind, Vitest.

**Spec:** docs/superpowers/specs/2026-11-28-employer-whatsapp-design.md

## Global Constraints

- WhatsApp to an employer only when invited: a sentence mentioning WhatsApp or text/txt/SMS together with applying, a CV or résumé, containing an NZ mobile (02x… or +64 2x…). A number alone is never an invitation.
- At most 5 employer WhatsApp messages per NZ day, at most one per employer ever (sent or pending rows count; failed ones don't), never to an employer with an `outreach_blocks` row, only in Auto mode.
- The WhatsApp service's `/send` keeps its own-number rule. `/send-employer` is off unless `WA_EMPLOYER_SEND=on`, requires `WA_TOKEN` set and sent, and keeps an in-memory per-NZ-day cap of 5.
- Message text: the application's cover note plus "My CV is attached."; the attachment is the same PDF the email uses. The user's update: "Sent WhatsApp and CV to {company} ({number}) because they invited WhatsApp applications."
- The one-tap link: `https://wa.me/<digits>?text=<message>` for NZ mobiles only; pressing it records "You opened WhatsApp to message {company} ({number})".
- Employer WhatsApp rows don't count toward the daily email limit and get no follow-ups.
- No new dependencies, no new table, no migration. Tests use made-up numbers (e.g. 021 555 0101) and no network; never message real employers in tests. Frontend types from `create_app().openapi()` dumped to a file, never port 8000. Do not commit.

## Review Focus

1. **A plain phone number with no invitation** ("Call us on 021 555 0101") never triggers a WhatsApp. Test in Task 1.
2. **A landline in an invitation** ("WhatsApp your CV to 03 688 1234") never triggers one (landlines aren't WhatsApp mobiles). Test in Task 1.
3. **A sixth invited employer on the same NZ day** waits for the next day. Test in Task 3.
4. **The WhatsApp service started without `WA_EMPLOYER_SEND=on`** refuses employer sends, and the outbox row is marked failed with that reason, not retried forever. Test in Task 3 (backend side, fake service answering 403).
5. **A blocked employer or one already messaged** never gets a second WhatsApp, even if the invitation reappears. Test in Task 3.

---

### Task 1: Invitation detection

**Files:** Create `backend/app/core/whatsapp_invite.py`; modify `backend/app/services/contact_service.py` (store/clear the `whatsapp_invite` fact during the lookup, like `no_unsolicited`), `backend/app/repositories/companies_repo.py` (`CONTACT_FIELDS` gains `whatsapp_invite`; `list_facts` hides it); tests `backend/tests/unit/test_core/test_whatsapp_invite.py`, `backend/tests/integration/test_contacts.py` (add).

**Interfaces:** `nz_mobile(text: str) -> str | None` (+64 form, e.g. "+64215550101"; None for landlines and non-NZ); `invited_numbers(text: str) -> list[str]` (unique, in order).

- [ ] Failing tests: invitations found ("WhatsApp your CV to 021 555 0101", "Text or WhatsApp 022-555-0102 to apply", "txt your resume to +64 27 555 0103"); Review Focus 1 and 2 cases return []; the lookup stores the fact from a page and a complete read without it clears it; the fact is not listed as a contact or fact.
- [ ] Run (FAIL), implement, run + full backend suite + ruff (PASS).

### Task 2: The WhatsApp service's locked employer path

**Files:** Modify `whatsapp-service/server.js` (`POST /send-employer`), `backend/app/providers/channels/whatsapp_service.py` (`send_employer(to: str, text: str, file_name: str, pdf: bytes) -> None`, base64 in JSON), `README.md` (how to switch it on: `WA_EMPLOYER_SEND=on` and `WA_TOKEN`); tests `backend/tests/unit/test_providers/test_phase4_providers.py` (add, fake HTTP).

- [ ] Failing backend tests: `send_employer` posts `{to, message, document: {base64, fileName, mimetype: "application/pdf"}}` with the bearer token to `<base>/send-employer`; a 403 raises `ProviderError` carrying the service's message.
- [ ] Implement the Node endpoint: 404 when `WA_EMPLOYER_SEND` isn't "on"; 401 without a matching token or when `WA_TOKEN` is empty; 429 after 5 sends in the current NZ day; sends the text, then the document; 400 on a missing field or a non-PDF. Check it parses with `node --check whatsapp-service/server.js`.
- [ ] Run backend tests + ruff (PASS).

### Task 3: Auto mode sends invited WhatsApp messages

**Files:** Modify `backend/app/services/auto_service.py` (`_queue_emails`, `_queue_speculative`: also queue an employer WhatsApp row when invited, independent of the email), `backend/app/repositories/outbox_repo.py` (queue helper for channel whatsapp; the daily email limit and follow-ups ignore whatsapp rows; due order unchanged otherwise), `backend/app/workers/outbox_job.py` (send whatsapp rows through `send_employer` with the PDF; on success notify the user with the exact update text; a 404/401/403 from the service marks the row failed at once with the reason), `backend/app/services/activity_service.py` + repo (a whatsapp outbox row shows as kind "whatsapp_employer" with `invited_in`: "the advert" or "their website"), `backend/app/schemas/activity.py`; tests `backend/tests/integration/test_employer_whatsapp.py` (new).

- [ ] Failing tests: an invited advert in Auto mode gets a whatsapp outbox row and, after the pass, a sent row, the fake service received the PDF, and the user update was queued; an invitation with no email still sends the WhatsApp and no apply-yourself update; Review Focus 3, 4 and 5; whatsapp rows don't use the email limit and get no follow-up; the Activity feed shows the item with `invited_in`.
- [ ] Run (FAIL), implement, run + full backend suite + ruff (PASS).

### Task 4: One-tap WhatsApp link

**Files:** Modify `backend/app/api/outbox.py` (`POST /applications/{application_id}/whatsapp-opened` with `{number}` → event note "You opened WhatsApp to message {company} ({number})"; 404 for another profile's application; 400 unless the number is an NZ mobile), `frontend/src/components/OutboxContacts.tsx` (+ test), `frontend/src/api/outbox.ts`; regenerate `frontend/src/types/api.ts` from a dump.

- [ ] Failing tests: backend event recorded and validated; the link shows only for NZ mobiles with the `wa.me` URL and a prefilled message naming the company (and the role for adverts); clicking it posts the record.
- [ ] Run (FAIL), implement, run vitest + build + backend suite (PASS).

### Task 5: Clearer Activity and Outbox

**Files:** Modify `frontend/src/pages/Activity.tsx`, `frontend/src/pages/Outbox.tsx`, `frontend/src/components/OutboxContacts.tsx` and their tests; small shared pieces in `frontend/src/components/` if they remove duplication.

- [ ] Activity: summary as a row of figure tiles (emails sent, follow-ups, replies, bounces, WhatsApp to you, WhatsApp to employers, failed) instead of one sentence; each item gets a channel icon (inline SVG: envelope for email, chat bubble for WhatsApp, magnifier for search, check for steps) and a coloured status chip (sent/delivered green, waiting/queued amber, failed/bounced red, using the existing `--color-ok/-bad` tokens and an amber one); employer WhatsApp items read "WhatsApp sent to employer · invited in: the advert".
- [ ] Outbox: each card's header shows the channel chips (Email, WhatsApp when invited) and a status chip; contact rows lay out phone numbers with their source and the one-tap link on one line; consistent spacing and a clear empty state per section.
- [ ] Update tests for changed text and add tests for the chips and tiles; run vitest + build (PASS). Works at 400px and 700px wide (no sideways scroll; tiles wrap).

### Task 6: Docs and live test with the user's own number

- [ ] Update `README.md` and `docs/PROCESS_FLOW.md` (invitation rule, limits, the locked service path and how to switch it on, the one-tap link, the UI).
- [ ] Live (controller, after review): restart the WhatsApp service with `WA_EMPLOYER_SEND=on` and the token, restart the backend; create a clearly labelled test job whose advert invites WhatsApp to the user's own number; run Auto mode's steps; show it in the visible browser; confirm the WhatsApp with the CV arrives on the user's phone.
