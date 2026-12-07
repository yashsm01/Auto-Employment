import { type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";

import type { JobList, JobQuery, JobRow, JobStatus } from "../api/jobs";
import { ErrorNotice } from "../components/Notice";
import { useJobs, useShortlistAnyway } from "../hooks/useJobs";

const STATUS_TABS: [JobStatus, string][] = [
  ["all", "All"],
  ["in_play", "In play"],
  ["shortlisted", "Shortlisted"],
  ["turned_down", "Turned down"],
  ["skipped", "Skipped by you"],
  ["closed_after_applying", "Closed after applying"],
];
const STATUSES = STATUS_TABS.map(([status]) => status);
const GROUP_LABELS: Record<JobRow["group"], string> = {
  in_play: "In play",
  shortlisted: "Shortlisted",
  turned_down: "Turned down",
  skipped: "Skipped by you",
  closed_after_applying: "Closed after applying",
};
const SEARCH_MAX_LENGTH = 100;
const foundFormat = new Intl.DateTimeFormat("en-NZ", {
  dateStyle: "medium",
  timeZone: "Pacific/Auckland",
});

// The address is the only filter state. Anything invalid is dropped, so the API never gets a bad value.
function parseStatus(value: string | null): JobStatus {
  return STATUSES.find((status) => status === value) ?? "all";
}

function parseScore(value: string | null): number | undefined {
  if (value === null || value.trim() === "") return undefined;
  const score = Number(value);
  return Number.isFinite(score) && score >= 0 && score <= 100 ? score : undefined;
}

function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

function parseFound(value: string | null): "7" | "30" | undefined {
  return value === "7" || value === "30" ? value : undefined;
}

function jobQueryFrom(params: URLSearchParams): JobQuery {
  const page = parsePage(params.get("page"));
  const status = parseStatus(params.get("status"));
  return {
    status: status === "all" ? undefined : status,
    min_score: parseScore(params.get("min")),
    max_score: parseScore(params.get("max")),
    source: params.get("source") || undefined,
    town: params.get("town") || undefined,
    found_within_days: parseFound(params.get("found")),
    q: params.get("q")?.trim().slice(0, SEARCH_MAX_LENGTH) || undefined,
    sort: params.get("sort") === "score" ? "score" : undefined,
    page: page === 1 ? undefined : page,
  };
}

// The status tab is left out: tab counts already apply every other filter.
const FILTER_KEYS = ["min", "max", "source", "town", "found", "q"];

function hasFilters(params: URLSearchParams): boolean {
  return FILTER_KEYS.some((key) => params.has(key));
}

function SearchForm({
  q,
  min,
  max,
  onApply,
}: {
  q: string;
  min: string;
  max: string;
  onApply: (changes: Record<string, string>) => void;
}) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const score = (name: string) => {
      const value = parseScore(String(form.get(name) ?? ""));
      return value === undefined ? "" : String(value);
    };
    onApply({ q: String(form.get("q") ?? "").trim(), min: score("min"), max: score("max") });
  };

  return (
    <form aria-label="Search and score" className="flex flex-wrap items-end gap-3" onSubmit={submit}>
      <label className="flex flex-col gap-1 text-[13px] text-muted" htmlFor="jobs-q">
        Search title or company
        <input
          id="jobs-q"
          name="q"
          type="search"
          maxLength={SEARCH_MAX_LENGTH}
          defaultValue={q}
          className="input"
        />
      </label>
      <label className="flex flex-col gap-1 text-[13px] text-muted" htmlFor="jobs-min">
        Score from
        <input
          id="jobs-min"
          name="min"
          type="number"
          min={0}
          max={100}
          defaultValue={min}
          className="input max-w-28"
        />
      </label>
      <label className="flex flex-col gap-1 text-[13px] text-muted" htmlFor="jobs-max">
        to
        <input
          id="jobs-max"
          name="max"
          type="number"
          min={0}
          max={100}
          defaultValue={max}
          className="input max-w-28"
        />
      </label>
      <button type="submit" className="btn">
        Apply
      </button>
    </form>
  );
}

function JobItem({ job }: { job: JobRow }) {
  // One mutation per row, so each row shows its own pending state and error.
  const shortlist = useShortlistAnyway();
  return (
    <li className="card flex flex-wrap items-center gap-4">
      <div className="grid size-14 flex-none place-items-center rounded-[14px] bg-brand-soft font-display text-xl font-extrabold text-brand-dark">
        {job.score ?? "—"}
      </div>
      <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1.5">
        <h2 className="m-0 text-base font-bold">
          <Link to={`/jobs/${job.id}`}>{job.title}</Link>
        </h2>
        <span className="text-sm text-muted">{`${job.company} · ${job.town}`}</span>
        <span className="text-[13px] text-muted">
          {`${job.source_label} · Found ${foundFormat.format(new Date(job.found_at))}`}
        </span>
        <div className="flex flex-wrap gap-2 text-[13px]">
          <span className="font-semibold">{GROUP_LABELS[job.group]}</span>
          <span>{job.reason}</span>
        </div>
        {shortlist.error && <ErrorNotice message={shortlist.error.message} />}
      </div>
      <div className="flex flex-wrap gap-2">
        {shortlist.isSuccess ? (
          <span className="text-sm font-semibold text-ok">Shortlisted</span>
        ) : (
          job.can_shortlist && (
            <button
              type="button"
              className="btn"
              disabled={shortlist.isPending}
              onClick={() => shortlist.mutate(job.id)}
            >
              Shortlist anyway
            </button>
          )
        )}
      </div>
    </li>
  );
}

