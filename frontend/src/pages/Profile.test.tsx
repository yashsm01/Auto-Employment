import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import type { PlaceRegion, ProfileView } from "../api/profile";
import { mockApi, renderPage, type Call } from "../test/utils";
import Profile from "./Profile";

function profile(overrides: Partial<ProfileView> = {}): ProfileView {
  return {
    is_example: false,
    filename: "resume.pdf",
    titles: ["Python Developer"],
    skills: [
      { name: "Python", years: 2, level: null },
      { name: "SQL", years: null, level: null },
    ],
    tools: [],
    industries: ["Logistics"],
    seniority: "junior",
    search_queries: ["Python Developer Auckland"],
    regions: ["Auckland"],
    work_rights: "open_visa",
    salary_min: 65000,
    avoid_keywords: ["senior"],
    shortlist_threshold: 70,
    boards: [],
    connections: { claude: true, gemini: false, trademe: false, gmail: false, places: false, tavily: false },
    warning: null,
    contact: { name: "Sample Person", email: "sample@example.invalid", phone: "021 000 0000" },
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
    name: "Wellington",
    island: "North",
    towns: ["Wellington City", "Lower Hutt", "Upper Hutt", "Porirua", "Kāpiti Coast", "Wairarapa"],
    hint: "Wellington City, Lower Hutt, Upper Hutt…",
    aliases: [],
  },
  {
    name: "Canterbury",
    island: "South",
    towns: ["Christchurch", "Rolleston", "Lincoln", "Rangiora", "Kaiapoi", "Ashburton", "Timaru", "Kaikōura", "Waimate"],
    hint: "Christchurch, Rolleston, Lincoln…",
    aliases: [],
  },
];

const deepSearch = () => ({
  body: { enabled: false, monthly_limit: 30, used_this_month: 0, available: true },
});

const oldCv = {
  id: "old-id",
  filename: "old.pdf",
  uploaded_at: "2026-11-20T12:00:00Z",
  titles: ["Office Administrator"],
  current: false,
};
const newCv = {
  id: "new-id",
  filename: "resume.pdf",
  uploaded_at: "2026-12-06T12:00:00Z",
  titles: ["Python Developer"],
  current: true,
};

function withProfile(initial: ProfileView, extra = {}) {
  let current = initial;
  return mockApi({
    "GET /profile": () => ({ body: current }),
    "GET /deep-search": deepSearch,
    "GET /profile/places": () => ({ body: PLACES }),
    "GET /profile/resumes": () => ({ body: [] }),
    "GET /auto-mode": () => ({ body: { business_types: [], business_types_suggested: [] } }),
    "PUT /profile": (body) => {
      current = { ...current, ...(body as Partial<ProfileView>) };
      return { body: current };
    },
    ...extra,
  });
}

const savedBody = (calls: Call[]) =>
  calls.find((call) => call.method === "PUT")?.body as Partial<ProfileView>;

