import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { Shortlist as ShortlistReply, ShortlistItem } from "../api/pipeline";
import { mockApi, renderPage } from "../test/utils";
import Shortlist from "./Shortlist";

function item(overrides: Partial<ShortlistItem> = {}): ShortlistItem {
  return {
    id: "a1",
    score: 87,
    title: "Junior Python Developer",
    company: "Freight Tech",
    city: "Auckland",
    salary: "NZ$75–85k",
    source: "Trade Me",
    source_group: "Trade Me",
    matched_skills: ["Python", "FastAPI"],
    missing_skills: ["AWS"],
    reason: "Your API work matches their platform.",
    url: "https://example.invalid/job",
    is_example: false,
    required_covered: 0,
    required_total: 0,
    requirements_split: false,
    ...overrides,
  };
}

const analyst = () =>
  item({ id: "a2", score: 74, title: "Data Analyst", city: "Wellington", url: null });

/** A list reply for the items, with no filter choices unless the test gives some. */
function reply(items: ShortlistItem[], overrides: Partial<ShortlistReply> = {}): ShortlistReply {
  return {
    items,
    total: items.length,
    page: 1,
    page_size: 25,
    options: { place: [], source: [] },
    ...overrides,
  };
}

function withItems(items: ShortlistItem[], decision?: () => { status?: number; body: unknown }) {
  let current = items;
  const routes: Record<string, (body: unknown) => { status?: number; body: unknown }> = {
    "GET /shortlist": () => ({ body: reply(current) }),
  };
  for (const entry of items) {
    routes[`POST /applications/${entry.id}/decision`] = (body) => {
      const replyOverride = decision?.();
      if (replyOverride) return replyOverride;
      current = current.filter((candidate) => candidate.id !== entry.id);
      const action = (body as { action: string }).action;
      return { body: { id: entry.id, status: action === "approve" ? "tailoring" : "closed" } };
    };
  }
  return mockApi(routes);
}

/** The query string of every GET /shortlist request, in order. */
function listUrls(): URL[] {
  return vi
    .mocked(globalThis.fetch)
    .mock.calls.filter(([, init]) => (init?.method ?? "GET") === "GET")
    .map(([url]) => new URL(String(url)))
    .filter((url) => url.pathname === "/shortlist");
}

/** The table row for a job title, once the list has loaded. */
async function rowFor(title: string): Promise<HTMLElement> {
  const row = (await screen.findByText(title)).closest("tr");
  if (!row) throw new Error(`No row for ${title}`);
  return row;
}

