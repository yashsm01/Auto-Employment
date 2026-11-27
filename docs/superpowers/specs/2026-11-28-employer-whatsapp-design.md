# WhatsApp to employers: automatic when invited, one tap otherwise

Approved in conversation on 28 Nov 2026 ("Automatic + one-tap", "right but for test do it with mine").

## Why

Emails to employers now run by themselves. The user also wants WhatsApp used "like email": the message and the CV sent to the contacts the app finds. Sending WhatsApp messages automatically to every number found was ruled out: it is cold messaging through an unofficial client (the QR-login service), which WhatsApp's rules forbid and which is very likely to get the linked number banned (and with it the user's own WhatsApp updates). Two safe parts were chosen instead.

## Goals

1. **Automatic, only when invited.** When a job advert or an employer's own website invites WhatsApp or text applications, Auto mode sends that number one WhatsApp message in the user's name with the CV attached as a PDF.
   - An invitation is a sentence that mentions WhatsApp or text/txt/SMS together with applying, a CV or a résumé, and contains an NZ mobile number (02x…, or +64 2x…). Example: "WhatsApp your CV to 021 123 4567", "Text or WhatsApp 022 555 0101 to apply". A number alone is not an invitation.
   - Where: the advert's description (checked when Auto mode queues the application) and the employer's pages read by the contact lookup (stored as a company fact `whatsapp_invite`, value = the number in +64 form, source `website`; removed when a complete read no longer shows it, like the other website facts; never shown as an email).
   - What: the existing cover note (the same text the email uses, without the email subject) plus one line "My CV is attached.", and the CV PDF the email attaches (advert: the tailored resume; Google Maps enquiry: the master CV PDF), sent once per employer (company). Sent when the application email is queued, by the same outbox pass, within the daily limits below. No WhatsApp follow-ups; the email follow-up runs as today.
   - Limits: at most 5 employer WhatsApp messages a day (NZ day), at most one per employer ever, never to a number the user has blocked or to an employer with an `outreach_blocks` row, never outside Auto mode.
   - Records: an outbox row with `channel='whatsapp'`, `kind='application'`, `to_address` = the number, status sent/failed with the error. The user gets their usual WhatsApp update: "Sent WhatsApp and CV to {company} ({number}) because they invited WhatsApp applications." The Activity page shows it as "WhatsApp sent to employer", with "invited in: the advert" or "invited in: their website".
2. **One tap for every other NZ mobile found.** In the Outbox contacts list, each NZ mobile number (the employer's phone, the advert contact's phone) gets a **Send on WhatsApp** link: `https://wa.me/<number without +>?text=<message>`, opening WhatsApp with a short message ready ("Kia ora, I've emailed {company} my CV about {the role | opportunities at {company}}. …"). The user attaches the CV (Download PDF sits beside it) and presses send. Pressing the link records an event "You opened WhatsApp to message {company} ({number})" through `POST /applications/{id}/whatsapp-opened`, shown on the Activity page. Landlines get no link.

## The WhatsApp service

- `/send` keeps its rule: only the linked account's own number or `WA_ALLOWED_TO`.
- A new `POST /send-employer` is the only path to other numbers. It is off unless the service is started with `WA_EMPLOYER_SEND=on`, requires `WA_TOKEN` to be set and sent, accepts `{to, message, document: {base64, fileName, mimetype}}`, sends the text and then the PDF as a document, and caps itself at 5 sends per day per its own count as a second guard.
- The backend sends to it only numbers that passed the invitation rule; the rule is enforced in the backend, and the service's flag, token and cap are a second lock.

## Test (the user asked: "for test do it with mine")

The live test uses the user's own WhatsApp number as the "employer": a clearly labelled test job whose advert says "WhatsApp your CV to {the user's own number}", run through Auto mode in the visible browser, as with the email test. No real employer is messaged during the test.

## Non-goals

- No WhatsApp to numbers that did not invite it; no WhatsApp follow-ups; no reading WhatsApp replies (the user sees them on their phone).
- No new dependencies; no new table (the outbox already allows `channel='whatsapp'`).

## Approaches

- **Automatic when invited + one tap (chosen by the user).**
- Automatic to every mobile found: rejected (ban risk, WhatsApp policy, unclear NZ anti-spam position).
- One tap only: smaller, but the user wants it automatic where possible.

## Constraints

Existing rules hold: company contacts only, no guessed numbers, contact details never sent to AI, tests use made-up numbers and no network, never message real employers in tests, no commits by Claude. The linked WhatsApp is currently the user's +91 number; employers would see that number. The user may link another WhatsApp in Settings.

## Left to the builder

Exact regex for the invitation and NZ mobile normalisation (+64 form), how the PDF is read and base64-encoded for the service, the Activity label wording within the patterns above, and where the one-tap link sits in the existing contacts row layout.
