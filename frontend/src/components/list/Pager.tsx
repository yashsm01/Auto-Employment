import type { JSX } from "react";

type Props = {
  page: number;
  pageSize: number;
  total: number;
  shown: number;
  onPage: (page: number) => void;
};

// First, last and the pages around the current one, with "…" where pages are skipped.
function pageNumbers(page: number, pages: number): (number | "…")[] {
  const wanted = [...new Set([1, pages, page - 1, page, page + 1])]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  wanted.forEach((n, i) => {
    if (i > 0 && n - wanted[i - 1] > 1) out.push("…");
    out.push(n);
  });
  return out;
}

const buttonClass = "btn min-h-9 min-w-9 px-3";

export default function Pager({ page, pageSize, total, shown, onPage }: Props): JSX.Element | null {
  if (total === 0) return null;

  if (shown === 0) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted">
        <p>This page is past the end of the list.</p>
        <button type="button" className={buttonClass} onClick={() => onPage(1)}>
          Go to page 1
        </button>
      </div>
    );
  }

  const pages = Math.ceil(total / pageSize);
  const from = (page - 1) * pageSize + 1;
  const to = from + shown - 1;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted">
      <p>
        Showing {from}–{to} of {total}
      </p>
      <nav className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={buttonClass}
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
        >
          Previous
        </button>
        {pageNumbers(page, pages).map((item, i) =>
          item === "…" ? (
            <span key={`gap-${i}`} className="px-1">
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              aria-label={`Page ${item}`}
              aria-current={item === page ? "page" : undefined}
              className={buttonClass}
              onClick={() => onPage(item)}
            >
              {item}
            </button>
          ),
        )}
        <button
          type="button"
          className={buttonClass}
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </nav>
    </div>
  );
}
