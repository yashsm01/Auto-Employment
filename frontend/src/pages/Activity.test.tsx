import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ActivityItem, ActivityView } from "../api/activity";
import { mockApi, renderPage } from "../test/utils";
import Activity, { searchReadLine } from "./Activity";

function view(overrides: Partial<ActivityView> = {}): ActivityView {
  return {
    items: [],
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

describe("Activity", () => {
  it("shows emails with where the job and address came from", async () => {
    mockApi({
      "GET /activity": () => ({
        body: view({
          items: [emailItem],
          summary: { ...view().summary, emails_sent: 1 },
        }),
      }),
    });
    renderPage(<Activity />, "/activity");

    expect(await screen.findByText("Email sent")).toBeInTheDocument();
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

  it("gives each item a channel icon and a coloured status chip", async () => {
    mockApi({
      "GET /activity": () => ({
        body: view({
          items: [
            emailItem,
            { ...emailItem, status: "queued", at: "2026-11-28T09:20:00Z" },
            { ...emailItem, status: "bounced", at: "2026-11-28T09:15:00Z" },
            { ...emailItem, status: "cancelled", at: "2026-11-28T09:10:00Z" },
            whatsappFailed,
          ],
        }),
      }),
    });
    renderPage(<Activity />, "/activity");

    expect(await screen.findByText("Email sent")).toHaveClass("text-ok");
    expect(screen.getByText("Email queued")).toHaveClass("text-warn");
    expect(screen.getByText("Bounced")).toHaveClass("text-bad");
    expect(screen.getByText("Cancelled")).toHaveClass("text-slate");
    expect(screen.getByText("WhatsApp failed")).toHaveClass("text-bad");

    const icons = Array.from(document.querySelectorAll("[data-icon]"));
    expect(icons.filter((icon) => icon.getAttribute("data-icon") === "envelope")).toHaveLength(4);
    expect(icons.filter((icon) => icon.getAttribute("data-icon") === "chat")).toHaveLength(1);
    for (const icon of icons) expect(icon).toHaveAttribute("aria-hidden", "true");
  });

  it("reads WhatsApp messages to employers with where they were invited", async () => {
    mockApi({
      "GET /activity": () => ({
        body: view({
          items: [
            {
              ...whatsappFailed,
              kind: "whatsapp_employer",
              status: "sent",
              error: null,
              text: null,
              to: "+64215550101",
              invited_in: "the advert",
            },
            {
              ...whatsappFailed,
              kind: "whatsapp_employer",
              status: "queued",
              error: null,
              text: null,
              to: "+64225550102",
              invited_in: "their website",
              at: "2026-11-28T09:40:00Z",
            },
          ],
        }),
      }),
    });
    renderPage(<Activity />, "/activity");

    const sent = await screen.findByText("WhatsApp sent to employer");
    expect(sent).toHaveClass("text-ok");
    expect(screen.getByText("invited in: the advert")).toBeInTheDocument();
    expect(screen.getByText("to +64215550101")).toBeInTheDocument();
    expect(screen.getByText("WhatsApp to employer waiting")).toHaveClass("text-warn");
    expect(screen.getByText("invited in: their website")).toBeInTheDocument();
  });

  it("shows failed WhatsApp updates with the reason", async () => {
    mockApi({
      "GET /activity": () => ({ body: view({ items: [whatsappFailed] }) }),
    });
    renderPage(<Activity />, "/activity");

    expect(await screen.findByText("WhatsApp failed")).toBeInTheDocument();
    expect(screen.getByText("Twilio rejected the number")).toBeInTheDocument();
  });

  it("filters change the request", async () => {
    mockApi({
      "GET /activity": () => ({ body: view() }),
    });
    const requested = () => String(vi.mocked(fetch).mock.calls.at(-1)?.[0]);
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");
    await screen.findByText("Nothing has happened in this period yet.");

    await user.click(screen.getByRole("button", { name: "WhatsApp" }));
    expect(screen.getByRole("button", { name: "WhatsApp" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Nothing has happened in this period yet.")).toBeInTheDocument();
    expect(requested()).toContain("/activity?range=today&kind=whatsapp");

    await user.click(screen.getByRole("button", { name: "Last 7 days" }));
    expect(requested()).toContain("/activity?range=week&kind=whatsapp");
  });

  it("links items to their job", async () => {
    mockApi({
      "GET /activity": () => ({ body: view({ items: [emailItem] }) }),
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
        body: view({ items: [{ ...emailItem, at: "2026-11-26T11:30:00Z" }] }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Activity />, "/activity");
    await user.click(await screen.findByRole("button", { name: "Last 7 days" }));

    const stamp = await screen.findByText(/00:30/);

    expect(stamp.tagName).toBe("TIME");
    expect(stamp.textContent).toMatch(/27 Nov/);
  });

  it("shows a failed search run with the sources it tried", async () => {
    mockApi({
      "GET /activity": () => ({
        body: view({
          items: [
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
          ],
        }),
      }),
    });
    renderPage(<Activity />, "/activity");

    expect(await screen.findByText("Search failed")).toBeInTheDocument();
    expect(screen.getByText("Trade Me: 0 jobs, not connected")).toBeInTheDocument();
    expect(screen.getByText("Google Maps quota reached")).toBeInTheDocument();
  });

  it("shows the read and drop counts under a search", async () => {
    mockApi({
      "GET /activity": () => ({
        body: view({
          items: [
            searchItem({
              fetched: 132,
              dropped: { already_seen: 130, wrong_region: 2 },
            }),
          ],
        }),
      }),
    });
    renderPage(<Activity />, "/activity");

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
});
