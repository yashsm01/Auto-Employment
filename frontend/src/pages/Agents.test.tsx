import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { AgentCard, AgentRun, AgentStep, AgentsView, StepPlan } from "../api/agents";
import type { AutoModeView } from "../api/settings";
import { mockApi, renderPage } from "../test/utils";
import Agents from "./Agents";

const RESUME_PLAN: StepPlan[] = [
  { node: "load_application", label: "Load the job and your base CV", kind: "step" },
  { node: "prepare_sections", label: "Read the sections of your CV", kind: "step" },
  { node: "tailor", label: "AI tailors your CV and writes the cover note", kind: "step" },
  {
    node: "check_facts",
    label: "Fact check: remove anything that is not in your real CV",
    kind: "check",
  },
  { node: "render_pdf", label: "Make the PDF", kind: "step" },
  { node: "save_resume", label: "Save and move the job to ready", kind: "step" },
];

function run(overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    status: "ok",
    started_at: "2026-12-06T01:00:00Z",
    finished_at: "2026-12-06T01:00:42Z",
    summary: null,
    error: null,
    job: null,
    resumed: false,
    steps: [],
    ...overrides,
  };
}

function step(overrides: Partial<AgentStep> & Pick<AgentStep, "node" | "status">): AgentStep {
  return {
    id: 1,
    label: overrides.node,
    kind: "step",
    summary: null,
    error: null,
    started_at: "2026-12-06T01:00:00Z",
    finished_at: null,
    ...overrides,
  };
}

function card(name: AgentCard["name"], label: string, overrides: Partial<AgentCard> = {}): AgentCard {
  return { name, label, steps: [], latest_run: null, ...overrides };
}

/** The five agents, with Resume's real step plan and no runs unless a test gives one. */
function agentsView(overrides: { resume?: Partial<AgentCard>; lead?: Partial<AgentCard>; outreach?: Partial<AgentCard>; timetable?: AgentsView["timetable"] } = {}): AgentsView {
  return {
    timetable: overrides.timetable ?? { search_hour: 7, scheduler_on: true },
    agents: [
      card("lead", "Job Finder", overrides.lead),
      card("resume", "Resume", { steps: RESUME_PLAN, ...overrides.resume }),
      card("outreach", "Outreach", overrides.outreach),
      card("follow_up", "Follow-up"),
      card("prep", "Prep"),
    ],
  };
}

function autoMode(overrides: Partial<AutoModeView> = {}): AutoModeView {
  return {
    enabled: false,
    min_score: 80,
    daily_limit: 5,
    prospects_enabled: false,
    prospects_per_day: 5,
    approved_today: 0,
    ...overrides,
  } as AutoModeView;
}

/** Renders the page and waits until both the agents and Auto mode have loaded. */
async function renderAgents(view: AgentsView, mode: AutoModeView = autoMode()) {
  mockApi({
    "GET /agents": () => ({ body: view }),
    "GET /auto-mode": () => ({ body: mode }),
  });
  renderPage(<Agents />, "/agents");
  await screen.findByRole("heading", { level: 2, name: "Resume" });
  await screen.findByText(/You approve jobs on the Shortlist page\.|Auto mode approves jobs/);
}

