# Activity page and the current profile's hands-off setup (short design)

Approved in conversation on 28 Nov 2026 ("ok write design and do it").

## Why

The app now runs the current profile's job hunt by itself, but the user can't see what it did. Each job's page shows its own steps; nothing shows every email, WhatsApp update, follow-up, reply and search in one place, or where each job and email address came from. The user also wants results to keep coming, for jobs that fit the current profile's CV (option A), with no manual steps.

## Goals

1. **Activity page** (`/activity`, in the menu): everything the app did, newest first.
   - Ranges: Today (NZ day), Last 7 days, All. Filters: All, Emails, WhatsApp, Follow-ups, Replies, Searches.
   - A summary line for the range: emails sent, follow-ups sent, replies, bounces, WhatsApp sent, WhatsApp failed.
   - Items:
     - **Email** (outbox `kind='application'`): status (sent, queued, draft, failed, bounced, cancelled), time, job title and company, the address, the subject, where the job came from (Trade Me, Gmail job alert, employer website, Google Maps), where the address was found (the advert, their website, Google Maps, typed by you), and whether Auto mode or the user approved it. Failed ones show the error.
     - **Follow-up** (outbox `kind='follow_up'`): the same fields, plus which follow-up it is.
     - **WhatsApp** (notifications): sent, queued or failed, the message text, and the error when it failed.
     - **Reply / bounce**: from the job's events and outbox status.
     - **Auto mode steps** (events): approved by Auto mode, CV tailored, resume approved, closed and why. Shown under All only.
     - **Search** (`graph_runs` where `graph='lead'`): jobs found per source with its status (for example "Trade Me: not connected"), how many were shortlisted, and the Google Maps line ("Found 43 employers to check").
   - **Coming up**: emails queued and when, follow-ups due and when, and jobs waiting for an employer email.
   - Every job item links to the job's page. Contact details shown are the ones the app already holds (the employer's published ones). The user's own phone number is masked in WhatsApp items.
2. **Reopen when the shortlist score is lowered.** When `PUT /profile` lowers `shortlist_threshold`, applications that the search closed only because of their score are reopened as `shortlisted`, if their score now passes. Each gets the event note "Reopened: passes your new shortlist score", and Auto mode then treats them like any other shortlisted job. A job closed only by score has status `closed` and no decision, skip, "Outside your areas" or other closing note. A job is reopened only if it still passes the search's own rules with the saved settings: not expired, no word to avoid in its title, pay not below the minimum, and inside the areas. Raising the score changes nothing. The save response reports how many were reopened, and the Profile page says so.
3. **The current profile's settings** (data, applied through the app's own API after the code ships; no code):
   - shortlist score 55 and Auto mode minimum score 55
   - add "developer", "full stack" and "software engineer" to the words to avoid (my call: "engineer" alone would also drop IT support titles such as "Service Desk Engineer")
   - turn on Google Maps outreach at 5 new employers a day, with the business types suggested from her CV
   - leave the areas empty (all of New Zealand) until the user sets her towns

## Non-goals

- No WhatsApp messages to employers. WhatsApp stays the user's update channel.
- No support for more than one person.
- No new activity log table, and no change to how emails are sent.

## Approaches

- **Read what the app already records (chosen).** Outbox rows, notifications, events and search runs already hold everything, so older history shows straight away and no background job changes.
- A separate activity log written by every step. This would mean changing every worker and would miss everything before today.
- History tabs on the Outbox page. This wouldn't give one page for everything.

## Constraints

Existing project rules hold: company contacts only, no guessed addresses, no new dependencies, no new migration unless unavoidable, frontend types from `create_app().openapi()` dumped to a file (never port 8000), tests use made-up data and no network, no commits by me.

## Left to the builder

The endpoint shape (a single `GET /activity?range=&kind=` returning items, the summary and the coming-up list), the page size (newest 200 items), exact labels following the existing pages' wording, and the address-source matching (compare the sent address with the company facts' sources).
