import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { PlaceRegion } from "../api/profile";
import { mockApi, renderPage } from "../test/utils";
import PlacePicker from "./PlacePicker";

const PLACES: PlaceRegion[] = [
  {
    name: "Auckland",
    island: "North",
    towns: [],
    hint: "Auckland CBD, North Shore, Albany…",
    aliases: [{ name: "North Shore", town: null }],
  },
  {
    name: "Wellington",
    island: "North",
    towns: ["Wellington City", "Lower Hutt", "Upper Hutt", "Porirua", "Kāpiti Coast", "Wairarapa"],
    hint: "Wellington City, Lower Hutt, Upper Hutt…",
    aliases: [],
  },
  {
    name: "Waikato",
    island: "North",
    towns: ["Hamilton", "Taupō"],
    hint: "Hamilton, Taupō…",
    aliases: [],
  },
  {
    name: "Canterbury",
    island: "South",
    towns: [
      "Christchurch",
      "Rolleston",
      "Lincoln",
      "Rangiora",
      "Kaiapoi",
      "Ashburton",
      "Timaru",
      "Kaikōura",
      "Waimate",
    ],
    hint: "Christchurch, Rolleston, Lincoln…",
    aliases: [{ name: "Ōtautahi", town: "Christchurch" }],
  },
  {
    name: "Manawatū-Whanganui",
    island: "North",
    towns: ["Palmerston North", "Whanganui"],
    hint: "Palmerston North, Whanganui…",
    aliases: [
      { name: "Manawatu", town: null },
      { name: "Wanganui", town: "Whanganui" },
    ],
  },
];

function Picker({
  initial,
  onlyInitial = initial.length > 0,
  onChange,
}: {
  initial: string[];
  onlyInitial?: boolean;
  onChange?: (next: string[]) => void;
}) {
  const [value, setValue] = useState(initial);
  const [onlyThese, setOnlyThese] = useState(onlyInitial);
  return (
    <PlacePicker
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      onlyThese={onlyThese}
      onOnlyTheseChange={setOnlyThese}
    />
  );
}

function renderPicker(initial: string[], onChange?: (next: string[]) => void, onlyInitial?: boolean) {
  mockApi({ "GET /profile/places": () => ({ body: PLACES }) });
  return renderPage(<Picker initial={initial} onChange={onChange} onlyInitial={onlyInitial} />);
}

const chips = () => within(screen.getByRole("list", { name: "Your places" })).getAllByRole("listitem");
const chipTexts = () => chips().map((chip) => chip.querySelector("span")?.textContent);

