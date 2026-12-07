import { Fragment, useState, type JSX, type ReactNode } from "react";

import type { SortState } from "../../hooks/useListParams";

export type Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  sortKey?: string;
  defaultDir?: "asc" | "desc";
  className?: string;
};

type Props<T> = {
  label: string;
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  sort?: SortState | null;
  onSort?: (key: string, dir: "asc" | "desc") => void;
  detail?: (row: T) => ReactNode;
  rowName?: (row: T) => string;
  updating?: boolean;
  empty: ReactNode;
};

function sortMarker(active: boolean, dir: "asc" | "desc" | undefined): string {
  if (!active) return "↕";
  return dir === "asc" ? "↑" : "↓";
}

export default function DataTable<T>({
  label,
  columns,
  rows,
  rowKey,
  sort = null,
  onSort,
  detail,
  rowName,
  updating = false,
  empty,
}: Props<T>): JSX.Element {
  const [open, setOpen] = useState<Set<string>>(() => new Set());

  if (rows.length === 0) return <>{empty}</>;

  const toggle = (key: string) =>
    setOpen((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  // Clicking the current sort column flips it; clicking another column uses that column's default.
  const clickSort = (column: Column<T>) => {
    if (!onSort || !column.sortKey) return;
    if (sort?.key === column.sortKey) {
      onSort(column.sortKey, sort.dir === "asc" ? "desc" : "asc");
    } else {
      onSort(column.sortKey, column.defaultDir ?? "desc");
    }
  };

  const width = columns.length + (detail ? 1 : 0);

  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full min-w-full text-left text-sm">
        <thead className="border-b border-line text-[13px] text-muted">
          <tr>
            {detail && <th scope="col" className="w-10 px-2 py-2" />}
            {columns.map((column) => {
              const sortable = Boolean(onSort && column.sortKey);
              const active = sortable && sort?.key === column.sortKey;
              const ariaSort = !sortable
                ? undefined
                : active
                  ? sort?.dir === "asc"
                    ? "ascending"
                    : "descending"
                  : "none";
              return (
                <th
                  key={column.key}
                  scope="col"
                  aria-sort={ariaSort}
                  className={`px-2 py-2 font-semibold ${column.className ?? ""}`}
                >
                  {sortable ? (
                    <button
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-1 font-semibold text-muted hover:text-ink"
                      onClick={() => clickSort(column)}
                    >
                      {column.header}
                      <span aria-hidden="true">{sortMarker(active, sort?.dir)}</span>
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className={updating ? "opacity-60" : undefined}>
          {rows.map((row) => {
            const key = rowKey(row);
            const isOpen = open.has(key);
            const name = rowName ? rowName(row) : key;
            return (
              <Fragment key={key}>
                <tr className="border-b border-line">
                  {detail && (
                    <td className="px-2 py-2">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-label={`${isOpen ? "Hide" : "Show"} details for ${name}`}
                        className="min-h-9 min-w-9 cursor-pointer text-muted hover:text-ink"
                        onClick={() => toggle(key)}
                      >
                        {isOpen ? "▾" : "▸"}
                      </button>
                    </td>
                  )}
                  {columns.map((column) => (
                    <td key={column.key} className={`px-2 py-2 ${column.className ?? ""}`}>
                      {column.cell(row)}
                    </td>
                  ))}
                </tr>
                {detail && isOpen && (
                  <tr className="border-b border-line bg-column">
                    <td colSpan={width} className="px-4 py-3">
                      {detail(row)}
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
