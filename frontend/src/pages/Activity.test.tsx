import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ActivityItem, ActivityView } from "../api/activity";
import { mockApi, renderPage } from "../test/utils";
import Activity, { searchReadLine } from "./Activity";

function view(overrides: Partial<ActivityView> = {}): ActivityView {
  return {
    items: [],
    total: 0,
    page: 1,
    page_size: 25,
    options: {},
    summary: {
      emails_sent: 0,
      follow_ups_sent: 0,
      replies: 0,
      bounces: 0,
      whatsapp_sent: 0,
      whatsapp_failed: 0,
      whatsapp_to_employers: 0,
    },
    coming_up: { queued: [], follow_ups_due: [], waiting_for_email: [] },
    ...overrides,
  };
}

/** A list reply whose items are the whole list, with no filter choices unless given. */
function listed(items: ActivityItem[], overrides: Partial<ActivityView> = {}): ActivityView {
  return view({ items, total: items.length, ...overrides });
}

function searchItem(overrides: Partial<ActivityItem> = {}): ActivityItem {
  return {
    kind: "search",
    at: "2026-11-28T09:00:00Z",
    status: "ok",
    application_id: null,
    application_kind: null,
    job_title: null,
    company: null,
    to: null,
    subject: null,
    job_source: null,
    address_source: null,
    invited_in: null,
    approved_by: null,
    follow_up_number: null,
    text: null,
    error: null,
    sources: [],
    shortlisted: null,
    fetched: null,
    dropped: {},
    ...overrides,
  };
}

describe("searchReadLine", () => {
  it("says what the search read and what it dropped", () => {
    const item = searchItem({
      fetched: 132,
      dropped: { already_seen: 130, wrong_region: 2 },
    });

    expect(searchReadLine(item)).toBe("Read 132 jobs: 130 already seen, 2 outside your places.");
  });

  it("uses the singular and omits the drops when nothing was dropped", () => {
    expect(searchReadLine(searchItem({ fetched: 1, dropped: {} }))).toBe("Read 1 job.");
  });

  it("gives nothing when the run has no fetched count", () => {
    expect(searchReadLine(searchItem({ fetched: null }))).toBeNull();
  });
});

const emailItem = {
  kind: "email" as const,
  at: "2026-11-28T09:25:00Z",
  status: "sent",
  application_id: "a1",
  application_kind: "advert" as const,
  job_title: "Data Engineer",
  company: "Example Freight Tech",
  to: "jobs@example.co.nz",
  subject: "Application: Data Engineer",
  job_source: "Trade Me",
  address_source: "the advert",
  approved_by: "auto" as const,
  follow_up_number: null,
  text: null,
  error: null,
  sources: [],
  shortlisted: null,
};

const whatsappFailed = {
  kind: "whatsapp" as const,
  at: "2026-11-28T09:30:00Z",
  status: "failed",
  application_id: "a1",
  application_kind: "advert" as const,
  job_title: "Data Engineer",
  company: "Example Freight Tech",
  to: null,
  subject: null,
  job_source: null,
  address_source: null,
  approved_by: null,
  follow_up_number: null,
  text: "Sent your application to Example Freight Tech.",
  error: "Twilio rejected the number",
  sources: [],
  shortlisted: null,
};

/** Every GET /activity request, as URLs, in order. */
function activityUrls(): URL[] {
  return vi
    .mocked(globalThis.fetch)
    .mock.calls.filter(([, init]) => (init?.method ?? "GET") === "GET")
    .map(([url]) => new URL(String(url)))
    .filter((url) => url.pathname === "/activity");
}

const lastQuery = () => activityUrls().at(-1)!.searchParams;

/** The table row that shows a job or search name, once the list has loaded. */
async function rowFor(name: string): Promise<HTMLElement> {
  const row = (await screen.findByText(name)).closest("tr");
  if (!row) throw new Error(`No row for ${name}`);
  return row;
}

async function openRow(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name: `Show details for ${name}` }));
}

// The table's cells: the details toggle, When, What, Job or employer, Status.
const STATUS_CELL = 4;

function statusChipIn(row: HTMLElement): HTMLElement {
  return within(row).getAllByRole("cell")[STATUS_CELL].firstElementChild as HTMLElement;
}

