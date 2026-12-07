import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { Pipeline as PipelineData } from "../api/pipeline";
import type { ProfileView } from "../api/profile";
import { mockApi, renderPage } from "../test/utils";
import Pipeline from "./Pipeline";

function pipeline(isExample = false, shortlisted = 1): PipelineData {
  const cards = Array.from({ length: shortlisted }, (_, index) => ({
    id: `a${index}`,
    title: `Python Developer ${index + 1}`,
    company: "Freight Tech",
    city: "Auckland",
    score: 87,
    meta: "Matched: Python",
    source: "Employer website via Google Maps",
    is_example: isExample,
  }));
  return {
    stats: { found_today: 34, shortlisted, ready_to_send: 2, replies_this_week: 1 },
    last_run_at: "2026-11-24T07:00:00Z",
    last_sources: [
      { source: "Google Maps", jobs: 0, status: "ok", detail: "Found 12 employers to check" },
      { source: "Employer websites via Google Maps", jobs: 3, status: "ok", detail: null },
      { source: "Gmail job alerts", jobs: 0, status: "error", detail: "gmail: HTTP 500" },
      { source: "Trade Me", jobs: 0, status: "not_connected", detail: null },
    ],
    columns: [
      { key: "shortlisted", name: "Shortlisted", count: shortlisted, cards },
      { key: "resume_ready", name: "Resume ready", count: 0, cards: [] },
      { key: "sent", name: "Sent", count: 0, cards: [] },
      { key: "followed_up", name: "Followed up", count: 0, cards: [] },
      { key: "replied", name: "Replied", count: 0, cards: [] },
    ],
  };
}

const searchPlan = () => ({
  body: {
    cv_name: "Example CV",
    search_words: ["warehouse operator"],
    words_from: "cv",
    place_labels: ["Canterbury (region)"],
    salary_min: null,
    avoid_keywords: [],
    shortlist_threshold: 70,
    sources: [{ key: "gmail", label: "Gmail job alerts", state: "ready", detail: null }],
    problems: [],
  },
});

const runReply = (output: Record<string, unknown>, status = "ok", error: string | null = null) => ({
  body: { id: "r1", status, output, error },
});

