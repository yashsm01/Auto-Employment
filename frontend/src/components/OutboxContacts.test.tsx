import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ContactRow } from "../api/outbox";
import { mockApi, renderPage } from "../test/utils";
import OutboxContacts from "./OutboxContacts";

function row(overrides: Partial<ContactRow> = {}): ContactRow {
  return {
    application_id: "a1",
    title: "Data Engineer",
    company: "Acme Ltd",
    kind: "advert",
    status: "approved",
    hiring_emails: ["hiring@acme.example"],
    emails: ["info@acme.example"],
    advert_contact: {
      name: "Jane Example",
      role: "Recruiter",
      email: "jane@acme.example",
      phone: "03 000 2222",
    },
    phone: "03 000 1111",
    phone_source: "Google Maps",
    address_used: "hiring@acme.example",
    missing_reason: null,
    checked_at: "2026-11-26T01:00:00Z",
    whatsapp_numbers: [],
    emailed: true,
    ...overrides,
  };
}

const missing = row({
  application_id: "a2",
  title: "Analyst",
  company: "Example Health",
  hiring_emails: [],
  emails: [],
  advert_contact: null,
  phone: null,
  phone_source: null,
  address_used: null,
  missing_reason: "No email address was found in the advert or on their website.",
  checked_at: null,
});

describe("OutboxContacts", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("contacts list shows details and reasons", async () => {
    mockApi({ "GET /outbox/contacts": () => ({ body: { rows: [row(), missing] } }) });
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    const first = within(list).getByRole("article", { name: "Data Engineer at Acme Ltd" });
    expect(within(first).getByText("hiring@acme.example")).toBeInTheDocument();
    expect(within(first).getByText("info@acme.example")).toBeInTheDocument();
    expect(within(first).getByText("From the advert")).toBeInTheDocument();
    expect(within(first).getByText("Jane Example")).toBeInTheDocument();
    expect(within(first).getByText("Recruiter")).toBeInTheDocument();
    expect(within(first).getByText("jane@acme.example")).toBeInTheDocument();
    expect(within(first).getByText("03 000 2222")).toBeInTheDocument();
    expect(within(first).getByText("03 000 1111")).toBeInTheDocument();
    expect(within(first).getByText("From Google Maps")).toBeInTheDocument();
    expect(within(first).getByText("Address used: hiring@acme.example")).toBeInTheDocument();
    expect(within(first).queryByText("Speculative")).not.toBeInTheDocument();
    // The response does not say where the email lists came from, so no source label is shown for them.
    expect(within(list).queryByText("From their website")).not.toBeInTheDocument();

    const second = within(list).getByRole("article", { name: "Analyst at Example Health" });
    expect(
      within(second).getByText("No email address was found in the advert or on their website."),
    ).toBeInTheDocument();
    expect(within(second).queryByText("Address used:", { exact: false })).not.toBeInTheDocument();
  });

  it("Find contacts posts and updates the row", async () => {
    const found = row({
      application_id: "a2",
      title: "Analyst",
      company: "Example Health",
      hiring_emails: [],
      emails: ["careers@health.example"],
      phone: null,
      phone_source: null,
      address_used: "careers@health.example",
      missing_reason: null,
      checked_at: "2026-11-26T01:00:00Z",
    });
    const calls = mockApi({
      "GET /outbox/contacts": () => ({ body: { rows: [missing] } }),
      "POST /applications/a2/find-contacts": () => ({ body: found }),
    });
    const user = userEvent.setup();
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    await user.click(within(list).getByRole("button", { name: "Find contacts for Example Health" }));

    expect(await within(list).findByText("careers@health.example")).toBeInTheDocument();
    expect(within(list).queryByText(/No email address was found/)).not.toBeInTheDocument();
    expect(calls).toContainEqual({
      method: "POST",
      path: "/applications/a2/find-contacts",
      body: undefined,
    });
  });

  it("shows the error when finding contacts fails", async () => {
    mockApi({
      "GET /outbox/contacts": () => ({ body: { rows: [missing] } }),
      "POST /applications/a2/find-contacts": () => ({
        status: 500,
        body: { detail: "The website could not be reached." },
      }),
    });
    const user = userEvent.setup();
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    await user.click(within(list).getByRole("button", { name: "Find contacts for Example Health" }));

    expect(await within(list).findByRole("alert")).toHaveTextContent(
      "The website could not be reached.",
    );
  });
});

