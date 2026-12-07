import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useListParams } from "../../hooks/useListParams";
import FilterBar, { type ExtraChip, type FilterDef } from "./FilterBar";

const town: FilterDef = {
  name: "town",
  label: "Town",
  options: [
    { value: "Timaru", label: "Timaru", count: 18 },
    { value: "Oamaru", label: "Oamaru", count: 4 },
  ],
};

function props(overrides: Partial<Parameters<typeof FilterBar>[0]> = {}) {
  return {
    searchLabel: "Search jobs",
    search: "",
    onSearch: vi.fn(),
    filters: [town],
    values: {},
    onFilter: vi.fn(),
    total: 0,
    updating: false,
    onClear: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("FilterBar", () => {
  it("lists the options with counts, with Any first", () => {
    render(<FilterBar {...props()} />);
    const options = within(screen.getByLabelText("Town")).getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Any",
      "Timaru (18)",
      "Oamaru (4)",
    ]);
  });

  it("adds a chosen value that is missing from the options, and its chip still shows", () => {
    render(<FilterBar {...props({ values: { town: "town:Nowhere" } })} />);
    expect(screen.getByRole("option", { name: "town:Nowhere (0)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove Town filter" })).toHaveTextContent(
      "Town: town:Nowhere",
    );
  });

  it("waits 400 ms before onSearch, and Enter calls it at once", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<FilterBar {...props({ onSearch })} />);
    const input = screen.getByLabelText("Search jobs");

    fireEvent.change(input, { target: { value: "  welder " } });
    vi.advanceTimersByTime(399);
    expect(onSearch).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onSearch).toHaveBeenCalledWith("welder");

    fireEvent.change(input, { target: { value: "joiner" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSearch).toHaveBeenLastCalledWith("joiner");
    expect(onSearch).toHaveBeenCalledTimes(2);
  });

  it("calls onFilter with an empty value when a chip is removed", async () => {
    const user = userEvent.setup();
    const onFilter = vi.fn();
    render(<FilterBar {...props({ values: { town: "Timaru" }, onFilter })} />);
    await user.click(screen.getByRole("button", { name: "Remove Town filter" }));
    expect(onFilter).toHaveBeenCalledWith("town", "");
  });

  it("shows Clear filters only when there is a chip, and shows the match count", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    const { rerender } = render(<FilterBar {...props({ onClear })} />);
    expect(screen.queryByRole("button", { name: "Clear filters" })).not.toBeInTheDocument();
    expect(screen.getByText("0 match")).toBeInTheDocument();

    rerender(<FilterBar {...props({ onClear, search: "welder" })} />);
    expect(screen.getByText("Search: welder")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClear).toHaveBeenCalledTimes(1);

    rerender(<FilterBar {...props({ onClear, total: 1 })} />);
    expect(screen.getByText("1 match")).toBeInTheDocument();
    rerender(<FilterBar {...props({ onClear, total: 2 })} />);
    expect(screen.getByText("2 match")).toBeInTheDocument();
  });

  it("shows Updating while the list is updating", () => {
    const { rerender } = render(<FilterBar {...props({ updating: true })} />);
    expect(screen.getByText("Updating…")).toBeInTheDocument();
    rerender(<FilterBar {...props({ updating: false })} />);
    expect(screen.queryByText("Updating…")).not.toBeInTheDocument();
  });

  it("shows extra chips and removes them through their own handler", async () => {
    const user = userEvent.setup();
    const onRemove = vi.fn();
    const extra: ExtraChip[] = [{ key: "score", label: "Score: 60 and up", onRemove }];
    render(<FilterBar {...props({ extraChips: extra })} />);
    await user.click(screen.getByRole("button", { name: "Remove Score: 60 and up" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("does not run a pending search after Clear filters", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const onClear = vi.fn();
    render(<FilterBar {...props({ values: { town: "Timaru" }, onSearch, onClear })} />);
    const input = screen.getByLabelText("Search jobs");

    fireEvent.change(input, { target: { value: "welder" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue("");

    act(() => vi.advanceTimersByTime(1000));
    expect(onSearch).not.toHaveBeenCalledWith("welder");
  });

  it("keeps the typed space and keystrokes when the page echoes a debounced search back", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const { rerender } = render(<FilterBar {...props({ onSearch })} />);
    const input = screen.getByLabelText("Search jobs");

    fireEvent.change(input, { target: { value: "software " } });
    act(() => vi.advanceTimersByTime(400));
    expect(onSearch).toHaveBeenCalledWith("software");

    rerender(<FilterBar {...props({ onSearch, search: "software" })} />);
    expect(input).toHaveValue("software ");
    fireEvent.change(input, { target: { value: `${(input as HTMLInputElement).value}d` } });
    expect(input).toHaveValue("software d");
  });

  it("Enter sends a search once, and the pending timer does not send it again", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    render(<FilterBar {...props({ onSearch })} />);
    const input = screen.getByLabelText("Search jobs");

    fireEvent.change(input, { target: { value: "welder" } });
    fireEvent.keyDown(input, { key: "Enter" });
    act(() => vi.advanceTimersByTime(400));
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledWith("welder");
  });

  it("an outside search change cancels a pending search and shows the new value", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const { rerender } = render(<FilterBar {...props({ onSearch })} />);
    const input = screen.getByLabelText("Search jobs");

    fireEvent.change(input, { target: { value: "welder" } });
    rerender(<FilterBar {...props({ onSearch, search: "joiner" })} />);
    expect(input).toHaveValue("joiner");
    act(() => vi.advanceTimersByTime(1000));
    expect(onSearch).not.toHaveBeenCalled();
  });

  it("an outside change back to a value this box sent earlier still shows that value", () => {
    vi.useFakeTimers();
    const onSearch = vi.fn();
    const { rerender } = render(<FilterBar {...props({ onSearch })} />);
    const input = screen.getByLabelText("Search jobs");

    fireEvent.change(input, { target: { value: "welder" } });
    act(() => vi.advanceTimersByTime(400));
    rerender(<FilterBar {...props({ onSearch, search: "welder" })} />);
    rerender(<FilterBar {...props({ onSearch, search: "joiner" })} />);
    rerender(<FilterBar {...props({ onSearch, search: "welder" })} />);
    expect(input).toHaveValue("welder");
  });
});

function Harness() {
  const list = useListParams();
  return (
    <FilterBar
      searchLabel="Search jobs"
      search={list.value("q")}
      onSearch={(q) => list.update({ q })}
      filters={[town]}
      values={{ town: list.value("town") }}
      onFilter={(name, value) => list.update({ [name]: value })}
      total={0}
      updating={false}
      onClear={() => list.clear()}
    />
  );
}

function Address() {
  return <output data-testid="address">{useLocation().search}</output>;
}

describe("FilterBar with the list address", () => {
  it("keeps a filter chosen while a search is pending, and the search fires later", () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter initialEntries={["/jobs"]}>
        <Harness />
        <Address />
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByLabelText("Search jobs"), { target: { value: "welder" } });
    fireEvent.change(screen.getByLabelText("Town"), { target: { value: "Timaru" } });
    act(() => vi.advanceTimersByTime(400));

    const address = new URLSearchParams(screen.getByTestId("address").textContent ?? "");
    expect(address.get("q")).toBe("welder");
    expect(address.get("town")).toBe("Timaru");
    vi.useRealTimers();
  });
});
