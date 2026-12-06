# Choose which CV the app uses: design

Date: 2026-12-06. Status: approved in conversation (option A). Built before part 2 of the agents work.

## Why

Today the app always uses the newest uploaded CV, for job searches, tailoring and everything else. To go
back to an earlier CV you have to upload the same file again, which also loses the job titles, skills,
search words and contact details you edited for it. There are 8 CVs in the database already.

## Goal

On the Profile page, see every CV you uploaded and pick one with **Use this CV**. From then on the whole
app uses that CV, with its own saved edits, until you pick another or upload a new one.

## Non-goals

- Several CVs working at once, each finding and tailoring its own jobs (option B). Not chosen.
- A Remove button for old CVs. Not wanted. The two CVs from 24 Nov with no titles read stay in the list.
- Re-tailoring CVs that are already tailored.

## Anti-goals (would make this a failure even if it works)

- Some parts of the app using the chosen CV and others still using the newest one.
- Switching CVs losing the edits saved for either CV.
- A tailoring run that was cut off carrying on with the old CV's details after you switched.

## Approaches considered

1. **A "current CV" link on the profile** (chosen). If none is set, the newest CV is used, so nothing
   changes until you pick one.
2. Make the chosen CV look new by changing its upload date. Rejected: it rewrites when the file was
   uploaded, and the list could no longer show real dates.
3. Copy the chosen CV as a new upload. Rejected: duplicates, and the copy loses the link to the original
   CV's edits.

## Design

1. **Database: migration `0014_current_cv.sql`.** `profiles` gains:
   - `current_resume_id uuid references resumes (id) on delete set null`
   - `current_resume_set_at timestamptz`
   No backfill. An empty link means "the newest CV".
2. **One rule for "your CV": the current CV, otherwise the newest base CV.** Every place that now picks the
   newest CV uses this rule. That covers `resumes_repo.latest_base`, used by tailoring, the Resume Builder
   (master CV), the outbox, calls, auto mode, employer outreach, skill coverage and resume review. It also
   covers the `profiles_repo` queries: the search context, the Profile view, Profile saves (titles,
   skills, tools, search words and contact are written to the current CV), and the example-CV check.
3. **Uploading a CV makes it the current CV** and sets `current_resume_set_at`.
4. **Choosing a CV:**
   - sets the link and `current_resume_set_at`
   - sets `profiles.target_roles` to that CV's titles, as an upload does
   - only a base CV of the same profile can be chosen; any other id gives 404 "CV not found"
5. **API:**
   - `GET /profile/resumes` lists the base CVs, newest first. Each has `id`, `filename`, `uploaded_at`,
     `titles` and `current: bool`.
   - `PUT /profile/resumes/{id}/current` chooses one and returns the Profile view for it.
6. **Tailoring after a switch:**
   - CVs already tailored stay as they are.
   - Jobs waiting in `tailoring` are tailored from the chosen CV.
   - A cut-off tailoring run is resumed only if it started after the last CV change. Otherwise it starts
     fresh with the chosen CV. This adds one condition to `applications_repo.next_tailoring`'s `resumable`.
7. **Profile page: a "Your CVs" card** next to the upload card.
   - Each row shows the upload date, file name and the job titles read from that CV.
   - The CV in use is marked **Current**, and every other row has a **Use this CV** button.
   - After switching, the form reloads with that CV's details, the same way it does after an upload.
8. **Tests:**
   - the fallback to the newest CV
   - choosing a CV changes the search context, tailoring and the Profile view
   - Profile saves go to the current CV
   - an upload becomes current
   - choosing another profile's CV, or an unknown id, gives 404
   - the cut-off-run rule after a switch
   - the list API and the Profile card

## Constraints

- **Database:** change it only with the new migration, which keeps the existing data. SQL lives only in
  `repositories/`.
- **Frontend types:** generate them from an OpenAPI dump, never from the running backend on port 8000.
- **Git:** the user stages and commits. Part 1 of the agents work touches `applications_repo.py` and
  `tailor_job.py` too, so commit part 1 first.

## Left to the builder

- The name of the shared lookup: rename `latest_base` or add a new function.
- The exact layout of the card, following the Profile page's existing card style.
- How unsaved form edits are handled when switching: follow what an upload does today.
