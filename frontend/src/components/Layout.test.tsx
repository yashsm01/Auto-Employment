import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { mockApi, renderPage } from "../test/utils";
import Layout from "./Layout";

describe("Layout", () => {
  it("puts Agents right after Pipeline", async () => {
    mockApi({
      "GET /shortlist": () => ({ body: { items: [{ id: "a1" }] } }),
      "GET /resume-review": () => ({ body: { items: [] } }),
      "GET /outbox": () => ({
        body: { to_send: [], failed: [], drafts: [], waiting: [], queued: [] },
      }),
    });
    renderPage(<Layout />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");

    expect(links.slice(0, 2).map((link) => link.textContent)).toEqual(["Pipeline", "Agents"]);
    expect(links[1]).toHaveAttribute("href", "/agents");
    // Wait for the shortlist count so the nav's queries settle inside the test.
    await screen.findByText("1");
  });

  it("puts Jobs right after Shortlist and links to /jobs", async () => {
    mockApi({
      "GET /shortlist": () => ({ body: { items: [{ id: "a1" }] } }),
      "GET /resume-review": () => ({ body: { items: [] } }),
      "GET /outbox": () => ({
        body: { to_send: [], failed: [], drafts: [], waiting: [], queued: [] },
      }),
    });
    renderPage(<Layout />);
    const nav = screen.getByRole("navigation", { name: "Main" });
    const links = within(nav).getAllByRole("link");
    const shortlist = links.findIndex((link) => link.getAttribute("href") === "/shortlist");

    expect(links[shortlist + 1]).toHaveAttribute("href", "/jobs");
    expect(links[shortlist + 1].textContent).toBe("Jobs");
    // Wait for the shortlist count so the nav's queries settle inside the test.
    await screen.findByText("1");
  });
});