describe("PlacePicker", () => {
  it("starts on All of New Zealand when nothing is saved", async () => {
    renderPicker([]);

    expect(await screen.findByRole("radio", { name: "All of New Zealand" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Only these places" })).not.toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Canterbury" })).toBeNull();
  });

  it("ticking a region saves the whole region", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker([], onChange, true);

    await user.click(await screen.findByRole("checkbox", { name: "Canterbury" }));

    expect(onChange).toHaveBeenLastCalledWith(["Canterbury"]);
    expect(chipTexts()).toEqual(["Canterbury (region)"]);
  });

  it("ticking one town saves only that town", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker([], onChange, true);

    await user.click(await screen.findByRole("button", { name: "Show towns in Canterbury" }));
    await user.click(screen.getByRole("checkbox", { name: "Timaru" }));

    expect(onChange).toHaveBeenLastCalledWith(["Timaru"]);
    expect(screen.getByText("1 of 9 towns")).toBeInTheDocument();
  });

  it("unticking a town of a ticked region keeps the other towns", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker(["Wellington"], onChange);

    await user.click(await screen.findByRole("button", { name: "Show towns in Wellington" }));
    await user.click(screen.getByRole("checkbox", { name: "Wairarapa" }));

    expect(onChange).toHaveBeenLastCalledWith([
      "Wellington City",
      "Lower Hutt",
      "Upper Hutt",
      "Porirua",
      "Kāpiti Coast",
    ]);
  });

  it("saved names tick the right boxes", async () => {
    renderPicker(["Christchurch", "Wellington", "Remote NZ", "Tokomaru Bay"]);

    expect(await screen.findByRole("checkbox", { name: "Christchurch" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Wellington" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Remote jobs in New Zealand" })).toBeChecked();
    expect(chipTexts()).toEqual([
      "Christchurch",
      "Wellington (region)",
      "Remote jobs in New Zealand",
      "Tokomaru Bay",
    ]);
  });

  it("names are compared folded, so a saved taupo ticks Taupō", async () => {
    renderPicker(["taupo"]);

    expect(await screen.findByRole("checkbox", { name: "Taupō" })).toBeChecked();
    expect(screen.getByText("1 of 2 towns")).toBeInTheDocument();
  });

  it("adding a typed place uses the picker name when it matches", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker([], onChange, true);
    await screen.findByRole("radio", { name: "Only these places" });

    await user.type(screen.getByLabelText("Type a place"), "timaru{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(["Timaru"]);

    await user.type(screen.getByLabelText("Type a place"), "Tokomaru Bay");
    await user.click(screen.getByRole("button", { name: "Add a place" }));
    expect(onChange).toHaveBeenLastCalledWith(["Timaru", "Tokomaru Bay"]);
  });

  it("a saved region alias ticks its region and shows the region name", async () => {
    renderPicker(["Manawatu"]);

    expect(await screen.findByRole("checkbox", { name: "Manawatū-Whanganui" })).toBeChecked();
    expect(chipTexts()).toEqual(["Manawatū-Whanganui (region)"]);
  });

  it("a saved town alias ticks its town and shows the town name", async () => {
    renderPicker(["Ōtautahi"]);

    expect(await screen.findByRole("checkbox", { name: "Christchurch" })).toBeChecked();
    expect(chipTexts()).toEqual(["Christchurch"]);
  });

  it("unticking a region removes the alias value that meant it and keeps the rest", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker(["Manawatu", "Timaru"], onChange);

    await user.click(await screen.findByRole("checkbox", { name: "Manawatū-Whanganui" }));

    expect(onChange).toHaveBeenLastCalledWith(["Timaru"]);
  });

  it("removing a town chip removes every saved value that means that town", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker(["Ōtautahi", "Christchurch", "Timaru"], onChange);
    await screen.findByRole("checkbox", { name: "Christchurch" });

    // Two chips read "Christchurch": the alias and the town. Removing either removes both.
    const [firstChip] = screen.getAllByRole("button", { name: "Remove Christchurch" });
    await user.click(firstChip);

    expect(onChange).toHaveBeenLastCalledWith(["Timaru"]);
  });

  it("typing a region alias adds the picker name of the region", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker([], onChange, true);
    await screen.findByRole("radio", { name: "Only these places" });

    await user.type(screen.getByLabelText("Type a place"), "manawatu{Enter}");

    expect(onChange).toHaveBeenLastCalledWith(["Manawatū-Whanganui"]);
  });

  it("a failed place list keeps the radios and shows the error above the regions", async () => {
    mockApi({
      "GET /profile/places": () => ({ status: 500, body: { detail: "Places are unavailable." } }),
    });
    renderPage(<Picker initial={[]} onlyInitial />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Places are unavailable.");
    expect(screen.getByRole("radio", { name: "All of New Zealand" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Only these places" })).toBeChecked();
  });

  it("typing Remote when a remote place is saved adds nothing", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker(["Remote NZ"], onChange);
    await screen.findByRole("checkbox", { name: "Remote jobs in New Zealand" });

    await user.type(screen.getByLabelText("Type a place"), "remote{Enter}");

    expect(onChange).not.toHaveBeenCalled();
  });

  it("typing Remote when none is saved adds Remote NZ", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker([], onChange, true);
    await screen.findByRole("radio", { name: "Only these places" });

    await user.type(screen.getByLabelText("Type a place"), "Remote{Enter}");

    expect(onChange).toHaveBeenLastCalledWith(["Remote NZ"]);
  });

  it("only these places with nothing ticked warns", async () => {
    const user = userEvent.setup();
    renderPicker([]);

    await user.click(await screen.findByRole("radio", { name: "Only these places" }));

    expect(
      screen.getByText("Choose at least one place, or choose All of New Zealand."),
    ).toBeInTheDocument();
  });

  it("does not show a blank saved place", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderPicker(["", "Timaru"], onChange);
    await screen.findByRole("checkbox", { name: "Timaru" });

    expect(chipTexts()).toEqual(["Timaru"]);
    await user.type(screen.getByLabelText("Type a place"), "Wellington{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(["Timaru", "Wellington"]);
  });
});
