# MAIN PLAN (priority note: read this first)

This is the target the app is being built towards. Every new piece of work should fit this plan.
If something needs to change it, change this file first, and say why in "Change log" at the bottom.

Status of the work, and what is being done right now: [WORK_STATUS.md](WORK_STATUS.md).

## The goal in one line

Five separate AI agents, run by a manager, find jobs and apply for you step by step. One page lets
you run and watch every step live. The safety rules stay as fixed code checks.

## The workflow

```
  TIMETABLE
  7:00am daily search · every 15 minutes: everything else · 6:00pm: your summary
        │
        ▼
  MANAGER: looks at every job's status and starts the right agent for each one.
           Every agent saves its progress after each step, so a crash or error
           carries on from the last saved step instead of starting over.
        │
        ▼
  1 · JOB FINDER (7am)
      ✓ read your CV and search preferences
      ✓ build searches from your job titles, skills and regions
      ✓ get jobs from Trade Me, employer websites and Gmail alerts
        (never SEEK, LinkedIn or Indeed)
      ✓ remove duplicates and jobs that don't fit (wrong region, too old)
      ✓ AI scores each job against your CV
      ✓ jobs above your score go on the shortlist
      ◆ AI LOOP: fewer than 3 shortlisted → AI suggests new searches (at most 2 extra rounds)
      ✓ look up the employers · tell you "N new jobs shortlisted"
      ✓ Google Maps employers for enquiries (if that switch is on)
        │  status: shortlisted
        ▼
  ✋ APPROVE THE JOB: Auto mode approves the best, up to your daily limit.
                     With Auto mode off, you approve on the Shortlist page.
        │  status: tailoring
        ▼
  2 · RESUME (one job at a time)
      ✓ AI tailors your CV and writes the cover note
      ▌ fact check: remove anything that isn't in your real CV
      ✓ make the PDF
        │  status: ready
        ▼
  ✋ APPROVE THE CV: Auto mode approves it, or you check it on the Resumes page
        │  status: approved ──────────────┐
        ▼                                 ▼
  3 · OUTREACH                      5 · PREP (if Deep search is on)
      ◆ AI LOOP: choose which pages       ✓ AI plans what to find out
        on the employer's own website     ✓ read the job advert, the employer's
        to read for the HR / hiring          website and Google Maps listing;
        contact (at most 4 pages)            keep only facts that match the page
      ▌ keep only published contacts,     ◆ AI LOOP: facts missing → search, read
        never guessed ones                   a page, or look up the place
      ▌ code picks the channel:              (at most 3 steps, within budget)
        WhatsApp only if invited          ✓ write the prep pack
        (5 a day, once per employer)
        → else email to a published address
        → else tell you to apply on the job site
      ✓ put CV + cover note in the outbox;
        the outbox sends, never twice
        │  status: sent
        ▼
  4 · FOLLOW-UP
      ✓ check Gmail for bounces and replies   → status: replied
      ▌ no reply after 5 working days → follow-up email
        (at most 2 for adverts, 1 for enquiries) → status: followed_up
      ▌ nothing by the closing date → phone call if calls are on → status: closed

  Key:  ✓ step   ◆ the AI decides, with a hard limit   ▌ fixed code check   ✋ approval
```

The job's **status** in the database is how a job passes from one agent to the next:
found → shortlisted → tailoring → ready → approved → sent → followed_up → replied / closed.

## Rules that never change

1. **A part where the AI decides can never send anything or contact anyone.** Sending is always code, through the outbox.
2. **The AI chooses its own next step in three places only,** each with a hard limit:
   - Job Finder extra searches: 2 rounds
   - Outreach contact pages: 4 pages
   - Prep research: 3 steps, within the budget

   Everywhere else the AI only writes text: scores, the CV, the cover note and the prep pack.
3. **WhatsApp to an employer only when they invited it,** at most 5 a day and once per employer.
4. **Public business contacts only:**
   - only what the employer published
   - no guessed addresses
   - no email-finder services
   - no LinkedIn
5. **Never scrape or fetch SEEK, LinkedIn or Indeed.**
6. **The AI key comes only from `backend/.env`,** never from the shell's environment.
7. **The budget is NZ$5–10 a month.** Every AI loop counts its cost and stops at its limit.
8. **Every step is saved and logged,** so nothing finished is lost and you can see what happened.

## The one page: "Agents"

**The workflow above is the Agents page.** It shows the whole flow top to bottom:
- each agent's box has its status and Run now / Pause buttons, with its steps beside it
- the agent that's running glows blue, and finished agents are green
- the steps where the AI decides are marked
- the page refreshes every 2 seconds while anything is running

The mockup is in `.superpowers/brainstorm/` (not committed): `workflow.html` is the chosen view, and `control-page-layout.html` holds the earlier layouts.

## How it is built

**Built with LangGraph:**
- One graph per agent.
- A manager graph that routes on each job's status.
- LangGraph's Postgres saver keeps progress per job.
- The AI-decided loops are built as graph loops (AI step → tool step → back) with step and cost limits.
- Each step is written to a log table that the page reads.

Details and sources: `reports/LangGraph multi agent production design.md`.

The full design will be in `docs/superpowers/specs/2026-12-06-langgraph-agents-design.md`, and the task plan in `docs/superpowers/plans/`.

## Order of work

1. Agents part 1: foundation, with Resume as the pilot. **Built 2026-12-06.**
2. **Choose which CV the app uses** (added 2026-12-06). The Profile page lists your uploaded CVs and
   has a "Use this CV" button, and the whole app uses the chosen CV. Design:
   `docs/superpowers/specs/2026-12-06-choose-cv-design.md`. **Built 2026-12-06.**
3. Agents part 2: the Agents page, read-only. **Built 2026-12-06.**
4. Agents part 3: Job Finder and Prep on the new runner, with their AI loops. **Next.**
5. Agents part 4: Outreach and Follow-up as agents, with the contact-pages loop.
6. Agents part 5: the manager graph, Pause and Run now, and the switch-over of the scheduler.

## Change log

- 2026-12-06: Agents part 2 built: the Agents page, read-only. Only Resume shows its steps until parts
  3–4. A run left "running" past its time limit shows as failed ("Abandoned"). Pause and Run now stay
  in part 5. Nothing in this plan changed.
- 2026-12-06: "Choose which CV the app uses" built. Shortlist scores already given are not recomputed
  after a switch; new searches and tailored CVs use the chosen CV. Nothing in the agents plan changed.
- 2026-12-06: added "Choose which CV the app uses" before agents part 2. It is a small, separate piece
  of work and does not change the agents plan. Only one CV is used at a time. Several CVs working at
  once was considered and not chosen.

- 2026-12-06: design written (`docs/superpowers/specs/2026-12-06-langgraph-agents-design.md`). It is built in five parts: foundation with Resume as the pilot, the Agents page, Job Finder and Prep, Outreach and Follow-up, then the manager. Nothing in this plan changed.
- 2026-12-06: plan agreed. Option C: five agents and a manager, with three limited AI loops. The workflow view is the Agents page. The build uses full LangGraph with saved progress (to be confirmed in the design review).