describe("Pipeline", () => {
  it("shows the stats", async () => {
    mockApi({ "GET /pipeline": () => ({ body: pipeline() }) });
    renderPage(<Pipeline />);

    const stat = (await screen.findByText("Found today")).parentElement!;

    expect(within(stat).getByText("34")).toBeInTheDocument();
  });

  it("puts each card in its column", async () => {
    mockApi({ "GET /pipeline": () => ({ body: pipeline() }) });
    renderPage(<Pipeline />);

    const column = await screen.findByRole("region", { name: "Shortlisted" });

    expect(within(column).getByText("Python Developer 1")).toBeInTheDocument();
    expect(within(column).getByText("Freight Tech · Auckland")).toBeInTheDocument();
    expect(
      within(screen.getByRole("region", { name: "Sent" })).queryByText("Python Developer 1"),
    ).toBeNull();
  });

  it("runs a search and refreshes the board", async () => {
    let current = pipeline(false, 1);
    const calls = mockApi({
      "GET /pipeline": () => ({ body: current }),
      "GET /runs/lead/plan": searchPlan,
      "POST /runs/lead": () => {
        current = pipeline(false, 2);
        return runReply({ new_jobs: 5, shortlisted: 1, errors: [] });
      },
    });
    const user = userEvent.setup();
    renderPage(<Pipeline />);
    await screen.findByText("Python Developer 1");

    await user.click(screen.getByRole("button", { name: "Run search now" }));
    await user.click(await screen.findByRole("button", { name: "Search with these" }));

    expect(await screen.findByRole("status")).toHaveTextContent("5 new jobs, 1 shortlisted");
    expect(await screen.findByText("Python Developer 2")).toBeInTheDocument();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("run search now asks first", async () => {
    const calls = mockApi({
      "GET /pipeline": () => ({ body: pipeline() }),
      "GET /runs/lead/plan": searchPlan,
      "POST /runs/lead": () => runReply({ new_jobs: 0, shortlisted: 0, errors: [] }),
    });
    const user = userEvent.setup();
    renderPage(<Pipeline />);
    await screen.findByText("Python Developer 1");

    await user.click(screen.getByRole("button", { name: "Run search now" }));

    expect(await screen.findByRole("dialog", { name: "Search with these settings?" })).toBeInTheDocument();
    expect(calls.some((call) => call.method === "POST")).toBe(false);

    await user.click(screen.getByRole("button", { name: "Search with these" }));

    expect(await screen.findByRole("status")).toHaveTextContent("0 new jobs");
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("shows the saved-settings note after changing settings and searching", async () => {
    const profile: ProfileView = {
      is_example: false,
      filename: "resume.pdf",
      titles: ["Warehouse Operator"],
      skills: [],
      tools: [],
      industries: [],
      seniority: null,
      search_queries: ["warehouse operator"],
      regions: ["Auckland"],
      work_rights: null,
      salary_min: null,
      avoid_keywords: [],
      shortlist_threshold: 70,
      boards: [],
      connections: { claude: true, gemini: false, trademe: false, gmail: true, places: false, tavily: false },
      warning: null,
      contact: { name: null, email: null, phone: null },
      closed_outside_areas: 0,
      reopened: 0,
    };
    mockApi({
      "GET /pipeline": () => ({ body: pipeline() }),
      "GET /runs/lead/plan": searchPlan,
      "GET /profile": () => ({ body: profile }),
      "GET /profile/places": () => ({ body: [] }),
      "PUT /profile/search": () => ({ body: { ...profile, closed_outside_areas: 1 } }),
      "POST /runs/lead": () => runReply({ new_jobs: 0, shortlisted: 0, errors: [] }),
    });
    const user = userEvent.setup();
    renderPage(<Pipeline />);
    await screen.findByText("Python Developer 1");

    await user.click(screen.getByRole("button", { name: "Run search now" }));
    await user.click(await screen.findByRole("button", { name: "Change settings" }));
    await user.click(await screen.findByRole("button", { name: "Save and search" }));

    expect(
      await screen.findByText("Saved. 1 open job outside your places was closed."),
    ).toBeInTheDocument();
  });

  it("warns when a source failed but the run finished", async () => {
    mockApi({
      "GET /pipeline": () => ({ body: pipeline() }),
      "GET /runs/lead/plan": searchPlan,
      "POST /runs/lead": () => runReply({ new_jobs: 0, shortlisted: 0, errors: ["trademe: HTTP 401"] }),
    });
    const user = userEvent.setup();
    renderPage(<Pipeline />);
    await screen.findByText("Python Developer 1");

    await user.click(screen.getByRole("button", { name: "Run search now" }));
    await user.click(await screen.findByRole("button", { name: "Search with these" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("trademe: HTTP 401");
  });

  it("shows the error when a run fails", async () => {
    mockApi({
      "GET /pipeline": () => ({ body: pipeline() }),
      "GET /runs/lead/plan": searchPlan,
      "POST /runs/lead": () => runReply({}, "error", "RuntimeError: model unavailable"),
    });
    const user = userEvent.setup();
    renderPage(<Pipeline />);
    await screen.findByText("Python Developer 1");

    await user.click(screen.getByRole("button", { name: "Run search now" }));
    await user.click(await screen.findByRole("button", { name: "Search with these" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("model unavailable");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("tells the user when a search is already running", async () => {
    mockApi({
      "GET /pipeline": () => ({ body: pipeline() }),
      "GET /runs/lead/plan": searchPlan,
      "POST /runs/lead": () => ({
        status: 409,
        body: { detail: "The lead search is already running" },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Pipeline />);
    await screen.findByText("Python Developer 1");

    await user.click(screen.getByRole("button", { name: "Run search now" }));
    await user.click(await screen.findByRole("button", { name: "Search with these" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("already running");
  });

  it("shows where each job came from", async () => {
    mockApi({ "GET /pipeline": () => ({ body: pipeline() }) });
    renderPage(<Pipeline />);

    const column = await screen.findByRole("region", { name: "Shortlisted" });

    expect(within(column).getByText("Employer website via Google Maps")).toBeInTheDocument();
  });

  it("links each number box to its page", async () => {
    mockApi({ "GET /pipeline": () => ({ body: pipeline() }) });
    renderPage(<Pipeline />);

    await screen.findByText("Found today");

    expect(screen.getByRole("link", { name: "See jobs" })).toHaveAttribute("href", "/jobs");
    expect(screen.getByRole("link", { name: "Open shortlist" })).toHaveAttribute("href", "/shortlist");
    expect(screen.getByRole("link", { name: "Review resumes" })).toHaveAttribute("href", "/resumes");
    expect(screen.getByRole("link", { name: "See replies" })).toHaveAttribute(
      "href",
      "/activity?period=week&kind=replies",
    );
  });

  it("folds where the last search looked into one line", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /pipeline": () => ({ body: pipeline() }) });
    renderPage(<Pipeline />);

    const list = await screen.findByRole("region", { name: "Where the last search looked" });

    expect(
      within(list).getByText("The last search read 3 jobs from 4 sources."),
    ).toBeInTheDocument();
    expect(within(list).queryByText("Google Maps")).toBeNull();
    const toggle = within(list).getByRole("button", { name: "Show where it looked" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);

    expect(within(list).getByRole("button", { name: "Hide where it looked" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(within(list).getByText("Google Maps")).toBeInTheDocument();
  });

  it("uses singular words for one job from one source", async () => {
    mockApi({
      "GET /pipeline": () => ({
        body: {
          ...pipeline(),
          last_sources: [{ source: "Trade Me", jobs: 1, status: "ok", detail: null }],
        },
      }),
    });
    renderPage(<Pipeline />);

    const list = await screen.findByRole("region", { name: "Where the last search looked" });

    expect(within(list).getByText("The last search read 1 job from 1 source.")).toBeInTheDocument();
  });

  it("shows five cards per column and links the rest", async () => {
    mockApi({ "GET /pipeline": () => ({ body: pipeline(false, 8) }) });
    renderPage(<Pipeline />);

    const column = await screen.findByRole("region", { name: "Shortlisted" });

    expect(within(column).getByText("Python Developer 5")).toBeInTheDocument();
    expect(within(column).queryByText("Python Developer 6")).toBeNull();
    expect(within(column).getByRole("link", { name: "+ 3 more" })).toHaveAttribute(
      "href",
      "/shortlist",
    );
  });

  it("lists every place the last search looked", async () => {
    const user = userEvent.setup();
    mockApi({ "GET /pipeline": () => ({ body: pipeline() }) });
    renderPage(<Pipeline />);

    const list = await screen.findByRole("region", { name: "Where the last search looked" });
    await user.click(within(list).getByRole("button", { name: "Show where it looked" }));
    const row = (name: string) => within(list).getByText(name).parentElement!;

    expect(row("Google Maps")).toHaveTextContent("Found 12 employers to check");
    expect(row("Employer websites via Google Maps")).toHaveTextContent("3 jobs");
    expect(row("Gmail job alerts")).toHaveTextContent("gmail: HTTP 500");
    expect(row("Trade Me")).toHaveTextContent("Not connected");
  });

  it("explains how to connect a source instead of reporting a failure", async () => {
    mockApi({
      "GET /pipeline": () => ({ body: pipeline() }),
      "GET /runs/lead/plan": searchPlan,
      "POST /runs/lead": () =>
        runReply({
          new_jobs: 0,
          shortlisted: 0,
          errors: ["No job sources are connected yet. Connect Google Maps."],
        }),
    });
    const user = userEvent.setup();
    renderPage(<Pipeline />);
    await screen.findByText("Python Developer 1");

    await user.click(screen.getByRole("button", { name: "Run search now" }));
    await user.click(await screen.findByRole("button", { name: "Search with these" }));

    expect(await screen.findByRole("status")).toHaveTextContent("No job sources are connected");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("link", { name: "Find nearby employers" })).toHaveAttribute(
      "href",
      "/employers",
    );
  });

  it("labels example data", async () => {
    mockApi({ "GET /pipeline": () => ({ body: pipeline(true) }) });
    renderPage(<Pipeline />);

    expect(await screen.findByText("Example data")).toBeInTheDocument();
  });

  it("does not label real data as an example", async () => {
    mockApi({ "GET /pipeline": () => ({ body: pipeline(false) }) });
    renderPage(<Pipeline />);
    await screen.findByText("Python Developer 1");

    expect(screen.queryByText("Example data")).not.toBeInTheDocument();
  });

  it("shows a load failure", async () => {
    mockApi({ "GET /pipeline": () => ({ status: 500, body: { detail: "Database down" } }) });
    renderPage(<Pipeline />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Database down");
  });
});