describe("OutboxContacts WhatsApp link", () => {
  afterEach(() => vi.unstubAllGlobals());

  const advertMessage =
    "Kia ora, I've emailed Acme Ltd my CV for the Data Engineer role. I'd love to talk about it — my CV is attached here too.";
  const speculativeMessage =
    "Kia ora, I've emailed Example Health my CV about opportunities there. I'd welcome a chat — my CV is attached here too.";

  it("shows a one-tap link only for NZ mobiles, with a prefilled message", async () => {
    mockApi({
      "GET /outbox/contacts": () => ({
        body: {
          rows: [
            row({
              whatsapp_numbers: [
                { number: "+64215550101", label: "Company phone" },
                { number: "+64225550102", label: "Jane Example" },
              ],
            }),
          ],
        },
      }),
    });
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    const link = within(list).getByRole("link", {
      name: "Send on WhatsApp to Acme Ltd (+64215550101)",
    });
    expect(link).toHaveAttribute(
      "href",
      `https://wa.me/64215550101?text=${encodeURIComponent(advertMessage)}`,
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(
      within(list).getByRole("link", { name: "Send on WhatsApp to Acme Ltd (+64225550102)" }),
    ).toBeInTheDocument();
  });

  it("uses the speculative message for speculative rows", async () => {
    mockApi({
      "GET /outbox/contacts": () => ({
        body: {
          rows: [
            row({
              application_id: "a2",
              title: "Analyst",
              company: "Example Health",
              kind: "speculative",
              advert_contact: null,
              whatsapp_numbers: [{ number: "+64215550101", label: "Company phone" }],
            }),
          ],
        },
      }),
    });
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    expect(
      within(list).getByRole("link", { name: "Send on WhatsApp to Example Health (+64215550101)" }),
    ).toHaveAttribute(
      "href",
      `https://wa.me/64215550101?text=${encodeURIComponent(speculativeMessage)}`,
    );
  });

  it("says the CV was emailed only when an email was sent for the application", async () => {
    mockApi({
      "GET /outbox/contacts": () => ({
        body: {
          rows: [
            row({
              application_id: "a3",
              emailed: false,
              whatsapp_numbers: [{ number: "+64215550101", label: "Company phone" }],
            }),
          ],
        },
      }),
    });
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    const link = within(list).getByRole("link", {
      name: "Send on WhatsApp to Acme Ltd (+64215550101)",
    });
    const text = decodeURIComponent(link.getAttribute("href")!.split("?text=")[1]);
    expect(text).toBe(
      "Kia ora, I'd like to apply for Data Engineer at Acme Ltd. I'd love to talk about it — my CV is attached here too.",
    );
    expect(text).not.toMatch(/emailed/);
  });

  it("says it is interested, not that it emailed, for an enquiry that was never emailed", async () => {
    mockApi({
      "GET /outbox/contacts": () => ({
        body: {
          rows: [
            row({
              application_id: "a4",
              title: "Analyst",
              company: "Example Health",
              kind: "speculative",
              advert_contact: null,
              emailed: false,
              whatsapp_numbers: [{ number: "+64215550101", label: "Company phone" }],
            }),
          ],
        },
      }),
    });
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    const link = within(list).getByRole("link", {
      name: "Send on WhatsApp to Example Health (+64215550101)",
    });
    const text = decodeURIComponent(link.getAttribute("href")!.split("?text=")[1]);
    expect(text).toBe(
      "Kia ora, I'm interested in opportunities at Example Health. I'd welcome a chat — my CV is attached here too.",
    );
  });

  it("shows no WhatsApp link when no number is an NZ mobile", async () => {
    mockApi({ "GET /outbox/contacts": () => ({ body: { rows: [row()] } }) });
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    expect(within(list).getByRole("article", { name: "Data Engineer at Acme Ltd" })).toBeInTheDocument();
    expect(within(list).queryByRole("link", { name: /Send on WhatsApp/ })).not.toBeInTheDocument();
  });

  it("records the opening with the number", async () => {
    const calls = mockApi({
      "GET /outbox/contacts": () => ({
        body: {
          rows: [row({ whatsapp_numbers: [{ number: "+64215550101", label: "Company phone" }] })],
        },
      }),
      "POST /applications/a1/whatsapp-opened": () => ({ body: null }),
    });
    const user = userEvent.setup();
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    await user.click(
      within(list).getByRole("link", { name: "Send on WhatsApp to Acme Ltd (+64215550101)" }),
    );

    await vi.waitFor(() =>
      expect(calls).toContainEqual({
        method: "POST",
        path: "/applications/a1/whatsapp-opened",
        body: { number: "+64215550101" },
      }),
    );
  });
});

describe("OutboxContacts layout", () => {
  it("puts the phone, its source and the WhatsApp link on one line", async () => {
    mockApi({
      "GET /outbox/contacts": () => ({
        body: {
          rows: [
            row({
              phone: "021 555 0101",
              phone_source: "Google Maps",
              whatsapp_numbers: [{ number: "+64215550101", label: "Company phone" }],
            }),
          ],
        },
      }),
    });
    renderPage(<OutboxContacts />);

    const list = await screen.findByRole("region", { name: "Contacts" });
    const card = within(list).getByRole("article", { name: "Data Engineer at Acme Ltd" });
    const phoneLine = within(card).getByText("021 555 0101").parentElement!;
    expect(within(phoneLine).getByText("From Google Maps")).toBeInTheDocument();
    expect(
      within(phoneLine).getByRole("link", { name: "Send on WhatsApp to Acme Ltd (+64215550101)" }),
    ).toBeInTheDocument();
    expect(within(card).getAllByRole("link", { name: /Send on WhatsApp/ })).toHaveLength(1);
  });
});
