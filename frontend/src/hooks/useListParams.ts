import { useSearchParams } from "react-router-dom";

export type SortState = { key: string; dir: "asc" | "desc" };
export type ListParams = {
  value: (name: string) => string; // the address value, or ""
  page: number; // 1 when missing or not a whole number ≥ 1
  sort: SortState | null; // from `sort` and `dir`
  update: (changes: Record<string, string>) => void; // "" removes a key; always removes `page`
  goToPage: (page: number) => void; // page 1 removes `page`
  sortBy: (key: string, dir: "asc" | "desc") => void; // sets `sort` and `dir`, removes `page`
  clear: (keep?: string[]) => void; // removes every key not in keep
};

const DIRS = ["asc", "desc"] as const;

export function pick<T extends string>(value: string, allowed: readonly T[]): T | undefined {
  return allowed.find((item) => item === value);
}

function parsePage(raw: string | null): number {
  const page = Number(raw);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

// The address is the only list state: every list page reads and writes its query through this hook.
export function useListParams(): ListParams {
  const [params, setParams] = useSearchParams();

  // react-router 7.18.6's setSearchParams(fn) builds from the address of the render that made it, so two
  // mutations in the same tick clobber each other. Pages must make one mutation per user action.
  const edit = (change: (next: URLSearchParams) => void) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      change(next);
      return next;
    });

  const sortKey = params.get("sort");
  const sortDir = pick(params.get("dir") ?? "", DIRS);

  return {
    value: (name) => params.get(name) ?? "",
    page: parsePage(params.get("page")),
    sort: sortKey && sortDir ? { key: sortKey, dir: sortDir } : null,
    update: (changes) =>
      edit((next) => {
        for (const [name, value] of Object.entries(changes)) {
          if (value === "") next.delete(name);
          else next.set(name, value);
        }
        next.delete("page");
      }),
    goToPage: (page) =>
      edit((next) => {
        if (page <= 1) next.delete("page");
        else next.set("page", String(page));
      }),
    sortBy: (key, dir) =>
      edit((next) => {
        next.set("sort", key);
        next.set("dir", dir);
        next.delete("page");
      }),
    clear: (keep = []) =>
      setParams((previous) => {
        const next = new URLSearchParams();
        for (const name of keep) {
          const value = previous.get(name);
          if (value !== null) next.set(name, value);
        }
        return next;
      }),
};
}