function JobsList({
  data,
  params,
  onFilter,
  onPage,
  onClear,
}: {
  data: JobList;
  params: URLSearchParams;
  onFilter: (changes: Record<string, string>) => void;
  onPage: (page: number) => void;
  onClear: () => void;
}) {
  const status = parseStatus(params.get("status"));
  const from = (data.page - 1) * data.page_size + 1;
  const to = from + data.items.length - 1;

  return (
    <>
      <div role="group" aria-label="Job status" className="flex flex-wrap items-center gap-2">
        {STATUS_TABS.map(([value, label]) => {
          const pressed = status === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={pressed}
              className={`chip ${pressed ? "chip-on" : ""}`}
              onClick={() => onFilter({ status: value === "all" ? "" : value })}
            >
              {`${label} (${data.counts[value]})`}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[13px] text-muted" htmlFor="jobs-source">
          Source
        </label>
        <select
          id="jobs-source"
          className="input"
          value={params.get("source") ?? ""}
          onChange={(event) => onFilter({ source: event.target.value })}
        >
          <option value="">Any source</option>
          {data.sources.map((source) => (
            <option key={source.value} value={source.value}>
              {source.label}
            </option>
          ))}
        </select>

        <label className="flex flex-col gap-1 text-[13px] text-muted" htmlFor="jobs-town">
          Town
        </label>
        <select
          id="jobs-town"
          className="input"
          value={params.get("town") ?? ""}
          onChange={(event) => onFilter({ town: event.target.value })}
        >
          <option value="">Any town</option>
          {data.towns.map((town) => (
            <option key={town} value={town}>
              {town}
            </option>
          ))}
        </select>

        <label className="flex flex-col gap-1 text-[13px] text-muted" htmlFor="jobs-found">
          Found
        </label>
        <select
          id="jobs-found"
          className="input"
          value={params.get("found") ?? ""}
          onChange={(event) => onFilter({ found: event.target.value })}
        >
          <option value="">Any time</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
        </select>

        <label className="flex flex-col gap-1 text-[13px] text-muted" htmlFor="jobs-sort">
          Sort
        </label>
        <select
          id="jobs-sort"
          className="input"
          value={params.get("sort") === "score" ? "score" : "newest"}
          onChange={(event) => onFilter({ sort: event.target.value === "newest" ? "" : event.target.value })}
        >
          <option value="newest">Newest first</option>
          <option value="score">Best score first</option>
        </select>
      </div>

      {data.items.length > 0 ? (
        <>
          <p className="m-0 text-[13px] text-muted">{`Showing ${from}–${to} of ${data.total}`}</p>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {data.items.map((job) => (
              <JobItem key={job.id} job={job} />
            ))}
          </ul>
        </>
      ) : data.total > 0 ? (
        <div className="card flex flex-wrap items-center gap-3">
          <p className="m-0 text-muted">This page is past the end of the list.</p>
          <button type="button" className="btn" onClick={() => onPage(1)}>
            Go to page 1
          </button>
        </div>
      ) : (
        <div className="card flex flex-wrap items-center gap-3">
          <p className="m-0 text-muted">No jobs match these filters</p>
          <button type="button" className="btn" onClick={onClear}>
            Clear filters
          </button>
        </div>
      )}

      {data.total > 0 && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="btn"
            disabled={data.page <= 1}
            onClick={() => onPage(data.page - 1)}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn"
            disabled={data.page * data.page_size >= data.total}
            onClick={() => onPage(data.page + 1)}
          >
            Next
          </button>
        </div>
      )}
    </>
  );
}

export default function Jobs() {
  const [params, setParams] = useSearchParams();
  const { data, error, isPending } = useJobs(jobQueryFrom(params));

  // Any filter change goes back to page 1. An empty value removes that param.
  const applyFilters = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete("page");
    setParams(next);
  };

  const goToPage = (page: number) => {
    const next = new URLSearchParams(params);
    if (page > 1) next.set("page", String(page));
    else next.delete("page");
    setParams(next);
  };

  const showNoJobs = data?.counts.all === 0 && !hasFilters(params);

  return (
    <>
      <header className="flex flex-col items-start gap-1.5">
        <h1 className="m-0 font-display text-[28px] font-extrabold tracking-tight">Jobs</h1>
        <p className="m-0 text-muted">
          Every job Job Finder found, including the ones it turned down.
        </p>
      </header>

      {error && <ErrorNotice message={error.message} />}
      {isPending && <p className="text-muted">Loading jobs…</p>}

      {data &&
        (showNoJobs ? (
          <div className="card flex flex-wrap items-center gap-3">
            <p className="m-0 text-muted">No jobs found yet</p>
            <Link className="btn" to="/">
              Run a search from the Pipeline
            </Link>
          </div>
        ) : (
          <>
            <SearchForm
              key={`${params.get("q") ?? ""}|${params.get("min") ?? ""}|${params.get("max") ?? ""}`}
              q={params.get("q") ?? ""}
              min={params.get("min") ?? ""}
              max={params.get("max") ?? ""}
              onApply={applyFilters}
            />
            <JobsList
              data={data}
              params={params}
              onFilter={applyFilters}
              onPage={goToPage}
              onClear={() => setParams(new URLSearchParams())}
            />
          </>
        ))}
    </>
  );
}
