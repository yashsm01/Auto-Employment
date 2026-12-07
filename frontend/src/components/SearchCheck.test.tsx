import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { PlaceRegion, ProfileView } from "../api/profile";
import type { SearchPlan } from "../api/runs";
import { mockApi, renderPage } from "../test/utils";
import SearchCheck from "./SearchCheck";

function plan(overrides: Partial<SearchPlan> = {}): SearchPlan {
  return {
    cv_name: "Example CV",
    search_words: ["warehouse operator", "forklift driver"],
    words_from: "cv",
    place_labels: ["Canterbury (region)"],
    salary_min: 55000,
    avoid_keywords: ["senior", "manager"],
    shortlist_threshold: 70,
    sources: [
      { key: "gmail", label: "Gmail job alerts", state: "ready", detail: "3 alerts" },
      { key: "trademe", label: "Trade Me", state: "not_connected", detail: "Connect it in Settings" },
    ],
    problems: [],
    ...overrides,
  };
}

function profile(overrides: Partial<ProfileView> = {}): ProfileView {
  return {
    is_example: false,
    filename: "resume.pdf",
    titles: ["Warehouse Operator"],
    skills: [],
    tools: [],
    industries: [],
    seniority: null,
    search_queries: ["warehouse operator"],
    regions: ["Auckland"],
    work_rights: "resident",
    salary_min: 55000,
    avoid_keywords: ["senior", "manager"],
    shortlist_threshold: 70,
    boards: [],
    connections: { claude: true, gemini: false, trademe: false, gmail: true, places: false, tavily: false },
    warning: null,
    contact: { name: "Sample Person", email: null, phone: null },
    closed_outside_areas: 0,
    reopened: 0,
    ...overrides,
  };
}

const PLACES: PlaceRegion[] = [
  {
    name: "Auckland",
    island: "North",
    towns: [],
    hint: "Auckland CBD, North Shore, Albany…",
    aliases: [],
  },
  {
    name: "Canterbury",
    island: "South",
    towns: ["Christchurch", "Rolleston", "Rangiora"],
    hint: "Christchurch, Rolleston…",
    aliases: [],
  },
];

function renderCheck(routes: Parameters<typeof mockApi>[0] = {}) {
  const onClose = vi.fn();
  const onSearch = vi.fn();
  const calls = mockApi({
    "GET /runs/lead/plan": () => ({ body: plan() }),
    "GET /profile": () => ({ body: profile() }),
    "GET /profile/places": () => ({ body: PLACES }),
    ...routes,
  });
  renderPage(<SearchCheck onClose={onClose} onSearch={onSearch} searching={false} />);
  return { onClose, onSearch, calls };
}

