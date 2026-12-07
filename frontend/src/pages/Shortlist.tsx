import { useState } from "react";
import { Link } from "react-router-dom";

import type { DecisionAction } from "../api/applications";
import type { ShortlistItem, ShortlistQuery } from "../api/pipeline";
import { PageHeader } from "../components/PageHeader";
import { ErrorNotice, ExampleTag, SuccessNotice } from "../components/Notice";
import DataTable, { type Column } from "../components/list/DataTable";
import FilterBar, { type ExtraChip, type FilterDef } from "../components/list/FilterBar";
import Pager from "../components/list/Pager";
import ScoreRange, { scoreChipLabel } from "../components/list/ScoreRange";
import { pick, useListParams, type ListParams } from "../hooks/useListParams";
import { useDecision, useShortlist } from "../hooks/useShortlist";

const SORT_KEYS = ["score", "found"] as const;
const DIRS = ["asc", "desc"] as const;
const SEARCH_MAX_LENGTH = 100;

// A score is kept only when it is a whole number from 0 to 100, so the API never gets a bad one.
function parseScore(value: string): number | undefined {
  if (value.trim() === "") return undefined;
  const score = Number(value);
  return Number.isInteger(score) && score >= 0 && score <= 100 ? score : undefined;
}

/** The sort the table shows and the API gets. Highest score first unless the address says otherwise. */
function sortFrom(params: ListParams): { key: (typeof SORT_KEYS)[number]; dir: "asc" | "desc" } {
  return {
    key: pick(params.value("sort"), SORT_KEYS) ?? "score",
    dir: pick(params.value("dir"), DIRS) ?? "desc",
  };
}

/** The shortlist request for the address. Values the API does not know are left out. */
function shortlistQuery(params: ListParams): ShortlistQuery {
  const sort = sortFrom(params);
  // A hand-edited address can hold a longer search than the server accepts, so keep its start.
  const q = params.value("q").slice(0, SEARCH_MAX_LENGTH).trim();
  return {
    q: q || undefined,
    place: params.value("place") || undefined,
    source: params.value("source") || undefined,
    min_score: parseScore(params.value("min")),
    max_score: parseScore(params.value("max")),
    sort: sort.key,
    dir: sort.dir,
    page: params.page > 1 ? params.page : undefined,
  };
}

function hasFilters(query: ShortlistQuery): boolean {
  return Boolean(
    query.q ||
      query.place ||
      query.source ||
      query.min_score !== undefined ||
      query.max_score !== undefined,
  );
}

function skillsText(item: ShortlistItem): string {
  if (item.required_total === 0) return "";
  const basis = item.requirements_split ? "required" : "in the ad";
  return `${item.required_covered} of ${item.required_total} ${basis}`;
}

export default function Shortlist() {
  const params = useListParams();
  const query = shortlistQuery(params);
  const { data, error, isPending, isPlaceholderData } = useShortlist(query);
  const decision = useDecision();
  const [message, setMessage] = useState<string | null>(null);
  const showNoJobs = data?.total === 0 && !hasFilters(query);

  const handleDecision = (item: ShortlistItem, action: DecisionAction) => {
    setMessage(null);
    // Deciding the only row on a later page would leave that page empty, so step back a page.
    const stepBack = data?.items.length === 1 && params.page > 1;
    decision.mutate(
      { item, action },
      {
        onSuccess: () => {
          setMessage(
            action === "approve"
              ? `Approved ${item.title}. It is waiting for resume tailoring.`
              : `Skipped ${item.title}.`,
          );
          if (stepBack) params.goToPage(params.page - 1);
        },
      },
    );
  };

  const columns: Column<ShortlistItem>[] = [
    {
      key: "score",
      header: "Score",
      sortKey: "score",
      defaultDir: "desc",
      cell: (item) => (
        <span className="font-display text-lg font-extrabold text-brand-dark">{item.score}</span>
      ),
    },
    {
      key: "job",
      header: "Job",
      cell: (item) => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-bold">{item.title}</span>
          <span className="text-muted">{item.company}</span>
        </div>
      ),
    },
    { key: "place", header: "Place", cell: (item) => item.city },
    { key: "salary", header: "Salary", cell: (item) => item.salary },
    { key: "skills", header: "Skills", cell: (item) => skillsText(item) },
    {
      key: "source",
      header: "Source",
      cell: (item) => (
        <div className="flex flex-col gap-0.5">
          <span>{item.source_group}</span>
          {item.source !== item.source_group && (
            <span className="text-xs text-muted">{item.source}</span>
          )}
        </div>
      ),
    },
    {
      key: "actions",
      header: "",
      cell: (item) => {
        const busy = decision.isPending && decision.variables?.item.id === item.id;
        return (
          <div className="flex flex-wrap gap-2">
            <Link className="btn" to={`/jobs/${item.id}`} aria-label={`Open ${item.title}`}>
              Open
            </Link>
            <button
              type="button"
              className="btn"
              disabled={busy}
              aria-label={`Skip ${item.title}`}
              onClick={() => handleDecision(item, "skip")}
            >
              Skip
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              aria-label={`Approve ${item.title}`}
              onClick={() => handleDecision(item, "approve")}
            >
              Approve
            </button>
          </div>
        );
      },
    },
  ];

  const details = (item: ShortlistItem) => (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap gap-1.5">
        {item.matched_skills.map((skill) => (
          <span key={skill} className="rounded-md bg-ok-soft px-2 py-0.5 text-xs text-ok">
            {skill}
          </span>
        ))}
        {item.missing_skills.map((skill) => (
          <span key={skill} className="rounded-md bg-bad-soft px-2 py-0.5 text-xs text-bad">
            Missing: {skill}
          </span>
        ))}
      </div>
      <span className="text-muted">{item.reason}</span>
      {item.url && (
        <a
          className="font-semibold text-brand-dark"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          View post
        </a>
      )}
    </div>
  );

  const filterDefs: FilterDef[] = [
    { name: "place", label: "Place", options: data?.options.place ?? [] },
    { name: "source", label: "Source", options: data?.options.source ?? [] },
  ];
  const filterValues = {
    place: query.place ?? "",
    source: query.source ?? "",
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
        title="Shortlist"
        description="Jobs that scored well against your resume. Approve to tailor a resume, or skip to pass."
        tag={data?.items.some((item) => item.is_example) ? <ExampleTag /> : null}
      />

      {message && <SuccessNotice message={message} />}
      {decision.error && <ErrorNotice message={decision.error.message} />}
      {error && <ErrorNotice message={error.message} />}
      {isPending && <p className="text-muted">Loading…</p>}

      {data &&
        (showNoJobs ? (
          <p className="card m-0 text-muted">
            No jobs on your shortlist right now. Run a search from the Pipeline page.
          </p>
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
            <DataTable<ShortlistItem>
              label="Shortlist"
              rows={data.items}
              rowKey={(item) => item.id}
              rowName={(item) => item.title}
              columns={columns}
              sort={sortFrom(params)}
              onSort={params.sortBy}
              detail={details}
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
