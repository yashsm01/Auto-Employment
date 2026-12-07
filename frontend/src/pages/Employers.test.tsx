import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import type { NearbyEmployer, SavedEmployer, SavedEmployers } from "../api/employers";
import { mockApi, renderPage } from "../test/utils";
import Employers from "./Employers";

function nearby(overrides: Partial<NearbyEmployer> = {}): NearbyEmployer {
  return {
    place_id: "place-1",
    name: "Acme Software",
    address: "1 Stafford St, Timaru 7910, New Zealand",
    phone: "03 000 0000",
    website: "https://acme.co.nz/",
    lat: -44.39,
    lng: 171.25,
    map_url: "https://www.google.com/maps/search/?api=1&query=1%20Stafford%20St",
    saved: false,
    rating: 4.6,
    rating_count: 120,
    hours: ["Monday: 9:00 AM – 5:00 PM"],
    business_type: "Software company",
    ...overrides,
  };
}

function saved(overrides: Partial<SavedEmployer> = {}): SavedEmployer {
  return {
    id: "c1",
    name: "Acme Software",
    address: "1 Stafford St, Timaru 7910, New Zealand",
    place: "Timaru",
    phone: "03 000 0000",
    website: "https://acme.co.nz/",
    map_url: "https://www.google.com/maps/search/?api=1&query=Acme",
    last_checked: null,
    found_by: null,
    added_by: null,
    saved_at: null,
    contact_state: "not_looked_up",
    ...overrides,
  };
}

const lookedUp = {
  phone: "03 000 0000",
  phone_source: "Google Maps",
  emails: ["info@acme.co.nz"],
  hiring_emails: [],
  hours: [],
  recruiters: [],
  notes: ["Could not read the careers page (timed out)."],
  checked_at: "2026-11-26T01:00:00Z",
};

/** A list reply with no filter choices unless the test gives some. */
function reply(
  items: SavedEmployer[],
  overrides: Partial<Omit<SavedEmployers, "options">> & { options?: Partial<SavedEmployers["options"]> } = {},
): SavedEmployers {
  const { options, ...rest } = overrides;
  return {
    items,
    total: items.length,
    page: 1,
    page_size: 25,
    searches_left: 29,
    ...rest,
    options: { place: [], found_by: [], website: [], contact: [], emailed: [], ...options },
  };
}

function withApi(initial: SavedEmployer[] = []) {
  let list = initial;
  return mockApi({
    "GET /employers": () => ({ body: reply(list) }),
    "POST /employers/search": () => ({
      body: { query: "software company in Timaru", results: [nearby()], searches_left: 29 },
    }),
    "POST /employers": () => {
      list = [saved()];
      return { body: saved() };
    },
    "POST /employers/c1/contacts": () => {
      // The saved list then carries the stored contacts, which do not include this run's notes.
      list = [saved({ contacts: { ...lookedUp, notes: [] } })];
      return { body: lookedUp };
    },
    "DELETE /employers/c1": () => {
      list = [];
      return { body: { removed: true } };
    },
  });
}

/** The saved-list requests made so far, with their query strings. */
function listUrls(): string[] {
  return vi
    .mocked(globalThis.fetch)
    .mock.calls.filter(([, init]) => (init?.method ?? "GET") === "GET")
    .map(([url]) => String(url))
    .filter((url) => new URL(url).pathname === "/employers");
}

function Address() {
  const location = useLocation();
  return <output data-testid="address">{location.search}</output>;
}

async function search(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("tab", { name: "Search Google Maps" }));
  await user.type(screen.getByLabelText("Type of business"), "software company");
  await user.type(screen.getByLabelText("Town or region"), "Timaru");
  await user.click(screen.getByRole("button", { name: "Search Google Maps" }));
}

async function savedTable() {
  return screen.findByRole("table", { name: "Saved employers" });
}

/** Opens a saved row's details and returns the details cell's row. */
async function openRow(user: ReturnType<typeof userEvent.setup>, name: string) {
  const table = await savedTable();
  await user.click(within(table).getByRole("button", { name: `Show details for ${name}` }));
  return within(table).getByText(name).closest("tr")!.nextElementSibling as HTMLElement;
}

