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
        (a search you start yourself shows them first, to search or change)
      ✓ build searches from your job titles and skills
      ▌ keep only jobs in New Zealand and in your places
        (a region covers its towns: Timaru counts as Canterbury)
      ✓ get jobs from Trade Me, employer websites and Gmail alerts
        (never SEEK, LinkedIn or Indeed)
      ✓ remove duplicates and jobs that don't fit (too old, low pay, a title you avoid)
      ✓ AI scores each job against your CV
      ✓ jobs above your score go on the shortlist
      ◆ AI LOOP: fewer than 3 shortlisted → AI suggests new searches (at most 2 extra rounds):
        kinds of employer to look up on Google Maps, and job phrases for Trade Me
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
4. **Places and the search check** (added 2026-12-07). **Built 2026-12-07.**
   - A place picker built on New Zealand's 16 regions and their towns, and matching that knows which town is
     in which region.
   - "Remote" means remote in New Zealand.
   - "Run search now" first shows what the search will use, and lets you change and save it.
   - Design: `docs/superpowers/specs/2026-12-07-search-check-and-places-design.md`.
5. **Jobs page** (added 2026-12-07): every job Job Finder found, including the ones it turned down and why,
   with filters, pages of 25 and "Shortlist anyway". Each search records what it dropped and why. Design:
   `docs/superpowers/specs/2026-12-07-jobs-list-design.md`. **Built 2026-12-07.**
6. **Make every page clear and easy to use** (added 2026-12-07). **Built 2026-12-07.** The pages are
   Profile (CV and search settings), Pipeline, Shortlist, Settings, Agents and Activity, plus the Jobs page
   and Nearby employers. Design: `docs/superpowers/specs/2026-12-07-easier-pages-design.md`.
   - The menu stays still while the page scrolls, and its links are grouped.
   - Every list (Jobs, Shortlist, Nearby employers, Activity) uses one shared table: a search box, a filter
     bar with one dropdown per column, filters in use shown as chips, sorting and pages of 25. The server
     filters and pages each list.
   - Nearby employers splits saved employers and a new Google Maps search into two tabs. Each saved
     employer remembers the search that found it.
   - It gets its own design, with mockups and a checklist per page, before it is built.
   - Pause and Run now on the Agents page still come in part 5.
7. Agents part 3: Job Finder and Prep on the new runner, with their AI loops. Plan written 2026-12-07. It
   is updated so that its Google Maps searches use your chosen places, as in item 4.
8. Agents part 4: Outreach and Follow-up as agents, with the contact-pages loop.
9. Agents part 5: the manager graph, Pause and Run now, and the switch-over of the scheduler.

## Change log

- 2026-12-07: **easier pages built** (item 6). Nothing in the workflow changed. Rules made exact while
  building:
  - A list's Source column uses the same words as its Source filter (for example "Company site"), with the
    job board's name ("Greenhouse") in small text under it.
  - Activity's Status filter lists every status found in the data, including a search that is still
    running.
  - Each saved employer keeps the first search that found it; employers saved before show "Not recorded".
- 2026-12-07: item 6 now also covers **Nearby employers**, a **menu that stays still**, and **one shared
  list table with a filter bar and pages** (filter style B, a bar above the table, which you picked on the
  mockup). Why: you said the Nearby employers page mixes saved employers with search results, has no
  search, filters or pages, and needs a lot of scrolling; that the menu scrolls away on every page; and
  that every list needs pages and filters by column. Nothing in the workflow changed.
- 2026-12-07: **places, the search check and the Jobs page built** (items 4 and 5). Nothing in the workflow
  changed. Two rules were made exact while building:
  - A job you "Shortlist anyway" stays shortlisted when you later change your places.
  - A bare "Remote" job from Gmail alerts or a company board counts as outside New Zealand.

  No job needed the one-time clean-up: none of the old jobs outside New Zealand was still open.
- 2026-12-07: added **places and the search check** before the Jobs page, and **a pass to make every page
  clear and easy to use** after it. Why:
  - You asked for a search to ask first or use the saved settings, for proper region selection, and for
    the pages to be easier to use.
  - Places only matched exact words, so Timaru did not count as Canterbury.
  - "Remote NZ" let in remote jobs from anywhere. 113 of the 185 stored jobs are outside New Zealand.

  Searches keep using the places you tick, so Google Maps limits are not used up faster.
- 2026-12-07: added the **Jobs page** before agents part 3. Why: you want to be sure Job Finder finds
  every option. The app keeps 185 jobs but shows only the 13 still in play, and nothing says what a
  search dropped. Nothing in the agents plan changed; part 3 keeps the new `dropped` counts.
- 2026-12-07: Job Finder's extra searches run on Google Maps (kinds of employer, then their websites)
  and Trade Me (job phrases). Why: Gmail alerts and employer websites are read in full once per run, so
  new search words cannot change them, and Trade Me is not connected yet. Google Maps searches stay
  within the daily Maps limit.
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
