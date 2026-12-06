# Work status

> **Priority: the main plan is [MAIN_PLAN.md](MAIN_PLAN.md).** It holds the workflow, the rules that never
> change and the Agents page. Every piece of work must fit it.

This page tracks progress: what is being built now, what was decided, and where each document is.
Update it whenever a decision is made or a stage finishes.

Last updated: 2026-12-06

## In progress: rebuild the AI parts as proper LangGraph agents

**Why.** The app does not work as separate agents, and its structure does not match how LangGraph
is meant to be used (https://www.langchain.com/langgraph). The community LangGraph skill
(davila7/claude-code-templates, `skills/ai-research/langgraph/SKILL.md`) is the starting guide.

**Stage.**

| Step | Status |
|------|--------|
| Review of today's code | Done 2026-12-06 (findings below) |
| Choose what to build | Done: option C |
| Choose the Agents page layout | Done: the workflow view is the Agents page (picked on the mockup page) |
| Choose how to build it | Done: option 1, full LangGraph with saved progress (agreed with the plan) |
| Research: LangGraph 1.x best practice | Done 2026-12-06, see the research report below |
| Design document | Done 2026-12-06 |
| Implementation plan | Parts 1 and 2 done 2026-12-06. Parts 3–5 are each planned after the part before is built |
| Build | Part 1 and "Choose which CV the app uses" (below) built, reviewed and committed in `8a5b513`. Part 2, the Agents page, built and reviewed 2026-12-06, waiting for your commit. Next: plan part 3 (Job Finder and Prep) |

## Built: choose which CV the app uses (before part 2)

**Why.** The app always uses the newest uploaded CV. Going back to an older one means uploading it again
and losing its edits.

**Decided (2026-12-06):**
- **One CV at a time** (option A). The Profile page gets a "Your CVs" list with a **Use this CV** button.
  Everything uses the chosen CV: searches, tailoring, the Resume Builder, the outbox, calls and auto mode.
- **Uploading a new CV makes it the current one.** Each CV keeps its own edits.
- **No Remove button.**
- **Cut-off runs start fresh.** A tailoring run that was cut off before you switched CVs starts again with the chosen CV.
- **Order.** It is built before part 2.

**Decided while building (2026-12-06, change any you disagree with):**
- Uploading a CV counts as a switch too: a tailoring run cut off before the upload starts fresh.
- Choosing the CV already in use changes nothing, so a cut-off run still carries on.
- Shortlist scores already given are not recomputed after a switch. New searches and tailored CVs use
  the chosen CV.
- A tailoring run already going when you switch finishes with the old CV. Regenerate it if needed.
- The built-in example CV (no file name) shows as "Example CV" until your first upload replaces it.

| Step | Status |
|------|--------|
| Design | Done 2026-12-06: `docs/superpowers/specs/2026-12-06-choose-cv-design.md` |
| Plan | Done 2026-12-06: `docs/superpowers/plans/2026-12-06-choose-cv.md` (3 tasks) |
| Build | Built and reviewed 2026-12-06, committed in `8a5b513` |

**The five parts** (design section 9):
1. Foundation, with Resume as the pilot: saved progress, the step log, correct run times and the steps API.
2. The Agents page, read-only.
3. Job Finder and Prep on the new runner, with their AI loops.
4. Outreach and Follow-up as agents, with the contact-pages loop.
5. The manager graph, Pause and Run now, and the switch-over of the scheduler.

### Decided

- **Five agents run by a manager graph:** Job Finder, Resume, Outreach, Follow-up and Prep.
  - They keep the same timetable as today: the search at 7am, then every 15 minutes, and the summary at 6pm.
  - Each agent saves its progress as it goes, so an error or a restart does not throw away finished work.
- **The AI chooses the next step in three places only, each with a hard limit:**
  - **Job Finder:** when fewer than 3 jobs make the shortlist, the AI suggests new searches. At most 2 extra rounds, using the allowed sources only (Trade Me, employer websites, Gmail alerts; never SEEK, LinkedIn or Indeed).
  - **Outreach contacts:** the AI chooses which pages on the employer's own website to read to find the HR or hiring contact. At most 4 pages. Only published contacts are kept, never guessed ones.
  - **Prep research:** today's research loop is rebuilt as a proper graph loop. At most 3 steps, within the monthly budget.
- **Code decides everything else, and the AI only writes text:**
  - tailoring and fact-checking the CV
  - sending emails and WhatsApps
  - follow-ups, bounces, replies and calls

  A part where the AI chooses the next step can never send anything or contact anyone.
- **The safety rules stay as code checks:**
  - WhatsApp only when the employer invited it, at most 5 a day, once per employer
  - daily limits
  - public business contacts only
- **The UI gets one new "Agents" page, and it is the workflow view** (see [MAIN_PLAN.md](MAIN_PLAN.md)):
  - the whole flow from top to bottom
  - each agent box has its status and Run now / Pause buttons, with its steps beside it
  - the agent that is running glows, and steps where the AI decided are marked

  The first mockup is `workflow.html` in `.superpowers/brainstorm/` (not committed). The clickable version,
  with the code behind each step, is the artifact listed under "Documents for this work".

### Found in the review of today's code (2026-12-06)

1. **Run times are saved wrong.** `graph_runs.finished_at` is set with `now()` inside the run's
   transaction, so it records when the run started. All 33 successful runs show 0 seconds. The same
   applies to `prep_packs.finished_at`. Files: `backend/app/graphs/runner.py`, `backend/app/repositories/runs_repo.py`.
2. **Each run is one database transaction, including the website and AI calls.** If a run fails or
   is cut off, everything it did is thrown away. The lead run on 27 Nov was cut off ("Abandoned") and kept nothing.
3. **Prep's AI choices are thrown away.** `explore_history` is written but never read or saved
   (`backend/app/graphs/prep/nodes/explore.py`).
4. **The docs are out of date.** `docs/FOLDER_STRUCTURE.md` lists an `outreach/` graph and
   `outbox_worker.py`, which do not exist, and leaves out `prep/`.

### Documents for this work

| What | Where |
|------|-------|
| Research report | `reports/LangGraph multi agent production design.md` |
| Research notes | `research_notes/LangGraph multi agent production design/` |
| Clickable Agents page, "How the code works", the clickable "Your CVs" Profile page and the build progress board | https://claude.ai/artifact/ThJWa1Y5Pskc2fWSaSLAUm (private to you; made 2026-12-06, updated the same day for part 1 and choose-CV) |
| Design | `docs/superpowers/specs/2026-12-06-langgraph-agents-design.md` |
| Plan, part 1 | `docs/superpowers/plans/2026-12-06-agents-part-1-foundation.md` |
| Plan, part 2: the Agents page | `docs/superpowers/plans/2026-12-06-agents-part-2-page.md` |
| Design: choose which CV the app uses | `docs/superpowers/specs/2026-12-06-choose-cv-design.md` |

## Waiting on you

**For agents part 1 and "Choose which CV":**
1. Run the new migrations on your database, from `backend/`: `.venv/Scripts/python -m app.db.migrate`.
   It applies `0013_agents.sql` and `0014_current_cv.sql`. Your CVs keep working straight away: until
   you choose one, the newest is used.
2. Your port-8000 backend runs on system Python, which does not have `langgraph-checkpoint-postgres`.
   Restart it from the venv (`.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000`)
   or install the package there yourself. Until then, tailoring CVs will fail on that backend.

**For agents part 2 (the Agents page):**
3. No migration this time. Restart the backend from the venv (as in step 2) so it has `GET /agents`,
   then open **Agents** in the menu, after Pipeline.
4. Commit part 2 when you are happy with it.

**From earlier work:**
- Add `WHATSAPP_SERVICE_TOKEN` to `backend/.env`, if not done yet. Then start the WhatsApp service
  with `WA_TOKEN` and `WA_EMPLOYER_SEND=on`, so the employer WhatsApp can send.
- Close the WhatsApp test jobs on the Outbox page, if you want them gone.

## Done recently

- **Agents part 2: the Agents page, read-only (2026-12-06, not committed yet).**
  - `GET /agents`: the five agents in workflow order (Job Finder, Resume, Outreach, Follow-up, Prep),
    each with its planned steps and its latest run (status, times, a one-line summary, the job, the
    step log). Also the timetable. No database change.
  - The **Agents** page shows the timetable, the five agents with the two approval gates between them,
    and each latest run with its steps ("AI decides" and "Code check" marked). It refreshes every 2
    seconds while a run is going, otherwise every 30 seconds. Times are NZ time.
  - Only Resume has a step list for now. The others show their last run and a note until parts 3–4
    rebuild them. Pause, Run now and the manager come in part 5.
  - Decided while building (change any you disagree with):
    - A run still "running" past its time limit (1 hour for Job Finder, 10 minutes for Resume and Prep)
      shows as **Failed**: "Abandoned: run did not finish", with no run time. The page only reads; the
      database row is marked when the next run of that agent starts, as before.
    - A retried CV run that carried on from a failed step says "Carried on from a failed run. Steps
      already done were not repeated."
    - "N sources failed" on Job Finder counts only job sources that failed, not scoring errors.
  - Built task by task with a review after each, then one review of the whole part and one round of
    fixes. Notes in `.superpowers/sdd/2026-12-06-agents-part-2-page/` (not committed).
- **Choose which CV the app uses (2026-12-06, committed in `8a5b513`).**
  - Migration `0014_current_cv.sql`: `profiles.current_resume_id` and `current_resume_set_at`, and the
    function `current_base_resume_id`. Every lookup of "your CV" goes through it (the chosen CV,
    otherwise the newest).
  - `GET /profile/resumes` and `PUT /profile/resumes/{id}/current`. Only your own uploaded CVs can be
    chosen; anything else gives 404 "CV not found".
  - The Profile page has a "Your CVs" card with **Use this CV**. Switching reloads the form with that
    CV's details; Save is disabled while a switch is in progress.
  - Built task by task with a review after each, then one review of the whole feature and one round of
    fixes. Notes in `.superpowers/sdd/2026-12-06-choose-cv/` (not committed).
- **Agents part 1: foundation, with Resume as the pilot (2026-12-06, committed in `8a5b513`).**
  - Saved progress: LangGraph's Postgres saver (migration `0013_agents.sql`). A tailoring run that is
    cut off carries on from the failed step without paying for the AI tailoring again. Retry and
    Regenerate start fresh.
  - Each step is logged in the new `agent_steps` table and commits its own work, so a failed run keeps
    its finished steps. Run and step times are now correct (`clock_timestamp()`).
  - A second run on a job that is already running is refused.
  - New API for the Agents page: `GET /agents/runs/{run_id}/steps?after=0`.
  - Job Finder (lead) and Prep still use the old runner until part 3.
  - Built task by task, each task reviewed, then one review of the whole part and one round of fixes.
    The review notes are in `.superpowers/sdd/2026-12-06-agents-part-1-foundation/` (not committed).
- **Employer WhatsApp, sent only when the employer invited it.**
  - Committed in `54cc336`.
  - Reviewed and fixed, with two live tests to your own number.
  - The review notes are kept in `.superpowers/sdd/2026-11-28-employer-whatsapp/` (not committed).
- **Activity page:** committed in `b5eced5`.
- **Google Maps outreach for enquiries:** committed in `63407ce`.
- **Full auto mode:** committed in `8d32e48`.