describe("Employers", () => {
  it("shows no filters while the saved list loads", async () => {
    mockApi({ "GET /employers": () => new Promise(() => {}) });
    renderPage(<Employers />);

    expect(await screen.findByText("Loading…")).toBeInTheDocument();
    expect(screen.queryByLabelText("Search name or address")).toBeNull();
    expect(screen.queryByText("0 match")).toBeNull();
  });

  it("shows no filters when the saved list fails to load", async () => {
    mockApi({ "GET /employers": () => ({ status: 500, body: { detail: "Saved list unavailable" } }) });
    renderPage(<Employers />);

    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull());
    expect(screen.queryByLabelText("Search name or address")).toBeNull();
    expect(screen.queryByText("0 match")).toBeNull();
  });

  it("marks the name sort by default, and a sort without a direction uses its default", async () => {
    mockApi({ "GET /employers": () => ({ body: reply([saved()]) }) });
    const { unmount } = renderPage(<Employers />);
    const table = await savedTable();
    expect(within(table).getByRole("columnheader", { name: /Employer/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    unmount();

    mockApi({ "GET /employers": () => ({ body: reply([saved()]) }) });
    renderPage(<Employers />, "/employers?sort=checked");
    const checkedTable = await savedTable();
    expect(within(checkedTable).getByRole("columnheader", { name: /Checked/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
    expect(new URL(listUrls().at(-1)!).searchParams.get("dir")).toBe("desc");
  });

  it("shows saved employers and the search on separate tabs", async () => {
    withApi([saved()]);
    const user = userEvent.setup();
    renderPage(
      <>
        <Employers />
        <Address />
      </>,
    );

    expect(await savedTable()).toBeInTheDocument();
    expect(await screen.findByRole("tab", { name: "Saved employers · 1" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Type of business")).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Search Google Maps" }));

    expect(screen.getByLabelText("Type of business")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Saved employers" })).toBeNull();
    expect(screen.getByTestId("address")).toHaveTextContent("?tab=search");
  });

  it("sends the filters to the server and shows them as chips", async () => {
    mockApi({
      "GET /employers": () => ({
        body: reply([saved()], {
          options: { place: [{ value: "town:Timaru", label: "Timaru", count: 18 }] },
        }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Employers />);

    await screen.findByRole("option", { name: "Timaru (18)" });
    await user.selectOptions(screen.getByLabelText("Place"), "Timaru (18)");

    expect(await screen.findByRole("button", { name: "Remove Place filter" })).toHaveTextContent(
      "Place: Timaru",
    );
    await waitFor(() =>
      expect(listUrls().some((url) => url.includes("place=town%3ATimaru"))).toBe(true),
    );
  });

  it("clamps a search too long for the server to its first 100 characters", async () => {
    const long = "x".repeat(100) + "y";
    withApi();
    renderPage(<Employers />, `/?q=${long}`);

    await waitFor(() => expect(listUrls().length).toBeGreaterThan(0));
    const sent = new URL(listUrls().at(-1)!).searchParams.get("q");
    expect(sent).toBe("x".repeat(100));
    expect(await screen.findByRole("button", { name: "Remove search" })).toHaveTextContent(
      `Search: ${"x".repeat(100)}`,
    );
  });

  it("records the search that found an employer when saving", async () => {
    const calls = withApi();
    const user = userEvent.setup();
    renderPage(<Employers />);
    await search(user);

    await user.click(await screen.findByRole("button", { name: "Save Acme Software" }));

    await screen.findByRole("button", { name: "Saved" });
    const save = calls.find((call) => call.method === "POST" && call.path === "/employers")!;
    expect(save.body).toMatchObject({
      place_id: "place-1",
      found_by: "software company in Timaru",
    });
  });

  it("keeps search results when switching tabs", async () => {
    withApi();
    const user = userEvent.setup();
    renderPage(<Employers />);
    await screen.findByRole("tab", { name: "Saved employers · 0" });
    await search(user);
    expect(await screen.findByRole("button", { name: "Save Acme Software" })).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Saved employers · 0" }));

    expect(await screen.findByText(/No employers saved yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save Acme Software" })).toBeNull();

    await user.click(screen.getByRole("tab", { name: "Search Google Maps" }));

    expect(await screen.findByRole("button", { name: "Save Acme Software" })).toBeInTheDocument();
  });

  it("goes back a page after removing the last employer on it", async () => {
    mockApi({
      "GET /employers": () => ({ body: reply([saved()], { total: 26, page: 2 }) }),
      "DELETE /employers/c1": () => ({ body: { removed: true } }),
    });
    const user = userEvent.setup();
    renderPage(<Employers />, "/?page=2");

    await user.click(await screen.findByRole("button", { name: "Remove Acme Software" }));

    await waitFor(() => expect(listUrls().at(-1)).not.toContain("page="));
  });

  it("shows Not recorded and Never for an old employer", async () => {
    withApi([saved({ found_by: null, last_checked: null, contact_state: "not_looked_up" })]);
    renderPage(<Employers />);

    const table = await savedTable();
    const row = within(table).getByText("Acme Software").closest("tr")!;
    expect(within(row).getByText("Not recorded")).toBeInTheDocument();
    expect(within(row).getByText("Never")).toBeInTheDocument();
    expect(within(row).getByText("Not looked up")).toBeInTheDocument();
    expect(within(row).getByText("No")).toBeInTheDocument();
  });

  it("searches Google Maps and lists each result with its address and links", async () => {
    const calls = withApi();
    const user = userEvent.setup();
    renderPage(<Employers />);
    await screen.findByRole("tab", { name: "Saved employers · 0" });

    await search(user);

    const table = await screen.findByRole("table", { name: "Google Maps results" });
    const row = within(table).getByText("Acme Software").closest("tr")!;
    expect(within(row).getByText(/1 Stafford St, Timaru/)).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: /map/i })).toHaveAttribute(
      "href",
      expect.stringContaining("google.com/maps"),
    );
    expect(within(row).getByRole("link", { name: /website/i })).toHaveAttribute(
      "href",
      "https://acme.co.nz/",
    );
    expect(screen.getByText(/29 searches left today/)).toBeInTheDocument();
    expect(calls).toContainEqual({
      method: "POST",
      path: "/employers/search",
      body: { business: "software company", town: "Timaru" },
    });
  });

  it("saves an employer so searches check its website", async () => {
    const calls = withApi();
    const user = userEvent.setup();
    renderPage(<Employers />);
    await search(user);

    await user.click(await screen.findByRole("button", { name: "Save Acme Software" }));

    expect(await screen.findByRole("button", { name: "Saved" })).toBeDisabled();
    const save = calls.find((call) => call.method === "POST" && call.path === "/employers")!;
    expect(save.body).toEqual({
      place_id: "place-1",
      name: "Acme Software",
      address: "1 Stafford St, Timaru 7910, New Zealand",
      phone: "03 000 0000",
      website: "https://acme.co.nz/",
      lat: -44.39,
      lng: 171.25,
      rating: 4.6,
      rating_count: 120,
      hours: ["Monday: 9:00 AM – 5:00 PM"],
      found_by: "software company in Timaru",
    });
    await user.click(screen.getByRole("tab", { name: /^Saved employers/ }));
    const table = await savedTable();
    expect(await within(table).findByText("Acme Software")).toBeInTheDocument();
  });

  it("shows an employer already saved as saved", async () => {
    mockApi({
      "GET /employers": () => ({ body: reply([]) }),
      "POST /employers/search": () => ({
        body: { query: "software company in Timaru", results: [nearby({ saved: true })], searches_left: 3 },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Employers />);

    await search(user);

    expect(await screen.findByRole("button", { name: "Saved" })).toBeDisabled();
  });

  it("lists saved employers with the day their website was last checked", async () => {
    withApi([saved({ last_checked: "2026-11-24T07:00:00Z" })]);
    renderPage(<Employers />);

    const table = await savedTable();

    const row = (await within(table).findByText("Acme Software")).closest("tr")!;
    expect(within(row).getByText("24 Nov")).toBeInTheDocument();
  });

  it("removes a saved employer", async () => {
    const calls = withApi([saved()]);
    const user = userEvent.setup();
    renderPage(<Employers />);

    await user.click(await screen.findByRole("button", { name: "Remove Acme Software" }));

    expect(await screen.findByText(/No employers saved yet/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === "DELETE" && call.path === "/employers/c1")).toBe(
      true,
    );
  });

  it("shows rating, business type and opening hours for search results", async () => {
    withApi();
    const user = userEvent.setup();
    renderPage(<Employers />);

    await search(user);

    const table = await screen.findByRole("table", { name: "Google Maps results" });
    const row = within(table).getByText("Acme Software").closest("tr")!;
    expect(within(row).getByText("★ 4.6 (120)")).toBeInTheDocument();
    expect(within(row).getByText("Software company")).toBeInTheDocument();
    const hours = within(row).getByText("Opening hours").closest("details")!;
    expect(within(hours).getByText("Monday: 9:00 AM – 5:00 PM")).toBeInTheDocument();
  });

  it("gets contact details for a saved employer and shows the result with its notes", async () => {
    const calls = withApi([saved()]);
    const user = userEvent.setup();
    renderPage(<Employers />);
    const details = await openRow(user, "Acme Software");

    await user.click(within(details).getByRole("button", { name: "Get contact details" }));

    expect(calls).toContainEqual({
      method: "POST",
      path: "/employers/c1/contacts",
      body: undefined,
    });
    expect(await within(details).findByText("info@acme.co.nz")).toBeInTheDocument();
    expect(
      within(details).getByText("Could not read the careers page (timed out)."),
    ).toBeInTheDocument();
  });

  it("shows a contact lookup problem in the page notice", async () => {
    mockApi({
      "GET /employers": () => ({ body: reply([saved()]) }),
      "POST /employers/c1/contacts": () => ({
        status: 500,
        body: { detail: "The contact lookup failed." },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Employers />);
    const details = await openRow(user, "Acme Software");

    await user.click(within(details).getByRole("button", { name: "Get contact details" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The contact lookup failed.");
  });

  it("keeps each card's busy state and notes when two lookups overlap", async () => {
    const release: Record<string, () => void> = {};
    const gated = (id: string) => new Promise<void>((resolve) => (release[id] = resolve));
    const waits: Record<string, Promise<void>> = { c1: gated("c1"), c2: gated("c2") };
    mockApi({
      "GET /employers": () => ({
        body: reply([saved(), saved({ id: "c2", name: "Beta Builders" })]),
      }),
      "POST /employers/c1/contacts": () => ({ body: { ...lookedUp, notes: ["Note for Acme."] } }),
      "POST /employers/c2/contacts": () => ({ body: { ...lookedUp, notes: ["Note for Beta."] } }),
    });
    const answer = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const id = new URL(url).pathname.split("/")[2];
      if (init?.method === "POST" && id in waits) await waits[id];
      return answer(url, init);
    });
    const user = userEvent.setup();
    renderPage(<Employers />);
    const acme = await openRow(user, "Acme Software");
    const beta = await openRow(user, "Beta Builders");

    await user.click(within(acme).getByRole("button", { name: "Get contact details" }));
    await user.click(within(beta).getByRole("button", { name: "Get contact details" }));

    expect(within(acme).getByRole("button", { name: "Get contact details" })).toBeDisabled();
    expect(within(beta).getByRole("button", { name: "Get contact details" })).toBeDisabled();

    release.c2();
    expect(await within(beta).findByText("Note for Beta.")).toBeInTheDocument();
    expect(within(beta).getByRole("button", { name: "Get contact details" })).toBeEnabled();
    expect(within(acme).getByRole("button", { name: "Get contact details" })).toBeDisabled();

    release.c1();
    expect(await within(acme).findByText("Note for Acme.")).toBeInTheDocument();
    expect(within(acme).getByRole("button", { name: "Get contact details" })).toBeEnabled();
  });

  it("does not link a search result website that is not http", async () => {
    mockApi({
      "GET /employers": () => ({ body: reply([]) }),
      "POST /employers/search": () => ({
        body: {
          query: "software company in Timaru",
          results: [nearby({ website: "javascript:alert(1)" })],
          searches_left: 3,
        },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Employers />);

    await search(user);

    const table = await screen.findByRole("table", { name: "Google Maps results" });
    const row = within(table).getByText("Acme Software").closest("tr")!;
    expect(within(row).queryByRole("link", { name: "Website" })).toBeNull();
  });

  it("does not link a map that is not http, in search results or saved employers", async () => {
    mockApi({
      "GET /employers": () => ({ body: reply([saved({ map_url: "javascript:alert(1)" })]) }),
      "POST /employers/search": () => ({
        body: {
          query: "software company in Timaru",
          results: [nearby({ map_url: "javascript:alert(1)" })],
          searches_left: 3,
        },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Employers />);
    const details = await openRow(user, "Acme Software");
    expect(within(details).queryByRole("link", { name: "Map" })).toBeNull();

    await search(user);

    const table = await screen.findByRole("table", { name: "Google Maps results" });
    const row = within(table).getByText("Acme Software").closest("tr")!;
    expect(within(row).queryByRole("link", { name: /map/i })).toBeNull();
  });

  it("explains a search problem such as a missing key", async () => {
    mockApi({
      "GET /employers": () => ({ body: reply([]) }),
      "POST /employers/search": () => ({
        status: 400,
        body: { detail: "Google Maps is not connected. Add GOOGLE_MAPS_API_KEY to backend/.env" },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Employers />);

    await search(user);

    expect(await screen.findByRole("alert")).toHaveTextContent("GOOGLE_MAPS_API_KEY");
  });

  it("saved employers show outreach status", async () => {
    withApi([
      saved({ id: "c1", name: "Emailed Ltd", outreach_status: "emailed", outreach_at: "2026-11-25T22:00:00Z" }),
      saved({ id: "c2", name: "Replied Ltd", outreach_status: "replied", outreach_at: "2026-11-20T03:00:00Z" }),
      saved({ id: "c3", name: "Blocked Ltd", outreach_status: "blocked", outreach_at: null }),
      saved({ id: "c4", name: "Quiet Ltd", outreach_status: null, outreach_at: null }),
    ]);
    renderPage(<Employers />);

    const table = await savedTable();
    // 25 November 22:00 UTC is 26 November in New Zealand.
    expect(await within(table).findByText("Emailed 26 Nov")).toBeInTheDocument();
    expect(within(table).getByText("Replied")).toBeInTheDocument();
    expect(within(table).getByText("Do not contact")).toBeInTheDocument();
    const quiet = within(table).getByText("Quiet Ltd").closest("tr")!;
    expect(within(quiet).queryByText(/Emailed|Replied|Do not contact/)).not.toBeInTheDocument();
  });
});
