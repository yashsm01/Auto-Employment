import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import type { JobList, JobRow } from "../api/jobs";
import { mockApi, renderPage } from "../test/utils";
import Jobs from "./Jobs";

const NO_COUNTS = {
  all: 0,
  in_play: 0,
  shortlisted: 0,
  turned_down: 0,
  skipped: 0,
  closed_after_applying: 0,
};

function job(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: "job-1",
    title: "Backend Engineer",
    company: "Kiwi Works",
    town: "Auckland",
    score: 40,
    source: "trademe",
    source_label: "Trade Me",
    url: "https://example.invalid/job-1",
    found_at: "2026-12-05T09:00:00Z",
    group: "turned_down",
    status: "closed",
    reason: "Scored 40, below your shortlist score of 70",
    can_shortlist: true,
    ...overrides,
  };
}

function jobList(overrides: Partial<JobList> = {}): JobList {
  return {
    items: [],
    total: 0,
    page: 1,
    page_size: 25,
    counts: NO_COUNTS,
    sources: [{ value: "trademe", label: "Trade Me" }],
    towns: ["Auckland", "Wellington"],
    ...overrides,
  };
}

function fivePage(page: number, total: number): JobList {
  return jobList({
    items: Array.from({ length: 5 }, (_, index) => job({ id: `job-${index}`, title: `Role ${index}` })),
    total,
    page,
    counts: { ...NO_COUNTS, all: total, turned_down: total },
  });
}

/** The query string of the most recent GET /applications request. */
function lastJobsQuery(): URLSearchParams {
  const urls = vi
    .mocked(fetch)
    .mock.calls.map(([url]) => new URL(String(url)))
    .filter((url) => url.pathname === "/applications");
  return urls[urls.length - 1].searchParams;
}

function Address() {
  const { search } = useLocation();
  return <output data-testid="address">{search}</output>;
}

function renderJobs(route: string) {
  return renderPage(
    <>
      <Jobs />
      <Address />
    </>,
    route,
  );
}

/** The list row for a job title, once the list has loaded. */
async function rowFor(title: string): Promise<HTMLElement> {
  const row = (await screen.findByRole("link", { name: title })).closest("li");
  if (!row) throw new Error(`No row for ${title}`);
  return row;
}

