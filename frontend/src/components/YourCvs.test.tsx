import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { ProfileView, ResumeChoice } from "../api/profile";
import { useChooseResume } from "../hooks/useProfile";
import { mockApi, renderPage } from "../test/utils";
import YourCvs from "./YourCvs";

// The page owns the switch mutation, so the test does the same.
function Harness({ busy, onChosen }: { busy: boolean; onChosen: (profile: ProfileView) => void }) {
  const chooseMutation = useChooseResume();
  return <YourCvs busy={busy} chooseMutation={chooseMutation} onChosen={onChosen} />;
}

const newer: ResumeChoice = {
  id: "new-id",
  filename: "new.pdf",
  uploaded_at: "2026-12-06T12:00:00Z",
  titles: ["Data Engineer"],
  current: true,
};

const older: ResumeChoice = {
  id: "old-id",
  filename: "old.pdf",
  uploaded_at: "2026-11-20T12:00:00Z",
  titles: [],
  current: false,
};

const chosen = { filename: "old.pdf", titles: ["Office Administrator"] } as ProfileView;

describe("YourCvs", () => {
  it("lists your CVs and marks the current one", async () => {
    mockApi({ "GET /profile/resumes": () => ({ body: [newer, older] }) });
    renderPage(<Harness busy={false} onChosen={vi.fn()} />);

    expect(screen.getByRole("heading", { name: "Your CVs" })).toBeInTheDocument();
    const current = (await screen.findByText("new.pdf")).closest("li")!;
    expect(within(current).getByText("6 Dec 2026")).toBeInTheDocument();
    expect(within(current).getByText("Data Engineer")).toBeInTheDocument();
    expect(within(current).getByText("Current")).toBeInTheDocument();
    expect(within(current).queryByRole("button")).toBeNull();

    const other = screen.getByText("old.pdf").closest("li")!;
    expect(within(other).getByRole("button", { name: "Use this CV: old.pdf" })).toBeEnabled();
    expect(within(other).getByText("No job titles were read from this CV")).toBeInTheDocument();
  });

  it("hands the chosen profile to the page", async () => {
    mockApi({
      "GET /profile/resumes": () => ({ body: [newer, older] }),
      "PUT /profile/resumes/old-id/current": () => ({ body: chosen }),
    });
    const onChosen = vi.fn();
    const user = userEvent.setup();
    renderPage(<Harness busy={false} onChosen={onChosen} />);

    const other = (await screen.findByText("old.pdf")).closest("li")!;
    await user.click(within(other).getByRole("button", { name: "Use this CV: old.pdf" }));

    await vi.waitFor(() => expect(onChosen).toHaveBeenCalledWith(chosen));
  });

  it("disables Use this CV while busy", async () => {
    mockApi({ "GET /profile/resumes": () => ({ body: [newer, older] }) });
    renderPage(<Harness busy={true} onChosen={vi.fn()} />);

    const other = (await screen.findByText("old.pdf")).closest("li")!;
    expect(within(other).getByRole("button", { name: "Use this CV: old.pdf" })).toBeDisabled();
  });

  it("shows why choosing a CV failed", async () => {
    mockApi({
      "GET /profile/resumes": () => ({ body: [newer, older] }),
      "PUT /profile/resumes/old-id/current": () => ({
        status: 404,
        body: { detail: "CV not found" },
      }),
    });
    const onChosen = vi.fn();
    const user = userEvent.setup();
    renderPage(<Harness busy={false} onChosen={onChosen} />);

    const other = (await screen.findByText("old.pdf")).closest("li")!;
    await user.click(within(other).getByRole("button", { name: "Use this CV: old.pdf" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("CV not found");
    expect(onChosen).not.toHaveBeenCalled();
  });
});
