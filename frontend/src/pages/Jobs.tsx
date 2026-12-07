import { Link } from "react-router-dom";

import type { JobQuery, JobRow } from "../api/jobs";
import { PageHeader } from "../components/PageHeader";
import { ErrorNotice } from "../components/Notice";
import DataTable, { type Column } from "../components/list/DataTable";
import FilterBar, { type ExtraChip, type FilterDef } from "../components/list/FilterBar";
import Pager from "../components/list/Pager";
import ScoreRange, { scoreChipLabel } from "../components/list/ScoreRange";
import { useJobs, useShortlistAnyway } from "../hooks/useJobs";
import { pick, useListParams, type ListParams } from "../hooks/useListParams";

const nzDate = new Intl.DateTimeFormat("en-NZ", {
  day: "numeric",
  month: "numeric",
  timeZone: "Pacific/Auckland",
});
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A New Zealand day and month such as "2 Dec", with no leading zero on the day. */
function dayMonth(value: string): string {
  const parts = Object.fromEntries(nzDate.formatToParts(new Date(value)).map((p) => [p.type, p.value]));
  return `${Number(parts.day)} ${MONTHS[Number(parts.month) - 1]}`;
}

const STATUSES = ["in_play", "shortlisted", "turned_down", "skipped", "closed_after_applying"] as const;
const SORT_KEYS = ["newest", "score"] as const;
const DIRS = ["asc", "desc"] as const;
const FOUND = ["7", "30"] as const;
const GROUP_LABELS: Record<JobRow["group"], string> = {
  in_play: "In play",
  shortlisted: "Shortlisted",
  turned_down: "Turned down",
  skipped: "Skipped by you",
  closed_after_applying: "Closed after applying",
};
const SEARCH_MAX_LENGTH = 100;

// A score is kept only when it is a whole number from 0 to 100, so the API never gets a bad one.
function parseScore(value: string): number | undefined {
  if (value.trim() === "") return undefined;
  const score = Number(value);
  return Number.isInteger(score) && score >= 0 && score <= 100 ? score : undefined;
}

/** The sort the table shows and the API gets. Newest first unless the address says otherwise. */
function sortFrom(params: ListParams): { key: (typeof SORT_KEYS)[number]; dir: "asc" | "desc" } {
  return {
    key: pick(params.value("sort"), SORT_KEYS) ?? "newest",
    dir: pick(params.value("dir"), DIRS) ?? "desc",
  };
}

/** The jobs request for the address. Values the API does not know are left out. */
function jobsQuery(params: ListParams): JobQuery {
  const sort = sortFrom(params);
  // A hand-edited address can hold a longer search than the server accepts, so keep its start.
  const q = params.value("q").slice(0, SEARCH_MAX_LENGTH).trim();
  return {
    status: pick(params.value("status"), STATUSES),
    min_score: parseScore(params.value("min")),
    max_score: parseScore(params.value("max")),
    source: params.value("source") || undefined,
    town: params.value("town") || undefined,
    found_within_days: pick(params.value("found"), FOUND),
    q: q || undefined,
    sort: sort.key,
    dir: sort.dir,
    page: params.page > 1 ? params.page : undefined,
  };
}

function hasFilters(query: JobQuery): boolean {
  return Boolean(
    query.q ||
      query.status ||
      query.source ||
      query.town ||
      query.found_within_days ||
      query.min_score !== undefined ||
      query.max_score !== undefined,
  );
}

// Each row has its own mutation, so each row shows its own pending state and error.
function ShortlistCell({ job }: { job: JobRow }) {
  const shortlist = useShortlistAnyway();
  if (job.group === "shortlisted") return null;
  return (
    <div className="flex flex-col items-start gap-2">
      {shortlist.error && <ErrorNotice message={shortlist.error.message} />}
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
  );
}

const columns: Column<JobRow>[] = [
  {
    key: "score",
    header: "Score",
    sortKey: "score",
    defaultDir: "desc",
    cell: (job) => <span className="font-display text-lg font-extrabold text-brand-dark">{job.score ?? "—"}</span>,
  },
  {
    key: "job",
    header: "Job",
    cell: (job) => (
      <div className="flex min-w-0 flex-col gap-0.5">
        <Link className="font-bold" to={`/jobs/${job.id}`}>
          {job.title}
        </Link>
        <span className="text-muted">{job.company}</span>
      </div>
    ),
  },
  { key: "town", header: "Place", cell: (job) => job.town },
  {
    key: "source",
    header: "Source",
    cell: (job) => (
      <div className="flex flex-col gap-0.5">
        <span>{job.source_group}</span>
        {job.source_label !== job.source_group && (
          <span className="text-xs text-muted">{job.source_label}</span>
        )}
      </div>
    ),
  },
  {
    key: "found",
    header: "Found",
    sortKey: "newest",
    defaultDir: "desc",
    cell: (job) => dayMonth(job.found_at),
  },
  {
    key: "status",
    header: "Status",
    cell: (job) => (
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="font-semibold">{GROUP_LABELS[job.group]}</span>
        <span className="text-muted">{job.reason}</span>
      </div>
    ),
  },
  { key: "action", header: "", cell: (job) => <ShortlistCell job={job} /> },
];

export default function Jobs() {
  const params = useListParams();
  const query = jobsQuery(params);
  const { data, error, isPending, isPlaceholderData } = useJobs(query);
  const showNoJobs = data?.total === 0 && !hasFilters(query);

  const filterDefs: FilterDef[] = [
    { name: "status", label: "Status", options: data?.options.status ?? [] },
    { name: "source", label: "Source", options: data?.options.source ?? [] },
    { name: "town", label: "Place", options: data?.options.town ?? [] },
    { name: "found", label: "Found", options: data?.options.found ?? [] },
  ];
  const filterValues = {
    status: query.status ?? "",
    source: query.source ?? "",
    town: query.town ?? "",
    found: query.found_within_days ?? "",
  };
  const minText = query.min_score !== undefined ? String(query.min_score) : "";
  const maxText = query.max_score !== undefined ? String(query.max_score) : "";
  const scoreChip = scoreChipLabel(minText, maxText);
  const extraChips: ExtraChip[] = scoreChip
    ? [{ key: "score", label: scoreChip, onRemove: () => params.update({ min: "", max: "" }) }]
    : [];

  return (
    <>
      <PageHeader
        title="Jobs"
        description="Every job Job Finder found, including the ones it turned down."
      />

      {error && <ErrorNotice message={error.message} />}
      {isPending && <p className="text-muted">Loading…</p>}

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
            <FilterBar
              searchLabel="Search title or company"
              search={query.q ?? ""}
              onSearch={(q) => params.update({ q })}
              filters={filterDefs}
              values={filterValues}
              onFilter={(name, value) => params.update({ [name]: value })}
              extraChips={extraChips}
              total={data.total}
              updating={isPlaceholderData}
              onClear={() => params.clear()}
            >
              <ScoreRange
                min={minText}
                max={maxText}
                onApply={(min, max) => params.update({ min, max })}
              />
            </FilterBar>
            <DataTable<JobRow>
              label="Jobs"
              rows={data.items}
              rowKey={(job) => job.id}
              columns={columns}
              sort={sortFrom(params)}
              onSort={params.sortBy}
              updating={isPlaceholderData}
              empty={
                data.total === 0 ? (
                  <p className="card m-0 text-muted">No jobs match these filters</p>
                ) : null
              }
            />
            <Pager
              page={params.page}
              pageSize={data.page_size}
              total={data.total}
              shown={data.items.length}
              onPage={params.goToPage}
            />
          </>
        ))}
    </>
  );
}