describe("SearchCheck", () => {
  it("shows what the search will use", async () => {
    renderCheck();

    const dialog = await screen.findByRole("dialog", { name: "Search with these settings?" });

    expect(await within(dialog).findByText("Example CV")).toBeInTheDocument();
    expect(within(dialog).getByText("warehouse operator")).toBeInTheDocument();
    expect(within(dialog).getByText("forklift driver")).toBeInTheDocument();
    expect(within(dialog).getByText("built from your CV's titles and skills")).toBeInTheDocument();
    expect(within(dialog).getByText("Canterbury (region)")).toBeInTheDocument();
    expect(
      within(dialog).getByText('Pay at least $55,000 · avoid "senior", "manager" · shortlist from score 70'),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Gmail job alerts").parentElement).toHaveTextContent(
      "Gmail job alerts · 3 alerts",
    );
    expect(
      within(dialog).getByText("Trade Me is not connected, so it is not searched."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Connect it in Settings" })).toHaveAttribute(
      "href",
      "/settings",
    );
  });

  it("search with these starts the search", async () => {
    const { onSearch } = renderCheck();
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Search with these" }));

    expect(onSearch).toHaveBeenCalledWith();
  });

  it("problems block the search", async () => {
    const { onSearch } = renderCheck({
      "GET /runs/lead/plan": () => ({ body: plan({ problems: ["No job sources are connected"] }) }),
    });
    const user = userEvent.setup();

    expect(await screen.findByText("No job sources are connected")).toBeInTheDocument();
    const search = screen.getByRole("button", { name: "Search with these" });
    expect(search).toBeDisabled();
    await user.click(search);
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("shows a plan load failure and Cancel still works", async () => {
    const { onClose } = renderCheck({
      "GET /runs/lead/plan": () => ({ status: 500, body: { detail: "Planner down" } }),
    });
    const user = userEvent.setup();

    expect(await screen.findByRole("alert")).toHaveTextContent("Planner down");
    expect(screen.getByRole("button", { name: "Search with these" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("change settings saves then searches", async () => {
    const { onSearch, calls } = renderCheck({
      "PUT /profile/search": (body) => ({
        body: { ...profile(), ...(body as object), closed_outside_areas: 2, reopened: 0 },
      }),
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Change settings" }));
    await user.type(await screen.findByLabelText("Type a place"), "Rolleston{Enter}");
    await user.click(screen.getByRole("button", { name: "Save and search" }));

    await waitFor(() => expect(onSearch).toHaveBeenCalledOnce());
    expect(onSearch).toHaveBeenCalledWith("Saved. 2 open jobs outside your places were closed.");
    const save = calls.find((call) => call.method === "PUT");
    expect(save?.body).toEqual({
      search_queries: ["warehouse operator"],
      regions: ["Auckland", "Rolleston"],
      work_rights: "resident",
      salary_min: 55000,
      avoid_keywords: ["senior", "manager"],
      shortlist_threshold: 70,
    });
  });

  it("typing a salary keeps the digits typed and saves the number", async () => {
    const { calls, onSearch } = renderCheck({
      "PUT /profile/search": (body) => ({
        body: { ...profile(), ...(body as object), closed_outside_areas: 0, reopened: 0 },
      }),
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Change settings" }));
    const salary = await screen.findByLabelText("Lowest salary (NZ$ a year)");
    await user.clear(salary);
    await user.type(salary, "6");
    expect(salary).toHaveValue(6);
    await user.type(salary, "1500");
    expect(salary).toHaveValue(61500);
    await user.click(screen.getByRole("button", { name: "Save and search" }));

    await waitFor(() => expect(onSearch).toHaveBeenCalledOnce());
    expect(calls.find((call) => call.method === "PUT")?.body).toMatchObject({ salary_min: 61500 });
  });

  it("escape does not close the panel while the save is running", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { onClose, onSearch } = renderCheck({
      "PUT /profile/search": async (body) => {
        await held;
        return { body: { ...profile(), ...(body as object), closed_outside_areas: 0, reopened: 0 } };
      },
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Change settings" }));
    await user.click(await screen.findByRole("button", { name: "Save and search" }));
    expect(await screen.findByRole("button", { name: "Save and search" })).toBeDisabled();

    await user.keyboard("{Escape}");

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    release();
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith("Saved."));
  });

  it("a failed save does not search", async () => {
    const { onSearch } = renderCheck({
      "PUT /profile/search": () => ({
        status: 422,
        body: { detail: "search_queries: too many" },
      }),
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Change settings" }));
    await user.click(await screen.findByRole("button", { name: "Save and search" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("search_queries: too many");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("only these places with nothing ticked blocks saving", async () => {
    const { calls } = renderCheck({
      "GET /profile": () => ({ body: profile({ regions: [] }) }),
    });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Change settings" }));
    await user.click(await screen.findByRole("radio", { name: "Only these places" }));

    expect(
      screen.getByText("Choose at least one place, or choose All of New Zealand."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save and search" })).toBeDisabled();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });

  it("shows a profile load failure and Back still works", async () => {
    renderCheck({ "GET /profile": () => ({ status: 500, body: { detail: "Profile down" } }) });
    const user = userEvent.setup();

    await user.click(await screen.findByRole("button", { name: "Change settings" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Profile down");
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: "Search with these" })).toBeInTheDocument();
  });

  it("moves focus into the dialog when it opens", async () => {
    renderCheck();

    const dialog = await screen.findByRole("dialog", { name: "Search with these settings?" });

    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it("escape closes", async () => {
    const { onClose } = renderCheck();
    const user = userEvent.setup();
    await screen.findByRole("dialog");

    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
  });
});
