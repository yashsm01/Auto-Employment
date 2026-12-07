import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { mockApi, renderPage } from "../test/utils";
import Layout from "./Layout";

function mockNavApis() {
  mockApi({
    "GET /shortlist": () => ({ body: { items: [{ id: "a1" }], total: 1 } }),
    "GET /resume-review": () => ({ body: { items: [] } }),
    "GET /outbox": () => ({
      body: { to_send: [], failed: [], drafts: [], waiting: [], queued: [] },
    }),
  });
}

/** Renders the layout and waits for the shortlist count, so the nav's queries settle inside the test. */
async function renderLayout() {
  mockNavApis();
  renderPage(<Layout />);
  await screen.findByText("1");
}

describe("Layout", () => {
  it("puts Agents right after Pipeline", async () => {
    await renderLayout();
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");

    expect(links.slice(0, 2).map((link) => link.textContent)).toEqual(["Pipeline", "Agents"]);
    expect(links[1]).toHaveAttribute("href", "/agents");
  });

  it("shows the shortlist total in the badge", async () => {
    mockApi({
      "GET /shortlist": () => ({
        body: { items: Array.from({ length: 25 }, (_, index) => ({ id: `a${index}` })), total: 30 },
      }),
      "GET /resume-review": () => ({ body: { items: [] } }),
      "GET /outbox": () => ({
        body: { to_send: [], failed: [], drafts: [], waiting: [], queued: [] },
      }),
    });
    renderPage(<Layout />);

    expect(await screen.findByText("30")).toBeInTheDocument();
  });

  it("puts Jobs right after Shortlist and links to /jobs", async () => {
    await renderLayout();
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");
    const shortlist = links.findIndex((link) => link.getAttribute("href") === "/shortlist");

    expect(links[shortlist + 1]).toHaveAttribute("href", "/jobs");
    expect(links[shortlist + 1].textContent).toBe("Jobs");
  });

  it("groups the links under Today, Find jobs, Apply and You", async () => {
    await renderLayout();
    const nav = screen.getByRole("navigation", { name: "Main" });

    expect(within(nav).getAllByRole("heading").map((h) => h.textContent)).toEqual([
      "Today",
      "Find jobs",
      "Apply",
      "You",
    ]);
    expect(
      within(nav)
        .getAllByRole("link")
        .map((l) => l.textContent?.replace(/\d+$/, "").trim()),
    ).toEqual([
      "Pipeline",
      "Agents",
      "Activity",
      "Shortlist",
      "Jobs",
      "Nearby employers",
      "Resume builder",
      "Resume review",
      "Outbox and follow-ups",
      "My resume profile",
      "Settings",
    ]);
  });

  it("keeps the menu still on a computer", async () => {
    await renderLayout();
    const nav = screen.getByRole("navigation", { name: "Main" });

    for (const name of ["md:sticky", "md:top-0", "md:h-screen", "md:overflow-y-auto"]) {
      expect(nav).toHaveClass(name);
    }
  });

  it("opens and closes the menu on a phone", async () => {
    const user = userEvent.setup();
    await renderLayout();
    const button = screen.getByRole("button", { name: "Menu" });
    const links = document.getElementById("main-menu-links")!;

    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(links).toHaveClass("hidden");
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(links).not.toHaveClass("hidden");
    await user.click(screen.getByRole("link", { name: "Jobs" }));
    expect(button).toHaveAttribute("aria-expanded", "false");
    await user.click(button);
    await user.keyboard("{Escape}");
    expect(button).toHaveAttribute("aria-expanded", "false");
  });
});
