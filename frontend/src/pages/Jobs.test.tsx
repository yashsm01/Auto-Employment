import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import type { JobList, JobRow } from "../api/jobs";
import type { components } from "../types/api";
import { mockApi, renderPage } from "../test/utils";
import Jobs from "./Jobs";

type ListOption = components["schemas"]["ListOption"];

const STATUS_OPTIONS: [string, string][] = [
  ["in_play", "In play"],
  ["shortlisted", "Shortlisted"],
  ["turned_down", "Turned down"],
  ["skipped", "Skipped by you"],
  ["closed_after_applying", "Closed after applying"],
];

/** The status choices in the order the API lists them, with the given counts (0 otherwise). */
function statusOptions(counts: Record<string, number> = {}): ListOption[] {
  return STATUS_OPTIONS.map(([value, label]) => ({ value, label, count: counts[value] ?? 0 }));
}

function job(overrides: Partial<JobRow> = {}): JobRow {
  return {
    id: "job-1",
    title: "Backend Engineer",
    company: "Kiwi Works",
    town: "Auckland",
    score: 40,
    source: "trademe",
    source_group: "Trade Me",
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
    options: {
      status: statusOptions(),
      source: [{ value: "trademe", label: "Trade Me", count: 0 }],
      town: [
        { value: "Auckland", label: "Auckland", count: 0 },
        { value: "Wellington", label: "Wellington", count: 0 },
      ],
      found: [
        { value: "7", label: "Last 7 days", count: 0 },
        { value: "30", label: "Last 30 days", count: 0 },
      ],
    },
    ...overrides,
  };
}