describe("Jobs page", () => {
  it("lists jobs with their reasons", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({
          items: [
            job({
              id: "job-outside",
              title: "Data Analyst",
              company: "Harbour Data",
              town: "Wellington",
              score: null,
              source_label: "Gmail alerts",
              reason: "Outside New Zealand",
              can_shortlist: false,
            }),
            job({ id: "job-low", title: "Platform Engineer" }),
          ],
          total: 2,
          counts: { ...NO_COUNTS, all: 2, turned_down: 2 },
        }),
      }),
    });
    renderJobs("/jobs");

    expect(await screen.findByRole("link", { name: "Data Analyst" })).toHaveAttribute(
      "href",
      "/jobs/job-outside",
    );
    expect(screen.getByRole("link", { name: "Platform Engineer" })).toHaveAttribute(
      "href",
      "/jobs/job-low",
    );

    const outside = within(await rowFor("Data Analyst"));
    expect(outside.getByText("Outside New Zealand")).toBeInTheDocument();
    expect(outside.getByText("—")).toBeInTheDocument();
    expect(outside.getByText(/Found 5 Dec 2026/)).toBeInTheDocument();
    expect(outside.queryByRole("button", { name: "Shortlist anyway" })).not.toBeInTheDocument();

    const low = within(await rowFor("Platform Engineer"));
    expect(low.getByText("Scored 40, below your shortlist score of 70")).toBeInTheDocument();
    expect(low.getByRole("button", { name: "Shortlist anyway" })).toBeInTheDocument();
  });

  it("status tabs show counts and filter through the address", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({
          items: [job()],
          total: 1,
          counts: { ...NO_COUNTS, all: 3, in_play: 1, turned_down: 2 },
        }),
      }),
    });
    renderJobs("/jobs");

    const turnedDown = await screen.findByRole("button", { name: "Turned down (2)" });
    expect(screen.getByRole("button", { name: "All (3)" })).toHaveAttribute("aria-pressed", "true");
    expect(turnedDown).toHaveAttribute("aria-pressed", "false");

    await userEvent.click(turnedDown);

    expect(turnedDown).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "All (3)" })).toHaveAttribute("aria-pressed", "false");
    await waitFor(() => expect(lastJobsQuery().get("status")).toBe("turned_down"));
    expect(screen.getByTestId("address")).toHaveTextContent("status=turned_down");
  });

  it("changing a filter goes back to page 1", async () => {
    mockApi({ "GET /applications": () => ({ body: fivePage(2, 30) }) });
    renderJobs("/jobs?page=2");
    await screen.findByText("Showing 26–30 of 30");

    await userEvent.selectOptions(screen.getByLabelText("Source"), "trademe");

    await waitFor(() => expect(lastJobsQuery().get("source")).toBe("trademe"));
    expect(lastJobsQuery().has("page")).toBe(false);
    expect(screen.getByTestId("address").textContent).not.toContain("page=");
  });

  it("paging line and buttons", async () => {
    mockApi({ "GET /applications": () => ({ body: fivePage(2, 30) }) });
    renderJobs("/jobs?page=2");

    expect(await screen.findByText("Showing 26–30 of 30")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

    await userEvent.click(screen.getByRole("button", { name: "Previous" }));

    await waitFor(() => expect(lastJobsQuery().has("page")).toBe(false));
    expect(screen.getByTestId("address").textContent).not.toContain("page=");
  });

  it("shortlist anyway posts once, disables the button while pending, then shows Shortlisted", async () => {
    let release: () => void = () => {};
    const calls = mockApi({
      "GET /applications": () => ({
        body: jobList({ items: [job({ id: "job-1", title: "Backend Engineer" })], total: 1, counts: { ...NO_COUNTS, all: 1, turned_down: 1 } }),
      }),
      "POST /applications/job-1/shortlist": () =>
        new Promise((resolve) => {
          release = () => resolve({ body: { id: "job-1", status: "shortlisted" } });
        }),
    });
    renderJobs("/jobs");
    const row = within(await rowFor("Backend Engineer"));
    const button = await row.findByRole("button", { name: "Shortlist anyway" });

    // A double click: the second click lands while the first request is still pending.
    await userEvent.dblClick(button);

    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
    await waitFor(() => expect(button).toBeDisabled());

    release();

    expect(await row.findByText("Shortlisted")).toBeInTheDocument();
    expect(row.queryByRole("button", { name: "Shortlist anyway" })).not.toBeInTheDocument();
    expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("a 409 shows the API message in its own row only (Review Focus 4)", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({
          items: [
            job({ id: "job-1", title: "Backend Engineer" }),
            job({ id: "job-2", title: "Data Engineer" }),
          ],
          total: 2,
          counts: { ...NO_COUNTS, all: 2, turned_down: 2 },
        }),
      }),
      "POST /applications/job-1/shortlist": () => ({
        status: 409,
        body: { detail: "Only a turned-down or skipped job can be shortlisted." },
      }),
    });
    renderJobs("/jobs");

    const backend = within(await rowFor("Backend Engineer"));
    await userEvent.click(await backend.findByRole("button", { name: "Shortlist anyway" }));

    expect(
      await backend.findByText("Only a turned-down or skipped job can be shortlisted."),
    ).toBeInTheDocument();
    expect(within(await rowFor("Data Engineer")).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("no jobs at all", async () => {
    mockApi({ "GET /applications": () => ({ body: jobList() }) });
    renderJobs("/jobs");

    expect(await screen.findByText("No jobs found yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Run a search from the Pipeline" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("no jobs match these filters when the filters leave nothing (counts ignore status only)", async () => {
    mockApi({ "GET /applications": () => ({ body: jobList() }) });
    renderJobs("/jobs?q=zzz&status=turned_down");

    expect(await screen.findByText("No jobs match these filters")).toBeInTheDocument();
    expect(screen.queryByText("No jobs found yet")).not.toBeInTheDocument();
  });

  it("filters match nothing: Clear filters empties the address and the search box", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({ total: 0, counts: { ...NO_COUNTS, all: 3, turned_down: 3 } }),
      }),
    });
    renderJobs("/jobs?status=turned_down&q=zzz");

    await userEvent.click(await screen.findByRole("button", { name: "Clear filters" }));

    expect(screen.getByTestId("address").textContent).toBe("");
    expect(screen.getByLabelText("Search title or company")).toHaveValue("");
    expect(screen.getByRole("button", { name: "All (3)" })).toHaveAttribute("aria-pressed", "true");
  });

  it("page past the end says so and Go to page 1 requests page 1 (Review Focus 5)", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({ items: [], total: 30, page: 9, counts: { ...NO_COUNTS, all: 30 } }),
      }),
    });
    renderJobs("/jobs?page=9");

    expect(await screen.findByText("This page is past the end of the list.")).toBeInTheDocument();
    expect(screen.queryByText("No jobs found yet")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Go to page 1" }));

    await waitFor(() => expect(lastJobsQuery().has("page")).toBe(false));
  });

  it("score range applies on Apply", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({ items: [job()], total: 1, counts: { ...NO_COUNTS, all: 1, turned_down: 1 } }),
      }),
    });
    renderJobs("/jobs");

    await userEvent.type(await screen.findByLabelText("Score from"), "40");
    await userEvent.type(screen.getByLabelText("to"), "70");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(lastJobsQuery().get("min_score")).toBe("40"));
    expect(lastJobsQuery().get("max_score")).toBe("70");
    expect(screen.getByTestId("address").textContent).toBe("?min=40&max=70");
  });

  it("drops a score outside 0 to 100 from the address so the API never gets it", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({ items: [job()], total: 1, counts: { ...NO_COUNTS, all: 1, turned_down: 1 } }),
      }),
    });
    renderJobs("/jobs?min=150&max=-3");

    await screen.findByText(/Found 5 Dec 2026/);

    expect(lastJobsQuery().has("min_score")).toBe(false);
    expect(lastJobsQuery().has("max_score")).toBe(false);
  });
});