const openTab = (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(screen.getByRole("tab", { name }));

describe("Profile", () => {
  it("shows what was read from the resume", async () => {
    withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);

    expect(await screen.findByText("resume.pdf")).toBeInTheDocument();
    expect(screen.getByText("Python Developer")).toBeInTheDocument();
    expect(screen.getByText("Python · 2 yrs")).toBeInTheDocument();
    expect(screen.getByText("SQL")).toBeInTheDocument();
    await openTab(user, "Search");
    expect(screen.getByLabelText("Work rights")).toHaveValue("open_visa");
  });

  it("labels the example profile", async () => {
    withProfile(profile({ is_example: true, filename: null }));
    renderPage(<Profile />);

    expect(await screen.findByText("Example data")).toBeInTheDocument();
    expect(screen.getByText(/upload your resume/i)).toBeInTheDocument();
  });

  it("uploads a resume and shows any warning", async () => {
    const calls = withProfile(profile(), {
      "POST /profile/resume": () => ({
        body: profile({ filename: "new.pdf", warning: "Please check your titles and skills." }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    const file = new File(["%PDF-"], "new.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("Upload resume"), file);

    expect(await screen.findByRole("status")).toHaveTextContent("check your titles");
    const upload = calls.find((call) => call.path === "/profile/resume")!;
    expect((upload.body as FormData).get("file")).toBeInstanceOf(File);
  });

  it("shows why an upload failed", async () => {
    withProfile(profile(), {
      "POST /profile/resume": () => ({
        status: 400,
        body: { detail: "This file is not a valid PDF." },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.upload(
      screen.getByLabelText("Upload resume"),
      new File(["x"], "bad.pdf", { type: "application/pdf" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("not a valid PDF");
  });

  it("saves edited skills, searches and preferences", async () => {
    const calls = withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.click(screen.getByRole("button", { name: "Remove SQL" }));
    await user.type(screen.getByLabelText("Add a skill"), "Docker{Enter}");
    await openTab(user, "Search");
    await user.type(screen.getByLabelText("Add a search"), "API developer Wellington{Enter}");
    await user.click(await screen.findByRole("checkbox", { name: "Wellington" }));
    await user.selectOptions(screen.getByLabelText("Work rights"), "resident");
    await user.clear(screen.getByLabelText("Lowest salary (NZ$ a year)"));
    await user.type(screen.getByLabelText("Lowest salary (NZ$ a year)"), "80000");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Profile saved.");
    const body = savedBody(calls);
    expect(body.skills?.map((skill) => skill.name)).toEqual(["Python", "Docker"]);
    expect(body.search_queries).toEqual(["Python Developer Auckland", "API developer Wellington"]);
    expect(body.regions).toEqual(["Auckland", "Wellington"]);
    expect(body.work_rights).toBe("resident");
    expect(body.salary_min).toBe(80000);
  });

  it("saves a blank salary and unknown work rights as empty", async () => {
    const calls = withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await openTab(user, "Search");
    await user.clear(screen.getByLabelText("Lowest salary (NZ$ a year)"));
    await user.selectOptions(screen.getByLabelText("Work rights"), "");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Profile saved.");
    expect(savedBody(calls).salary_min).toBeNull();
    expect(savedBody(calls).work_rights).toBeNull();
  });

  it("adds and removes a company careers board", async () => {
    const calls = withProfile(
      profile({ boards: [{ platform: "lever", token: "oldco", company: "Old Co" }] }),
    );
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("Old Co");
    await openTab(user, "Search");

    await user.click(screen.getByRole("button", { name: "Remove Old Co" }));
    await user.selectOptions(screen.getByLabelText("Platform"), "greenhouse");
    await user.type(screen.getByLabelText("Board name"), "exampleco");
    await user.type(screen.getByLabelText("Company name"), "Example Co");
    await user.click(screen.getByRole("button", { name: "Add board" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Profile saved.");
    expect(savedBody(calls).boards).toEqual([
      { platform: "greenhouse", token: "exampleco", company: "Example Co" },
    ]);
  });

  it("refuses an invalid board name", async () => {
    withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");
    await openTab(user, "Search");

    await user.type(screen.getByLabelText("Board name"), "../admin");
    await user.type(screen.getByLabelText("Company name"), "Example Co");
    await user.click(screen.getByRole("button", { name: "Add board" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Board name");
    expect(screen.queryByRole("button", { name: "Remove Example Co" })).toBeNull();
  });

  it("saves and then runs a search", async () => {
    const calls = withProfile(profile(), {
      "POST /runs/lead": () => ({
        body: { id: "r1", status: "ok", output: { new_jobs: 4, shortlisted: 2, errors: [] }, error: null },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.type(screen.getByLabelText("Add a skill"), "Docker{Enter}");
    await user.click(screen.getByRole("button", { name: "Save and run search" }));

    expect(await screen.findByText(/4 new jobs, 2 shortlisted/)).toBeInTheDocument();
    const order = calls.filter((call) => call.method !== "GET").map((call) => call.method);
    expect(order).toEqual(["PUT", "POST"]);
  });

  it("shows which services are connected", async () => {
    withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");
    await openTab(user, "Connections");

    const section = (await screen.findByRole("heading", { name: "Connections" })).closest("section")!;

    expect(within(section).getByText("Claude").parentElement).toHaveTextContent("Connected");
    expect(within(section).getByText("Trade Me").parentElement).toHaveTextContent("Not connected");
  });

  it("adds any New Zealand town", async () => {
    const calls = withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await openTab(user, "Search");
    await user.type(await screen.findByLabelText("Type a place"), " Timaru {Enter}");

    expect(screen.getByRole("checkbox", { name: "Timaru" })).toBeChecked();
    expect(screen.getByLabelText("Type a place")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Profile saved.");
    expect(savedBody(calls).regions).toEqual(["Auckland", "Timaru"]);
  });

  it("removes a place from the chips", async () => {
    const calls = withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await openTab(user, "Search");
    await user.type(await screen.findByLabelText("Type a place"), "Timaru{Enter}");
    await user.click(screen.getByRole("button", { name: "Remove Timaru" }));
    await user.type(screen.getByLabelText("Add a search"), "Driver{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Profile saved.");
    expect(savedBody(calls).regions).toEqual(["Auckland"]);
  });

  it("does not add a typed place twice", async () => {
    const calls = withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await openTab(user, "Search");
    await user.type(await screen.findByLabelText("Type a place"), "auckland{Enter}");

    expect(within(screen.getByRole("list", { name: "Your places" })).getAllByRole("listitem")).toHaveLength(1);
    await user.type(screen.getByLabelText("Add a search"), "Driver{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Profile saved.");
    expect(savedBody(calls).regions).toEqual(["Auckland"]);
  });

  it("can search all of New Zealand", async () => {
    const calls = withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");
    await openTab(user, "Search");
    const everywhere = await screen.findByRole("radio", { name: "All of New Zealand" });
    expect(everywhere).not.toBeChecked();

    await user.click(everywhere);

    expect(everywhere).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Auckland" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Profile saved.");
    expect(savedBody(calls).regions).toEqual([]);
  });

  it("region check boxes show only after Only these places is chosen", async () => {
    withProfile(profile({ regions: [] }));
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");
    await openTab(user, "Search");
    expect(await screen.findByRole("radio", { name: "All of New Zealand" })).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Wellington" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "Only these places" }));

    expect(await screen.findByRole("checkbox", { name: "Wellington" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "All of New Zealand" })).not.toBeChecked();
    expect(screen.getByRole("radio", { name: "Only these places" })).toBeChecked();
  });

  it("save buttons are disabled when only these places has nothing ticked", async () => {
    withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await openTab(user, "Search");
    await user.click(await screen.findByRole("checkbox", { name: "Auckland" }));

    expect(
      screen.getByText("Choose at least one place, or choose All of New Zealand."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save and run search" })).toBeDisabled();
  });

  it("old saved places show in the picker", async () => {
    withProfile(profile({ regions: ["Christchurch", "Wellington"] }));
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");
    await openTab(user, "Search");

    const chips = within(await screen.findByRole("list", { name: "Your places" }));
    expect(chips.getByText("Christchurch")).toBeInTheDocument();
    expect(chips.getByText("Wellington (region)")).toBeInTheDocument();
  });

  it("saves your name and contact details for resumes", async () => {
    const calls = withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await openTab(user, "Your details");
    expect(screen.getByLabelText("Full name")).toHaveValue("Sample Person");
    await user.clear(screen.getByLabelText("Full name"));
    await user.type(screen.getByLabelText("Full name"), "Sam Person");
    await user.clear(screen.getByLabelText("Phone"));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Profile saved.");
    expect(savedBody(calls).contact).toEqual({
      name: "Sam Person",
      email: "sample@example.invalid",
      phone: null,
    });
  });

  it("keeps unsaved edits when the profile refreshes in the background", async () => {
    withProfile(profile());
    const user = userEvent.setup();
    const { client } = renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.click(screen.getByRole("button", { name: "Remove SQL" }));
    await openTab(user, "Search");
    await user.type(screen.getByLabelText("Board name"), "exampleco");
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["profile"] });
      // React Query tells components about new data on a later tick.
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(screen.queryByText("SQL")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Board name")).toHaveValue("exampleco");
  });

  it("shows the saved values after saving", async () => {
    withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.type(screen.getByLabelText("Add a skill"), "Docker{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await screen.findByText("Profile saved.");
    expect(screen.getByText("Docker")).toBeInTheDocument();
  });

  it("shows the new resume's details after an upload", async () => {
    withProfile(profile(), {
      "POST /profile/resume": () => ({
        body: profile({ filename: "new.pdf", titles: ["Data Engineer"] }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.upload(
      screen.getByLabelText("Upload resume"),
      new File(["%PDF-"], "new.pdf", { type: "application/pdf" }),
    );

    expect(await screen.findByText("Data Engineer")).toBeInTheDocument();
    expect(screen.queryByText("Python Developer")).not.toBeInTheDocument();
  });

  it("keeps edits and shows the error when saving fails", async () => {
    mockApi({
      "GET /profile": () => ({ body: profile() }),
      "GET /deep-search": deepSearch,
      "GET /profile/places": () => ({ body: PLACES }),
      "GET /profile/resumes": () => ({ body: [] }),
      "GET /auto-mode": () => ({ body: { business_types: [], business_types_suggested: [] } }),
      "PUT /profile": () => ({ status: 500, body: { detail: "Database down" } }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.click(screen.getByRole("button", { name: "Remove SQL" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Database down"));
    expect(screen.queryByText("SQL")).not.toBeInTheDocument();
  });

  it("says how many jobs were closed outside the saved areas", async () => {
    withProfile(profile(), {
      "PUT /profile": (body: unknown) => ({
        body: { ...profile(), ...(body as object), closed_outside_areas: 1 },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.type(screen.getByLabelText("Add a skill"), "Docker{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Closed 1 job outside your areas.")).toBeInTheDocument();
  });

  it("counts jobs closed outside the saved areas", async () => {
    withProfile(profile(), {
      "PUT /profile": (body: unknown) => ({
        body: { ...profile(), ...(body as object), closed_outside_areas: 3 },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.type(screen.getByLabelText("Add a skill"), "Docker{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Closed 3 jobs outside your areas.")).toBeInTheDocument();
  });

  it("says how many jobs were reopened by a lower shortlist score", async () => {
    withProfile(profile(), {
      "PUT /profile": (body: unknown) => ({
        body: { ...profile(), ...(body as object), reopened: 2 },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.type(screen.getByLabelText("Add a skill"), "Docker{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Reopened 2 jobs that now pass your shortlist score."),
    ).toBeInTheDocument();
  });

  it("switches to another CV and reloads the form", async () => {
    const calls = withProfile(profile(), {
      "GET /profile/resumes": () => ({ body: [newCv, oldCv] }),
      "PUT /profile/resumes/old-id/current": () => ({
        body: profile({ filename: "old.pdf", titles: ["Office Administrator"] }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.type(screen.getByLabelText("Add a job title"), "Unsaved Title{Enter}");
    const other = (await screen.findByText("old.pdf")).closest("li")!;
    await user.click(within(other).getByRole("button", { name: "Use this CV: old.pdf" }));

    const form = screen.getByRole("heading", { name: "What was read" }).closest("section")!;
    expect(await within(form).findByText("Office Administrator")).toBeInTheDocument();
    expect(within(form).queryByText("Unsaved Title")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Now using old.pdf. New searches and tailored CVs use this CV.",
    );
    expect(calls.filter((call) => call.path === "/profile/resumes")).toHaveLength(2);
  });

  it("disables Save while a CV switch is pending", async () => {
    let finishSwitch!: (reply: { body: ProfileView }) => void;
    const calls = withProfile(profile(), {
      "GET /profile/resumes": () => ({ body: [newCv, oldCv] }),
      "PUT /profile/resumes/old-id/current": () =>
        new Promise((resolve) => {
          finishSwitch = resolve;
        }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.type(screen.getByLabelText("Add a job title"), "Unsaved Title{Enter}");
    const other = (await screen.findByText("old.pdf")).closest("li")!;
    await user.click(within(other).getByRole("button", { name: "Use this CV: old.pdf" }));
    await waitFor(() => expect(calls.some((call) => call.method === "PUT")).toBe(true));

    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Working…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Choose resume file" })).toBeDisabled();

    await act(async () => {
      finishSwitch({ body: profile({ filename: "old.pdf", titles: ["Office Administrator"] }) });
    });

    expect(await screen.findByRole("status")).toHaveTextContent("Now using old.pdf");
    // The new CV's form loads with no change, so the Save bar is gone.
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    const form = screen.getByRole("heading", { name: "What was read" }).closest("section")!;
    expect(await within(form).findByText("Office Administrator")).toBeInTheDocument();
  });

  it("shows the CV tab first and keeps edits when switching tabs", async () => {
    withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    expect(screen.getByRole("tab", { name: "Your CV" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("heading", { name: "Search settings" })).toBeNull();
    await user.type(screen.getByLabelText("Add a skill"), "Docker{Enter}");
    await openTab(user, "Search");
    expect(screen.getByRole("heading", { name: "Search settings" })).toBeInTheDocument();
    await openTab(user, "Your CV");

    expect(screen.getByText("Docker")).toBeInTheDocument();
  });

  it("shows the Save bar only after a change", async () => {
    withProfile(profile());
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();

    await user.type(screen.getByLabelText("Add a skill"), "Docker{Enter}");

    expect(screen.getByText("You have unsaved changes")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("shows the Save bar after an upload until you save", async () => {
    withProfile(profile(), {
      "POST /profile/resume": () => ({ body: profile({ filename: "new.pdf" }) }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.upload(
      screen.getByLabelText("Upload resume"),
      new File(["%PDF-"], "new.pdf", { type: "application/pdf" }),
    );

    expect(await screen.findByText("Check what was read, then save.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Profile saved.");
    expect(screen.queryByText("Check what was read, then save.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("does not refetch the CV list or business types when a save reloads the form", async () => {
    const calls = withProfile(profile(), {
      "GET /profile/resumes": () => ({ body: [newCv, oldCv] }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("old.pdf");
    await openTab(user, "Search");
    await screen.findByText("Google Maps business types: none saved yet");
    const gets = (path: string) =>
      calls.filter((call) => call.method === "GET" && call.path === path).length;
    const listed = gets("/profile/resumes");
    const types = gets("/auto-mode");

    await user.type(screen.getByLabelText("Add a search"), "Driver{Enter}");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Profile saved.");

    expect(gets("/profile/resumes")).toBe(listed);
    expect(gets("/auto-mode")).toBe(types);
  });

  it("drops a skill typed but not added when the CV is switched", async () => {
    withProfile(profile(), {
      "GET /profile/resumes": () => ({ body: [newCv, oldCv] }),
      "PUT /profile/resumes/old-id/current": () => ({
        body: profile({ filename: "old.pdf", titles: ["Office Administrator"], skills: [] }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.type(screen.getByLabelText("Add a skill"), "Docker");
    const other = (await screen.findByText("old.pdf")).closest("li")!;
    await user.click(within(other).getByRole("button", { name: "Use this CV: old.pdf" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Now using old.pdf");

    await user.type(screen.getByLabelText("Add a skill"), "{Enter}");
    expect(screen.queryByText("Docker")).toBeNull();
  });

  it("drops a word to avoid typed but not added when the CV is switched", async () => {
    withProfile(profile(), {
      "GET /profile/resumes": () => ({ body: [newCv, oldCv] }),
      "PUT /profile/resumes/old-id/current": () => ({
        body: profile({ filename: "old.pdf", titles: ["Office Administrator"], avoid_keywords: [] }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await openTab(user, "Search");
    await user.type(screen.getByLabelText("Add a word to avoid"), "Gardening");
    await openTab(user, "Your CV");
    const other = (await screen.findByText("old.pdf")).closest("li")!;
    await user.click(within(other).getByRole("button", { name: "Use this CV: old.pdf" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Now using old.pdf");

    await openTab(user, "Search");
    await user.type(screen.getByLabelText("Add a word to avoid"), "{Enter}");
    expect(screen.queryByText("Gardening")).toBeNull();
  });

  it("clears the upload prompt when the CV is switched", async () => {
    withProfile(profile(), {
      "POST /profile/resume": () => ({ body: profile({ filename: "new.pdf" }) }),
      "GET /profile/resumes": () => ({ body: [newCv, oldCv] }),
      "PUT /profile/resumes/old-id/current": () => ({
        body: profile({ filename: "old.pdf", titles: ["Office Administrator"] }),
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");

    await user.upload(
      screen.getByLabelText("Upload resume"),
      new File(["%PDF-"], "new.pdf", { type: "application/pdf" }),
    );
    expect(await screen.findByText("Check what was read, then save.")).toBeInTheDocument();

    const other = (await screen.findByText("old.pdf")).closest("li")!;
    await user.click(within(other).getByRole("button", { name: "Use this CV: old.pdf" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Now using old.pdf");
    expect(screen.queryByText("Check what was read, then save.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  it("opens the tab named in the address", async () => {
    withProfile(profile());
    renderPage(<Profile />, "/profile?tab=search");
    await screen.findByText("resume.pdf");

    expect(screen.getByRole("tab", { name: "Search" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { name: "Search settings" })).toBeInTheDocument();
    expect(
      await screen.findByText("Google Maps business types: none saved yet"),
    ).toBeInTheDocument();
  });

  it("lists the Google Maps business types with a link to Settings", async () => {
    withProfile(profile(), {
      "GET /auto-mode": () => ({
        body: { business_types: ["plumbing", "IT services"], business_types_suggested: ["cafe"] },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");
    await openTab(user, "Search");

    expect(
      await screen.findByText("Google Maps business types: plumbing, IT services"),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute("href", "/settings");
  });

  it("shows the suggested business types when none are saved", async () => {
    withProfile(profile(), {
      "GET /auto-mode": () => ({
        body: { business_types: [], business_types_suggested: ["cafe"] },
      }),
    });
    const user = userEvent.setup();
    renderPage(<Profile />);
    await screen.findByText("resume.pdf");
    await openTab(user, "Search");

    expect(await screen.findByText("Google Maps business types: cafe")).toBeInTheDocument();
  });
});