function fivePage(page: number, total: number): JobList {
  return jobList({
    items: Array.from({ length: 5 }, (_, index) => job({ id: `job-${index}`, title: `Role ${index}` })),
    total,
    page,
    options: { ...jobList().options, status: statusOptions({ turned_down: total }) },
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

/** The table row for a job title, once the list has loaded. */
async function rowFor(title: string): Promise<HTMLElement> {
  const row = (await screen.findByRole("link", { name: title })).closest("tr");
  if (!row) throw new Error(`No row for ${title}`);
  return row;
}

describe("Jobs page", () => {
  it("shows the job-board group, with the board under it when it differs", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({
          items: [
            job({
              id: "job-ats",
              title: "Greenhouse Role",
              source: "ats",
              source_group: "Company site",
              source_label: "Greenhouse",
            }),
            job({ id: "job-tm", title: "Trade Me Role" }),
          ],
          total: 2,
        }),
      }),
    });
    renderJobs("/jobs");

    const ats = within(await rowFor("Greenhouse Role"));
    expect(ats.getByText("Company site")).toBeInTheDocument();
    expect(ats.getByText("Greenhouse")).toBeInTheDocument();
    const tradeMe = within(await rowFor("Trade Me Role"));
    expect(tradeMe.getAllByText("Trade Me")).toHaveLength(1);
    expect(tradeMe.queryByText("Company site")).toBeNull();
  });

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
          options: { ...jobList().options, status: statusOptions({ turned_down: 2 }) },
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
    expect(outside.getByText("Harbour Data")).toBeInTheDocument();
    expect(outside.getByText("Outside New Zealand")).toBeInTheDocument();
    expect(outside.getByText("—")).toBeInTheDocument();
    expect(outside.getByText("5 Dec")).toBeInTheDocument();
    expect(outside.queryByRole("button", { name: "Shortlist anyway" })).not.toBeInTheDocument();

    const low = within(await rowFor("Platform Engineer"));
    expect(low.getByText("Scored 40, below your shortlist score of 70")).toBeInTheDocument();
    expect(low.getByRole("button", { name: "Shortlist anyway" })).toBeInTheDocument();
  });

  it("status choices show counts and filter through the address", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({
          items: [job()],
          total: 1,
          options: { ...jobList().options, status: statusOptions({ in_play: 1, turned_down: 2 }) },
        }),
      }),
    });
    renderJobs("/jobs");

    const status = await screen.findByLabelText("Status");
    expect(within(status).getByRole("option", { name: "Turned down (2)" })).toBeInTheDocument();
    expect(within(status).getByRole("option", { name: "In play (1)" })).toBeInTheDocument();

    await userEvent.selectOptions(status, "turned_down");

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
        body: jobList({
          items: [job({ id: "job-1", title: "Backend Engineer" })],
          total: 1,
          options: { ...jobList().options, status: statusOptions({ turned_down: 1 }) },
        }),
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

  it("shows Shortlisted once after Shortlist anyway", async () => {
    let shortlisted = false;
    mockApi({
      "GET /applications": () => ({
        body: jobList({
          items: [
            job({
              id: "job-1",
              title: "Backend Engineer",
              group: shortlisted ? "shortlisted" : "turned_down",
              can_shortlist: !shortlisted,
            }),
          ],
          total: 1,
          options: { ...jobList().options, status: statusOptions({ turned_down: 1 }) },
        }),
      }),
      "POST /applications/job-1/shortlist": () => {
        shortlisted = true;
        return { body: { id: "job-1", status: "shortlisted" } };
      },
    });
    renderJobs("/jobs");
    const row = within(await rowFor("Backend Engineer"));

    await userEvent.click(await row.findByRole("button", { name: "Shortlist anyway" }));

    await waitFor(() =>
      expect(
        screen.getAllByText("Shortlisted", { selector: "td *, td" }),
      ).toHaveLength(1),
    );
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
          options: { ...jobList().options, status: statusOptions({ turned_down: 2 }) },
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
    // The first request is filtered and matches nothing; after Clear the jobs are there again.
    let requests = 0;
    mockApi({
      "GET /applications": () => {
        requests += 1;
        if (requests === 1) {
          return {
            body: jobList({ total: 0, options: { ...jobList().options, status: statusOptions({ turned_down: 3 }) } }),
          };
        }
        return { body: fivePage(1, 3) };
      },
    });
    renderJobs("/jobs?status=turned_down&q=zzz");

    await userEvent.click(await screen.findByRole("button", { name: "Clear filters" }));

    expect(screen.getByTestId("address").textContent).toBe("");
    expect(screen.getByLabelText("Search title or company")).toHaveValue("");
    expect(screen.getByLabelText("Status")).toHaveValue("");
  });

  it("page past the end says so and Go to page 1 requests page 1 (Review Focus 5)", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({ items: [], total: 30, page: 9, options: { ...jobList().options, status: statusOptions({ turned_down: 30 }) } }),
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
        body: jobList({ items: [job()], total: 1, options: { ...jobList().options, status: statusOptions({ turned_down: 1 }) } }),
      }),
    });
    renderJobs("/jobs");

    await userEvent.type(await screen.findByLabelText("From"), "40");
    await userEvent.type(screen.getByLabelText("To"), "70");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(lastJobsQuery().get("min_score")).toBe("40"));
    expect(lastJobsQuery().get("max_score")).toBe("70");
    expect(screen.getByTestId("address").textContent).toBe("?min=40&max=70");
  });

  it("refuses a score above 100", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({ items: [job()], total: 1, options: { ...jobList().options, status: statusOptions({ turned_down: 1 }) } }),
      }),
    });
    renderJobs("/jobs");
    await screen.findByText("5 Dec");
    const requests = vi.mocked(fetch).mock.calls.length;

    await userEvent.type(screen.getByLabelText("From"), "120");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(await screen.findByText("Use a score from 0 to 100")).toBeInTheDocument();
    expect(vi.mocked(fetch).mock.calls.length).toBe(requests);
    expect(screen.getByTestId("address").textContent).toBe("");
  });

  it("keeps the old rows with Updating… while filters change", async () => {
    let release: () => void = () => {};
    let requests = 0;
    mockApi({
      "GET /applications": () => {
        requests += 1;
        if (requests === 1) {
          return { body: jobList({ items: [job({ id: "job-1", title: "Backend Engineer" })], total: 1, options: { ...jobList().options, status: statusOptions({ turned_down: 1 }) } }) };
        }
        return new Promise((resolve) => {
          release = () => resolve({ body: jobList({ items: [job({ id: "job-2", title: "Data Engineer" })], total: 1, options: { ...jobList().options, status: statusOptions({ turned_down: 1 }) } }) });
        });
      },
    });
    renderJobs("/jobs");
    await rowFor("Backend Engineer");

    await userEvent.selectOptions(screen.getByLabelText("Source"), "trademe");

    expect(await screen.findByText("Updating…")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Backend Engineer" })).toBeInTheDocument();

    release();

    expect(await screen.findByRole("link", { name: "Data Engineer" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Updating…")).not.toBeInTheDocument());
  });

  it("sorts by clicking the Score heading", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({ items: [job()], total: 1, options: { ...jobList().options, status: statusOptions({ turned_down: 1 }) } }),
      }),
    });
    renderJobs("/jobs");
    await rowFor("Backend Engineer");
    const table = screen.getByRole("table", { name: "Jobs" });

    await userEvent.click(within(table).getByRole("button", { name: "Score" }));

    await waitFor(() => expect(lastJobsQuery().get("sort")).toBe("score"));

    await userEvent.click(within(table).getByRole("button", { name: "Score" }));

    await waitFor(() => expect(lastJobsQuery().get("dir")).toBe("asc"));
    expect(lastJobsQuery().get("sort")).toBe("score");
  });

  it("drops a score outside 0 to 100 from the address so the API never gets it", async () => {
    mockApi({
      "GET /applications": () => ({
        body: jobList({ items: [job()], total: 1, options: { ...jobList().options, status: statusOptions({ turned_down: 1 }) } }),
      }),
    });
    renderJobs("/jobs?min=150&max=-3");

    await screen.findByText("5 Dec");

    expect(lastJobsQuery().has("min_score")).toBe(false);
    expect(lastJobsQuery().has("max_score")).toBe(false);
  });
});