describe("Agents page", () => {
  it("shows the agents in order with the gates between them", async () => {
    await renderAgents(agentsView());

    const headings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["Job Finder", "Resume", "Outreach", "Follow-up", "Prep"]);
    expect(screen.getByText("You approve jobs on the Shortlist page.")).toBeInTheDocument();
    expect(screen.getByText("You check the CV on the Resume review page.")).toBeInTheDocument();
  });

  it("explains what Auto mode approves", async () => {
    await renderAgents(
      agentsView(),
      autoMode({ enabled: true, min_score: 80, daily_limit: 5 }),
    );

    expect(
      screen.getByText("Auto mode approves jobs scoring 80 or more, up to 5 a day."),
    ).toBeInTheDocument();
    expect(screen.getByText("Auto mode approves the tailored CV.")).toBeInTheDocument();
  });

  it("shows the timetable", async () => {
    await renderAgents(agentsView({ timetable: { search_hour: 7, scheduler_on: true } }));

    expect(
      screen.getByText(
        "Daily search at 7:00am · every 15 minutes: tailoring, the outbox and deep searches · your summary at 6:00pm",
      ),
    ).toBeInTheDocument();
  });

  it("shows the timetable as switched off when the scheduler is off", async () => {
    await renderAgents(agentsView({ timetable: { search_hour: 7, scheduler_on: false } }));

    expect(
      screen.getByText("The timetable is switched off, so nothing runs on its own."),
    ).toBeInTheDocument();
  });

  it("shows the last resume run with its steps", async () => {
    await renderAgents(
      agentsView({
        resume: {
          latest_run: run({
            job: "Data Engineer at Example Freight Tech",
            summary: "CV saved and ready to review",
            steps: [
              step({ node: "load_application", status: "done", summary: "Loaded the job" }),
              step({ node: "prepare_sections", status: "done", summary: "Read 4 sections" }),
              step({ node: "tailor", status: "done", summary: "Tailored 3 sections" }),
              step({ node: "check_facts", status: "done", summary: "Removed 1 line not in your CV" }),
              step({ node: "render_pdf", status: "done", summary: "PDF made" }),
              step({ node: "save_resume", status: "done", summary: "Saved to ready" }),
            ],
          }),
        },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });
    await userEvent.click(within(resume).getByRole("button", { name: "6 steps · Show steps" }));

    expect(within(resume).getByText("Data Engineer at Example Freight Tech")).toBeInTheDocument();
    expect(within(resume).getByText("CV saved and ready to review")).toBeInTheDocument();
    expect(within(resume).getByText(/took 42s/)).toBeInTheDocument();
    expect(within(resume).getByText("Loaded the job")).toBeInTheDocument();
    expect(within(resume).getByText("Read 4 sections")).toBeInTheDocument();
    expect(within(resume).getByText("Tailored 3 sections")).toBeInTheDocument();
    expect(within(resume).getByText("Removed 1 line not in your CV")).toBeInTheDocument();
    expect(within(resume).getByText("PDF made")).toBeInTheDocument();
    expect(within(resume).getByText("Saved to ready")).toBeInTheDocument();
    expect(within(resume).getByText("Code check")).toBeInTheDocument();
  });

  it("highlights the step that is running", async () => {
    await renderAgents(
      agentsView({
        resume: {
          latest_run: run({
            status: "running",
            finished_at: null,
            steps: [
              step({ node: "load_application", status: "done", summary: "Loaded the job" }),
              step({ node: "prepare_sections", status: "running" }),
            ],
          }),
        },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });

    expect(within(resume).getByText("Running")).toBeInTheDocument();
    const working = within(resume).getByText("Working…");
    expect(working.closest("li")).toHaveAttribute("aria-current", "step");
  });

  it("a step left running by a cut-off run shows as stopped", async () => {
    await renderAgents(
      agentsView({
        resume: {
          latest_run: run({
            status: "error",
            error: "Abandoned: run did not finish",
            steps: [
              step({ node: "load_application", status: "done", summary: "Loaded the job" }),
              step({ node: "prepare_sections", status: "running" }),
            ],
          }),
        },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });

    expect(within(resume).getByText("Stopped before it finished")).toBeInTheDocument();
    expect(within(resume).getByText("Abandoned: run did not finish")).toBeInTheDocument();
    expect(document.querySelector('[aria-current="step"]')).toBeNull();
  });

  it("a cut-off run with a step left running shows Failed, no took, and stopped", async () => {
    await renderAgents(
      agentsView({
        resume: {
          latest_run: run({
            status: "error",
            error: "Abandoned: run did not finish",
            finished_at: null,
            steps: [
              step({ node: "load_application", status: "done", summary: "Loaded the job" }),
              step({ node: "prepare_sections", status: "running" }),
            ],
          }),
        },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });

    expect(within(resume).getByText("Failed")).toBeInTheDocument();
    expect(within(resume).getByText(/^Last run /)).toBeInTheDocument();
    expect(within(resume).queryByText(/took/)).toBeNull();
    expect(within(resume).getByText("Stopped before it finished")).toBeInTheDocument();
  });

  it("a resumed run says it carried on", async () => {
    await renderAgents(
      agentsView({
        resume: {
          latest_run: run({
            summary: "CV saved and ready to review",
            resumed: true,
            steps: [step({ node: "save_resume", status: "done", summary: "Saved to ready" })],
          }),
        },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });

    expect(
      within(resume).getByText("Carried on from a failed run. Steps already done were not repeated."),
    ).toBeInTheDocument();
  });

  it("a run that did not resume does not say it carried on", async () => {
    await renderAgents(
      agentsView({
        resume: { latest_run: run({ summary: "CV saved and ready to review", steps: [] }) },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });

    expect(within(resume).queryByText(/Carried on from a failed run/)).toBeNull();
  });

  it("a running run with no step rows yet shows its planned steps, not the no-log line", async () => {
    await renderAgents(
      agentsView({
        resume: { latest_run: run({ status: "running", finished_at: null, steps: [] }) },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });

    expect(within(resume).queryByText("No step log for this run.")).toBeNull();
    expect(within(resume).getByRole("list")).toBeInTheDocument();
    expect(within(resume).getByText("Make the PDF")).toBeInTheDocument();
  });

  it.each([
    [0, "12:00am"],
    [12, "12:00pm"],
    [13, "1:00pm"],
  ])("the timetable shows search hour %i as %s", async (hour, text) => {
    await renderAgents(agentsView({ timetable: { search_hour: hour, scheduler_on: true } }));

    expect(screen.getByText(new RegExp(`^Daily search at ${text} `))).toBeInTheDocument();
  });

  it("agents not rebuilt yet show their last run without steps", async () => {
    await renderAgents(
      agentsView({
        lead: {
          latest_run: run({ summary: "4 new jobs, 2 shortlisted", steps: [] }),
        },
      }),
    );
    const lead = screen.getByRole("region", { name: "Job Finder" });

    expect(within(lead).getByText("4 new jobs, 2 shortlisted")).toBeInTheDocument();
    expect(
      within(lead).getByText("Its steps will show here once it is rebuilt as an agent."),
    ).toBeInTheDocument();
  });

  it("says one step, not one steps", async () => {
    await renderAgents(agentsView({ resume: { steps: [RESUME_PLAN[0]] } }));

    const resume = screen.getByRole("region", { name: "Resume" });
    expect(within(resume).getByRole("button", { name: "1 step · Show steps" })).toBeInTheDocument();
  });

  it("an old resume run with no step log says so", async () => {
    await renderAgents(
      agentsView({
        resume: { latest_run: run({ summary: "CV saved and ready to review", steps: [] }) },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });
    await userEvent.click(within(resume).getByRole("button", { name: "6 steps · Show steps" }));

    expect(within(resume).getByText("No step log for this run.")).toBeInTheDocument();
  });

  it("folds the steps of an agent that is not running", async () => {
    await renderAgents(
      agentsView({
        resume: {
          latest_run: run({
            summary: "CV saved and ready to review",
            steps: [step({ node: "save_resume", status: "done", summary: "Saved to ready" })],
          }),
        },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });
    const toggle = within(resume).getByRole("button", { name: "6 steps · Show steps" });

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(within(resume).queryByText("Make the PDF")).toBeNull();

    await userEvent.click(toggle);

    expect(within(resume).getByRole("button", { name: "Hide steps" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(resume).getByText("Make the PDF")).toBeInTheDocument();
  });

  it("keeps a failed agent's steps open", async () => {
    await renderAgents(
      agentsView({
        resume: {
          latest_run: run({
            status: "error",
            error: "Run failed",
            finished_at: null,
            steps: [step({ node: "tailor", status: "error", error: "Tailoring failed" })],
          }),
        },
      }),
    );
    const resume = screen.getByRole("region", { name: "Resume" });

    expect(within(resume).getByText("Make the PDF")).toBeInTheDocument();
    expect(within(resume).queryByRole("button", { name: /steps$|Hide steps/ })).toBeNull();
  });

  it("an agent with no runs says so", async () => {
    await renderAgents(agentsView());
    const outreach = screen.getByRole("region", { name: "Outreach" });

    expect(within(outreach).getByText("No runs yet.")).toBeInTheDocument();
  });
});