describe("Activity", () => {
  it("opens on the last 7 days", async () => {
    mockApi({ "GET /activity": () => ({ body: view() }) });
    renderPage(<Activity />, "/activity");

    await screen.findByText("Nothing has happened in this period yet.");

    expect(lastQuery().get("range")).toBe("week");
    expect(screen.getByLabelText("Period")).toHaveValue("week");
  });

  it("keeps the period when clearing filters", async () => {
    mockApi({
      "GET /activity": () => ({
        body: listed([], {
          options: { kind: [{ value: "emails", label: "Emails", count: 0 }], status: [] },
        }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity?period=all&kind=emails&q=freight");
    await screen.findByText("No activity matches these filters");

    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => expect(lastQuery().get("kind")).toBeNull());
    expect(lastQuery().get("range")).toBe("all");
    expect(lastQuery().get("q")).toBeNull();
    expect(screen.getByLabelText("Period")).toHaveValue("all");
  });

  it("opens a row to show the message", async () => {
    mockApi({ "GET /activity": () => ({ body: listed([whatsappFailed]) }) });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");

    expect(screen.queryByText("Twilio rejected the number")).not.toBeInTheDocument();
    await openRow(user, "Data Engineer");

    expect(screen.getByText("Sent your application to Example Freight Tech.")).toBeInTheDocument();
    expect(screen.getByText("Twilio rejected the number")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Hide details for Data Engineer" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("keeps an open row open after the minute refresh", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // The refresh adds a newer row above the open one, so a row must stay open by its
      // content rather than its position.
      let current = [whatsappFailed];
      mockApi({ "GET /activity": () => ({ body: listed(current) }) });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      renderPage(<Activity />, "/activity");
      await openRow(user, "Data Engineer");
      const before = activityUrls().length;

      current = [{ ...whatsappFailed, job_title: "Newer Role", at: "2026-11-28T09:45:00Z" }, whatsappFailed];
      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });

      await screen.findByText("Newer Role");
      await waitFor(() => expect(activityUrls().length).toBeGreaterThan(before));
      expect(screen.getByText("Twilio rejected the number")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Hide details for Data Engineer" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("button", { name: "Show details for Newer Role" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends a status the table does not name, such as a running search", async () => {
    mockApi({
      "GET /activity": () => ({
        body: listed([], {
          options: { kind: [], status: [{ value: "running", label: "Running", count: 1 }] },
        }),
      }),
    });
    renderPage(<Activity />, "/activity?status=running");

    await screen.findByText("No activity matches these filters");

    expect(lastQuery().get("status")).toBe("running");
  });

  it("shows a status named like an object property as written, not as a label", async () => {
    mockApi({ "GET /activity": () => ({ body: listed([searchItem({ status: "constructor" })]) }) });
    renderPage(<Activity />);

    expect(await screen.findByText("Constructor")).toBeInTheDocument();
  });

  it("drops an address status that does not fit the status pattern", async () => {
    mockApi({ "GET /activity": () => ({ body: view() }) });
    renderPage(<Activity />, "/activity?status=Bad-Value");

    await screen.findByText("Nothing has happened in this period yet.");

    expect(lastQuery().get("status")).toBeNull();
  });

  it("shows emails with where the job and address came from once the row is open", async () => {
    mockApi({
      "GET /activity": () => ({
        body: listed([emailItem], { summary: { ...view().summary, emails_sent: 1 } }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");

    expect(await screen.findByText("Email sent")).toBeInTheDocument();
    await openRow(user, "Data Engineer");
    expect(screen.getByText("to jobs@example.co.nz")).toBeInTheDocument();
    expect(screen.getByText("job from: Trade Me")).toBeInTheDocument();
    expect(screen.getByText("email found in: the advert")).toBeInTheDocument();
    expect(screen.getByText("sent by Auto mode")).toBeInTheDocument();
  });

  it("shows the day's figures as tiles, zero included", async () => {
    mockApi({
      "GET /activity": () => ({
        body: view({
          summary: {
            emails_sent: 3,
            follow_ups_sent: 1,
            replies: 0,
            bounces: 0,
            whatsapp_sent: 2,
            whatsapp_failed: 1,
            whatsapp_to_employers: 4,
          },
        }),
      }),
    });
    renderPage(<Activity />, "/activity");

    const summary = await screen.findByRole("region", { name: "Summary" });
    const tileValue = (label: string) =>
      within(within(summary).getByText(label).parentElement!).getByText(/^\d+$/).textContent;
    expect(tileValue("Emails sent")).toBe("3");
    expect(tileValue("Follow-ups")).toBe("1");
    expect(tileValue("Replies")).toBe("0");
    expect(tileValue("Bounces")).toBe("0");
    expect(tileValue("WhatsApp to you")).toBe("2");
    expect(tileValue("WhatsApp to employers")).toBe("4");
    expect(tileValue("Failed")).toBe("1");
  });

  it("gives each item a channel icon, its label and a coloured status chip", async () => {
    mockApi({
      "GET /activity": () => ({
        body: listed([
          { ...emailItem, job_title: "Sent Role" },
          { ...emailItem, job_title: "Queued Role", status: "queued", at: "2026-11-28T09:20:00Z" },
          { ...emailItem, job_title: "Bounced Role", status: "bounced", at: "2026-11-28T09:15:00Z" },
          { ...emailItem, job_title: "Cancelled Role", status: "cancelled", at: "2026-11-28T09:10:00Z" },
          { ...whatsappFailed, job_title: "Failed Role" },
        ]),
      }),
    });
    renderPage(<Activity />, "/activity");

    expect(await screen.findByText("Email sent")).toBeInTheDocument();
    expect(statusChipIn(await rowFor("Sent Role"))).toHaveTextContent("Sent");
    expect(statusChipIn(await rowFor("Sent Role"))).toHaveClass("text-ok");
    expect(statusChipIn(await rowFor("Queued Role"))).toHaveTextContent("Waiting");
    expect(statusChipIn(await rowFor("Queued Role"))).toHaveClass("text-warn");
    expect(statusChipIn(await rowFor("Bounced Role"))).toHaveTextContent("Bounced");
    expect(statusChipIn(await rowFor("Bounced Role"))).toHaveClass("text-bad");
    expect(statusChipIn(await rowFor("Cancelled Role"))).toHaveTextContent("Cancelled");
    expect(statusChipIn(await rowFor("Cancelled Role"))).toHaveClass("text-slate");
    expect(statusChipIn(await rowFor("Failed Role"))).toHaveTextContent("Failed");
    expect(statusChipIn(await rowFor("Failed Role"))).toHaveClass("text-bad");
    expect(screen.getByText("Email queued")).toBeInTheDocument();
    expect(screen.getByText("WhatsApp failed")).toBeInTheDocument();

    const icons = Array.from(document.querySelectorAll("[data-icon]"));
    expect(icons.filter((icon) => icon.getAttribute("data-icon") === "envelope")).toHaveLength(4);
    expect(icons.filter((icon) => icon.getAttribute("data-icon") === "chat")).toHaveLength(1);
    for (const icon of icons) expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("reads WhatsApp messages to employers with where they were invited", async () => {
    mockApi({
      "GET /activity": () => ({
        body: listed([
          {
            ...whatsappFailed,
            job_title: "Sent Employer Role",
            kind: "whatsapp_employer",
            status: "sent",
            error: null,
            text: null,
            to: "+64215550101",
            invited_in: "the advert",
          },
          {
            ...whatsappFailed,
            job_title: "Waiting Employer Role",
            kind: "whatsapp_employer",
            status: "queued",
            error: null,
            text: null,
            to: "+64225550102",
            invited_in: "their website",
            at: "2026-11-28T09:40:00Z",
          },
        ]),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");

    expect(await screen.findByText("WhatsApp sent to employer")).toBeInTheDocument();
    expect(statusChipIn(await rowFor("Sent Employer Role"))).toHaveClass("text-ok");
    expect(statusChipIn(await rowFor("Waiting Employer Role"))).toHaveClass("text-warn");
    await openRow(user, "Sent Employer Role");
    expect(screen.getByText("to +64215550101")).toBeInTheDocument();
    expect(screen.getByText("invited in: the advert")).toBeInTheDocument();
    await openRow(user, "Waiting Employer Role");
    expect(screen.getByText("to +64225550102")).toBeInTheDocument();
    expect(screen.getByText("invited in: their website")).toBeInTheDocument();
  });

  it("filters change the request and keep the period", async () => {
    mockApi({
      "GET /activity": () => ({
        body: listed([], {
          options: {
            kind: [{ value: "whatsapp", label: "WhatsApp", count: 1 }],
            status: [{ value: "failed", label: "Failed", count: 1 }],
          },
        }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");
    await screen.findByText("Nothing has happened in this period yet.");

    await user.selectOptions(screen.getByLabelText("Type"), "whatsapp");
    await waitFor(() => expect(lastQuery().get("kind")).toBe("whatsapp"));
    await user.selectOptions(screen.getByLabelText("Status"), "failed");
    await waitFor(() => expect(lastQuery().get("status")).toBe("failed"));
    await user.selectOptions(screen.getByLabelText("Period"), "all");
    await waitFor(() => expect(lastQuery().get("range")).toBe("all"));

    expect(lastQuery().get("kind")).toBe("whatsapp");
    expect(lastQuery().get("status")).toBe("failed");
  });

  it("sorts by time from the When column", async () => {
    mockApi({ "GET /activity": () => ({ body: listed([emailItem]) }) });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");
    await screen.findByText("Email sent");

    await user.click(screen.getByRole("button", { name: "When" }));

    await waitFor(() => expect(lastQuery().get("dir")).toBe("asc"));
    expect(screen.getByRole("columnheader", { name: /When/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
  });

  it("links items to their job", async () => {
    mockApi({
      "GET /activity": () => ({ body: listed([emailItem]) }),
    });
    renderPage(<Activity />, "/activity");

    const link = await screen.findByRole("link", { name: "Data Engineer" });
    expect(link).toHaveAttribute("href", "/jobs/a1");
  });

  it("shows the coming-up list", async () => {
    mockApi({
      "GET /activity": () => ({
        body: view({
          coming_up: {
            queued: [
              {
                application_id: "a2",
                job_title: "Service Desk Analyst",
                company: "Sample Bank",
                to: "careers@sample.example.invalid",
                kind: "application",
                status: "queued",
                scheduled_at: "2026-11-28T10:00:00Z",
              },
            ],
            follow_ups_due: [
              { application_id: "a1", job_title: "Data Engineer", company: "Example Freight Tech", due: "2026-12-02" },
            ],
            waiting_for_email: [
              { application_id: "a3", job_title: "Warehouse Lead", company: "Example Logistics" },
            ],
          },
        }),
      }),
    });
    renderPage(<Activity />, "/activity");

    const card = await screen.findByRole("region", { name: "Coming up" });
    expect(within(card).getByText(/careers@sample\.example\.invalid/)).toBeInTheDocument();
    expect(within(card).getByText(/Follow-up due 2 Dec/)).toBeInTheDocument();
    expect(within(card).getByText(/Warehouse Lead/)).toBeInTheDocument();
    expect(within(card).getByText("Approved, not emailed yet")).toBeInTheDocument();
  });

  it("shows times in New Zealand time, not UTC", async () => {
    // 11:30 UTC on 26 November is 00:30 on 27 November in New Zealand (UTC+13).
    mockApi({
      "GET /activity": () => ({
        body: listed([{ ...emailItem, at: "2026-11-26T11:30:00Z" }]),
      }),
    });
    renderPage(<Activity />, "/activity");

    const stamp = await screen.findByText(/00:30/);

    expect(stamp.tagName).toBe("TIME");
    expect(stamp.textContent).toMatch(/27 Nov/);
  });

  it("shows a failed search run with the sources it tried once the row is open", async () => {
    mockApi({
      "GET /activity": () => ({
        body: listed([
          {
            kind: "search",
            at: "2026-11-28T09:00:00Z",
            status: "error",
            application_id: null,
            application_kind: null,
            job_title: null,
            company: null,
            to: null,
            subject: null,
            job_source: null,
            address_source: null,
            approved_by: null,
            follow_up_number: null,
            text: null,
            error: "Google Maps quota reached",
            sources: [{ source: "Trade Me", jobs: 0, status: "not connected", detail: null }],
            shortlisted: null,
          },
        ]),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");

    await openRow(user, "Search failed");
    expect(screen.getByText("Trade Me: 0 jobs, not connected")).toBeInTheDocument();
    expect(screen.getByText("Google Maps quota reached")).toBeInTheDocument();
  });

  it("shows the read and drop counts under a search", async () => {
    mockApi({
      "GET /activity": () => ({
        body: listed([
          searchItem({
            fetched: 132,
            dropped: { already_seen: 130, wrong_region: 2 },
          }),
        ]),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");

    await openRow(user, "Search");
    expect(
      await screen.findByText("Read 132 jobs: 130 already seen, 2 outside your places."),
    ).toBeInTheDocument();
  });

  it("shows a plain message when nothing happened", async () => {
    mockApi({
      "GET /activity": () => ({ body: view() }),
    });
    renderPage(<Activity />, "/activity");

    expect(await screen.findByText("Nothing has happened in this period yet.")).toBeInTheDocument();
  });

  it("says no activity matches when filters leave nothing", async () => {
    mockApi({
      "GET /activity": () => ({ body: view() }),
    });
    renderPage(<Activity />, "/activity?kind=emails");

    expect(await screen.findByText("No activity matches these filters")).toBeInTheDocument();
  });
});
