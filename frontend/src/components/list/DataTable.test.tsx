import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { SortState } from "../../hooks/useListParams";
import DataTable, { type Column } from "./DataTable";

type Row = { id: string; name: string; score: number };

const rows: Row[] = [
  { id: "a", name: "Alpha Ltd", score: 70 },
  { id: "b", name: "Beta Ltd", score: 90 },
];

const columns: Column<Row>[] = [
  { key: "name", header: "Company", cell: (row) => row.name },
  { key: "score", header: "Score", sortKey: "score", cell: (row) => row.score },
];

function Sortable({ onSort }: { onSort: (key: string, dir: "asc" | "desc") => void }) {
  const [sort, setSort] = useState<SortState | null>(null);
  return (
    <DataTable
      label="Employers"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      sort={sort}
      onSort={(key, dir) => {
        setSort({ key, dir });
        onSort(key, dir);
      }}
      empty={<p>Nothing here</p>}
    />
  );
}

function table(rowList: Row[]) {
  return (
    <DataTable
      label="Employers"
      columns={columns}
      rows={rowList}
      rowKey={(row) => row.id}
      detail={(row) => <p>Detail for {row.name}</p>}
      rowName={(row) => row.name}
      empty={<p>Nothing here</p>}
    />
  );
}

describe("DataTable", () => {
  it("flips aria-sort on a second click and passes the new direction to onSort", async () => {
    const user = userEvent.setup();
    const onSort = vi.fn();
    render(<Sortable onSort={onSort} />);
    const header = screen.getByRole("columnheader", { name: /Score/ });
    expect(header).toHaveAttribute("aria-sort", "none");

    await user.click(within(header).getByRole("button"));
    expect(onSort).toHaveBeenLastCalledWith("score", "desc");
    expect(header).toHaveAttribute("aria-sort", "descending");

    await user.click(within(header).getByRole("button"));
    expect(onSort).toHaveBeenLastCalledWith("score", "asc");
    expect(header).toHaveAttribute("aria-sort", "ascending");
  });

  it("wraps the table in a horizontally scrolling box", () => {
    render(table(rows));
    expect(screen.getByRole("table", { name: "Employers" }).parentElement).toHaveClass(
      "overflow-x-auto",
    );
  });

  it("opens and closes a row with aria-expanded", async () => {
    const user = userEvent.setup();
    render(table(rows));
    const toggle = screen.getByRole("button", { name: "Show details for Alpha Ltd" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.click(toggle);
    expect(screen.getByRole("button", { name: "Hide details for Alpha Ltd" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("Detail for Alpha Ltd")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Hide details for Alpha Ltd" }));
    expect(screen.queryByText("Detail for Alpha Ltd")).not.toBeInTheDocument();
  });

  it("keeps an open row open when the same rows come back in a new order", async () => {
    const user = userEvent.setup();
    const { rerender } = render(table(rows));
    await user.click(screen.getByRole("button", { name: "Show details for Alpha Ltd" }));

    rerender(table([...rows].reverse()));
    expect(screen.getByRole("button", { name: "Hide details for Alpha Ltd" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getByText("Detail for Alpha Ltd")).toBeInTheDocument();
  });

  it("dims the body while updating", () => {
    const { rerender } = render(
      <DataTable
        label="Employers"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        updating
        empty={<p>Nothing here</p>}
      />,
    );
    expect(screen.getByRole("table").querySelector("tbody")).toHaveClass("opacity-60");
    rerender(
      <DataTable
        label="Employers"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        empty={<p>Nothing here</p>}
      />,
    );
    expect(screen.getByRole("table").querySelector("tbody")).not.toHaveClass("opacity-60");
  });

  it("shows the empty state instead of the table when there are no rows", () => {
    render(
      <DataTable
        label="Employers"
        columns={columns}
        rows={[]}
        rowKey={(row) => row.id}
        empty={<p>Nothing here</p>}
      />,
    );
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