describe("Shortlist", () => {
  it("shows each job's score, place, salary, skills and source in a table", async () => {
    withItems([
      item({ required_covered: 2, required_total: 3, requirements_split: true }),
      analyst(),
      item({ id: "a3", title: "Platform Lead", required_covered: 1, required_total: 4 }),
    ]);
    renderPage(<Shortlist />);

    const first = within(await rowFor("Junior Python Developer"));
    expect(first.getByText("87")).toBeInTheDocument();
    expect(first.getByText("Freight Tech")).toBeInTheDocument();
    expect(first.getByText("Auckland")).toBeInTheDocument();
    expect(first.getByText("NZ$75–85k")).toBeInTheDocument();
    expect(first.getByText("2 of 3 required")).toBeInTheDocument();
    expect(first.getByText("Trade Me")).toBeInTheDocument();
    expect(within(await rowFor("Data Analyst")).queryByText(/ of /)).toBeNull();
    expect(within(await rowFor("Platform Lead")).getByText("1 of 4 in the ad")).toBeInTheDocument();
  });

  it("shows the job-board group, with the board under it when it differs", async () => {
    withItems([
      item({ title: "Greenhouse Role", source: "Greenhouse", source_group: "Company site" }),
      item({ id: "a2", title: "Trade Me Role", source: "Trade Me", source_group: "Trade Me" }),
    ]);
    renderPage(<Shortlist />);

    const ats = within(await rowFor("Greenhouse Role"));
    expect(ats.getByText("Company site")).toBeInTheDocument();
    expect(ats.getByText("Greenhouse")).toBeInTheDocument();
    const tradeMe = within(await rowFor("Trade Me Role"));
    expect(tradeMe.getAllByText("Trade Me")).toHaveLength(1);
    expect(tradeMe.queryByText("Company site")).toBeNull();
  });

  it("opens a row to show the skills and the reason", async () => {
    withItems([item()]);
    const user = userEvent.setup();
    renderPage(<Shortlist />);

    await user.click(
      await screen.findByRole("button", { name: "Show details for Junior Python Developer" }),
    );

    expect(await screen.findByText("Missing: AWS")).toBeInTheDocument();
    expect(screen.getByText("FastAPI")).toBeInTheDocument();
    expect(screen.getByText("Your API work matches their platform.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /view post/i })).toHaveAttribute(
      "href",
      "https://example.invalid/job",
    );
  });

  it("filters by place on the server", async () => {
    mockApi({
      "GET /shortlist": () => ({
        body: reply([item({ city: "Invercargill" })], {
          options: { place: [{ value: "Invercargill", label: "Invercargill", count: 1 }], source: [] },
        }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Shortlist />);
    await screen.findByText("Junior Python Developer");

    await user.selectOptions(screen.getByLabelText("Place"), "Invercargill");

    await waitFor(() => expect(listUrls().at(-1)?.searchParams.get("place")).toBe("Invercargill"));
  });

  it("goes back a page after approving the last job on it", async () => {
    mockApi({
      "GET /shortlist": () => ({ body: reply([item()], { total: 26, page: 2 }) }),
      "POST /applications/a1/decision": () => ({ body: { id: "a1", status: "tailoring" } }),
    });
    const user = userEvent.setup();
    renderPage(<Shortlist />, "/shortlist?page=2");

    await user.click(await screen.findByRole("button", { name: "Approve Junior Python Developer" }));

    await waitFor(() => expect(listUrls().at(-1)?.searchParams.has("page")).toBe(false));
    expect(listUrls()[0].searchParams.get("page")).toBe("2");
  });

  it("approves a job and removes it from the list", async () => {
    const calls = withItems([item(), analyst()]);
    const user = userEvent.setup();
    renderPage(<Shortlist />);

    await user.click(
      await screen.findByRole("button", { name: "Approve Junior Python Developer" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Approved Junior Python Developer. It is waiting for resume tailoring.",
    );
    expect(screen.queryByText("Junior Python Developer")).toBeNull();
    expect(calls).toContainEqual({
      method: "POST",
      path: "/applications/a1/decision",
      body: { action: "approve" },
    });
  });

  it("skips a job", async () => {
    const calls = withItems([item()]);
    const user = userEvent.setup();
    renderPage(<Shortlist />);

    await user.click(await screen.findByRole("button", { name: "Skip Junior Python Developer" }));

    expect(await screen.findByRole("status")).toHaveTextContent("Skipped Junior Python Developer");
    expect(calls).toContainEqual({
      method: "POST",
      path: "/applications/a1/decision",
      body: { action: "skip" },
    });
  });

  it("keeps the job and shows the error when a decision fails", async () => {
    withItems([item()], () => ({ status: 409, body: { detail: "Application is already closed" } }));
    const user = userEvent.setup();
    renderPage(<Shortlist />);

    await user.click(
      await screen.findByRole("button", { name: "Approve Junior Python Developer" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Application is already closed");
    expect(screen.getByText("Junior Python Developer")).toBeInTheDocument();
  });

  it("labels example data", async () => {
    withItems([item({ is_example: true })]);
    renderPage(<Shortlist />);

    expect(await screen.findByText("Example data")).toBeInTheDocument();
  });

  it("does not label real jobs as example data", async () => {
    withItems([item()]);
    renderPage(<Shortlist />);
    await screen.findByText("Junior Python Developer");

    expect(screen.queryByText("Example data")).not.toBeInTheDocument();
  });

  it("explains an empty shortlist", async () => {
    withItems([]);
    renderPage(<Shortlist />);

    expect(
      await screen.findByText(
        "No jobs on your shortlist right now. Run a search from the Pipeline page.",
      ),
    ).toBeInTheDocument();
  });

  it("says no jobs match when the filters match nothing, and offers Clear filters", async () => {
    mockApi({ "GET /shortlist": () => ({ body: reply([], { total: 0 }) }) });
    renderPage(<Shortlist />, "/shortlist?place=Nowhere");

    expect(await screen.findByText("No jobs match these filters")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeInTheDocument();
  });

  it("shows a load failure instead of an empty list", async () => {
    mockApi({ "GET /shortlist": () => ({ status: 500, body: { detail: "Database down" } }) });
    renderPage(<Shortlist />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Database down");
    expect(screen.queryByText(/no jobs on your shortlist/i)).not.toBeInTheDocument();
  });
});
