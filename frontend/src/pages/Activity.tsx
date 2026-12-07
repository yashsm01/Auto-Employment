import { type ReactNode, useId } from "react";
import { Link } from "react-router-dom";

import {
  type ActivityItem,
  type ActivityKind,
  type ActivityQuery,
  type ActivityRange,
  type ActivityStatus,
  type ActivitySummary,
  type ActivityView,
} from "../api/activity";
import { PageHeader } from "../components/PageHeader";
import { type Channel, ChannelIcon } from "../components/ChannelIcon";
import { ErrorNotice } from "../components/Notice";
import { type ChipTone, StatusChip } from "../components/StatusChip";
import DataTable, { type Column } from "../components/list/DataTable";
import FilterBar, { type FilterDef } from "../components/list/FilterBar";
import Pager from "../components/list/Pager";
import { pick, useListParams, type ListParams } from "../hooks/useListParams";
import { useActivity } from "../hooks/useActivity";

const timeOnly = new Intl.DateTimeFormat("en-NZ", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Pacific/Auckland",
});
const dayAndTime = new Intl.DateTimeFormat("en-NZ", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Pacific/Auckland",
});
// Due dates arrive as plain days, so they are shown without a time zone shift.
const dayOnly = new Intl.DateTimeFormat("en-NZ", { day: "numeric", month: "short", timeZone: "UTC" });

const PERIODS: [ActivityRange, string][] = [
  ["today", "Today"],
  ["week", "Last 7 days"],
  ["all", "All"],
];
const PERIOD_VALUES: readonly ActivityRange[] = ["today", "week", "all"];
const RANGE_NAMES: Record<ActivityRange, string> = {
  today: "Today",
  week: "Last 7 days",
  all: "All time",
};
const KIND_VALUES: readonly ActivityKind[] = [
  "emails",
  "follow_ups",
  "whatsapp",
  "replies",
  "searches",
];
const STATUS_LABELS: Record<ActivityStatus, string> = {
  sent: "Sent",
  delivered: "Delivered",
  queued: "Waiting",
  draft: "Draft",
  failed: "Failed",
  bounced: "Bounced",
  cancelled: "Cancelled",
  replied: "Replied",
  approved: "Approved",
  skipped: "Skipped",
  note: "Note",
  ok: "Done",
  error: "Search failed",
};
// A status the table does not name is still a filter (the search runs have `running`), so the
// address keeps any status shaped like the API's.
const STATUS_PATTERN = /^[a-z_]{1,30}$/;
const DIRS = ["asc", "desc"] as const;
const SEARCH_MAX_LENGTH = 100;
const DEFAULT_PERIOD: ActivityRange = "week";

/** The Status column's text. Statuses the table does not name are shown as written. */
function statusText(status: string): string {
  if (Object.hasOwn(STATUS_LABELS, status)) return STATUS_LABELS[status as ActivityStatus];
  const text = status.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

// The drop counts in the order the search reports them.
const DROP_PHRASES: [string, (count: number) => string][] = [
  ["already_seen", (n) => `${n} already seen`],
  ["repeat", (n) => (n === 1 ? "1 repeat" : `${n} repeats`)],
  ["closed", (n) => `${n} past their closing date`],
  ["avoided_title", (n) => `${n} with a title you avoid`],
  ["low_pay", (n) => `${n} paying too little`],
  ["outside_nz", (n) => `${n} outside New Zealand`],
  ["wrong_region", (n) => `${n} outside your places`],
];

export function searchReadLine(item: ActivityItem): string | null {
  if (item.fetched == null) return null;
  const read = `Read ${plural(item.fetched, "job", "jobs")}`;
  const parts = DROP_PHRASES.flatMap(([key, phrase]) => {
    const count = item.dropped?.[key] ?? 0;
    return count > 0 ? [phrase(count)] : [];
  });
  return parts.length > 0 ? `${read}: ${parts.join(", ")}.` : `${read}.`;
}

function statusLabel(item: ActivityItem): string {
  switch (item.kind) {
    case "email":
    case "follow_up": {
      const noun =
        item.kind === "follow_up"
          ? item.follow_up_number
            ? `Follow-up ${item.follow_up_number}`
            : "Follow-up"
          : "Email";
      switch (item.status) {
        case "sent":
          return `${noun} sent`;
        case "queued":
          return `${noun} queued`;
        case "draft":
          return "Draft waiting for you";
        case "failed":
          return `${noun} failed`;
        case "bounced":
          return "Bounced";
        case "cancelled":
          return "Cancelled";
        default:
          return item.status;
      }
    }
    case "whatsapp":
      if (item.status === "sent") return "WhatsApp sent";
      if (item.status === "queued") return "WhatsApp waiting";
      if (item.status === "failed") return "WhatsApp failed";
      return item.status;
    case "whatsapp_employer":
      if (item.status === "sent") return "WhatsApp sent to employer";
      if (item.status === "queued") return "WhatsApp to employer waiting";
      if (item.status === "failed") return "WhatsApp to employer failed";
      if (item.status === "cancelled") return "WhatsApp to employer cancelled";
      return item.status;
    case "reply":
      return "Reply";
    case "step":
      return item.text ?? item.status;
    case "search":
      return item.status === "error" ? "Search failed" : "Search";
  }
}

function statusTone(item: ActivityItem): ChipTone {
  switch (item.status) {
    case "sent":
    case "delivered":
      return "ok";
    case "queued":
    case "waiting":
    case "draft":
      return "warn";
    case "failed":
    case "bounced":
    case "error":
      return "bad";
    default:
      return "neutral";
  }
}

function channelFor(item: ActivityItem): Channel {
  switch (item.kind) {
    case "email":
    case "follow_up":
    case "reply":
      return "envelope";
    case "whatsapp":
    case "whatsapp_employer":
      return "chat";
    case "search":
      return "search";
    case "step":
      return "check";
  }
}

const TILES: [string, (summary: ActivitySummary) => number][] = [
  ["Emails sent", (s) => s.emails_sent],
  ["Follow-ups", (s) => s.follow_ups_sent],
  ["Replies", (s) => s.replies],
  ["Bounces", (s) => s.bounces],
  ["WhatsApp to you", (s) => s.whatsapp_sent],
  ["WhatsApp to employers", (s) => s.whatsapp_to_employers],
  ["Failed", (s) => s.whatsapp_failed],
];

function SummaryTiles({ summary }: { summary: ActivitySummary }) {
  return (
    <section aria-label="Summary">
      <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2.5">
        {TILES.map(([label, figure]) => (
          <div key={label} className="card flex flex-col gap-0.5 px-4 py-3">
            <dt className="text-[13px] text-muted">{label}</dt>
            <dd className="m-0 font-display text-[26px] font-extrabold tabular-nums">{figure(summary)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function SpeculativeTag({ kind }: { kind: "advert" | "speculative" | null | undefined }) {
  if (kind !== "speculative") return null;
  return (
    <span className="rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-semibold text-warn">
      Speculative
    </span>
  );
}

function JobLink({
  id,
  title,
  company,
}: {
  id: string | null | undefined;
  title: string | null | undefined;
  company: string | null | undefined;
}) {
  if (!title && !company) return null;
  const heading = title ?? "Job";
  return (
    <div className="flex min-w-0 flex-col">
      {id ? (
        <Link to={`/jobs/${id}`} className="font-bold text-ink no-underline hover:underline">
          {heading}
        </Link>
      ) : (
        <span className="font-bold text-ink">{heading}</span>
      )}
      {company && <span className="text-sm text-muted">{company}</span>}
    </div>
  );
}

function Detail({ children }: { children: ReactNode }) {
  return <span className="break-words text-[13px] text-muted">{children}</span>;
}

function SearchSources({ item }: { item: ActivityItem }) {
  const readLine = searchReadLine(item);
  return (
    <>
      {readLine && <span className="text-sm">{readLine}</span>}
      {(item.sources ?? []).length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {(item.sources ?? []).map((source) => (
            <li key={source.source}>
              {source.source}: {plural(source.jobs, "job", "jobs")}, {source.status}
              {source.detail ? ` · ${source.detail}` : ""}
            </li>
          ))}
        </ul>
      )}
      {item.shortlisted != null && (
        <span className="text-sm text-muted">{item.shortlisted} shortlisted</span>
      )}
    </>
  );
}

/** The opened row: the message, the search read and its sources, the error and the details. */
function ActivityDetail({ item }: { item: ActivityItem }) {
  const isEmail = item.kind === "email" || item.kind === "follow_up";
  const isEmployerWhatsApp = item.kind === "whatsapp_employer";

  return (
    <div className="flex flex-col gap-2">
      <SpeculativeTag kind={item.application_kind} />
      {(isEmail || isEmployerWhatsApp) && item.to && <Detail>to {item.to}</Detail>}
      {isEmployerWhatsApp && item.invited_in && <Detail>invited in: {item.invited_in}</Detail>}
      {isEmail && item.subject && <Detail>{item.subject}</Detail>}
      {isEmail && item.job_source && <Detail>job from: {item.job_source}</Detail>}
      {isEmail && item.address_source && <Detail>email found in: {item.address_source}</Detail>}
      {isEmail && item.approved_by === "auto" && <Detail>sent by Auto mode</Detail>}
      {isEmail && item.approved_by === "you" && <Detail>approved by you</Detail>}
      {item.kind === "whatsapp" && item.text && (
        <p className="m-0 whitespace-pre-line break-words text-sm">{item.text}</p>
      )}
      {item.kind === "search" && <SearchSources item={item} />}
      {item.error && <span className="break-words text-sm text-bad">{item.error}</span>}
    </div>
  );
}

function ComingUp({ view }: { view: ActivityView }) {
  const { queued, follow_ups_due, waiting_for_email } = view.coming_up;
  const empty = queued.length + follow_ups_due.length + waiting_for_email.length === 0;
  return (
    <section aria-label="Coming up" className="card flex flex-col gap-3">
      <h2 className="m-0 font-display text-lg font-bold">Coming up</h2>
      {empty && <p className="m-0 text-sm text-muted">Nothing is queued or due.</p>}
      {queued.map((item) => (
        <div key={`queued-${item.application_id}-${item.scheduled_at}`} className="flex flex-col gap-0.5">
          <JobLink id={item.application_id} title={item.job_title} company={item.company} />
          <Detail>
            {item.kind === "follow_up" ? "Follow-up" : "Email"} to {item.to} ·{" "}
            {dayAndTime.format(new Date(item.scheduled_at))}
          </Detail>
        </div>
      ))}
      {follow_ups_due.map((item) => (
        <div key={`due-${item.application_id}`} className="flex flex-col gap-0.5">
          <JobLink id={item.application_id} title={item.job_title} company={item.company} />
          <Detail>Follow-up due {dayOnly.format(new Date(`${item.due}T00:00:00Z`))}</Detail>
        </div>
      ))}
      {waiting_for_email.map((item) => (
        <div key={`waiting-${item.application_id}`} className="flex flex-col gap-0.5">
          <JobLink id={item.application_id} title={item.job_title} company={item.company} />
          <Detail>Approved, not emailed yet</Detail>
        </div>
      ))}
    </section>
  );
}

// Two rows of the same kind, job and time are one row, so the key is built from all of them.
const rowKey = (item: ActivityItem) =>
  `${item.kind}|${item.at}|${item.application_id ?? ""}|${item.subject ?? item.text ?? ""}`;

function periodFrom(params: ListParams): ActivityRange {
  return pick(params.value("period"), PERIOD_VALUES) ?? DEFAULT_PERIOD;
}

/** The activity request for the address. Values the API does not know are left out. */
function activityQuery(params: ListParams): ActivityQuery {
  // A hand-edited address can hold a longer search than the server accepts, so keep its start.
  const q = params.value("q").slice(0, SEARCH_MAX_LENGTH).trim();
  return {
    range: periodFrom(params),
    kind: pick(params.value("kind"), KIND_VALUES),
    q: q || undefined,
    status: STATUS_PATTERN.test(params.value("status")) ? params.value("status") : undefined,
    dir: pick(params.value("dir"), DIRS) ?? "desc",
    page: params.page > 1 ? params.page : undefined,
  };
}

export default function Activity() {
  const params = useListParams();
  const period = periodFrom(params);
  const query = activityQuery(params);
  const { data, error, isPending, isPlaceholderData } = useActivity(query);
  const periodId = useId();
  const filtered = Boolean(query.q || query.kind || query.status);

  const columns: Column<ActivityItem>[] = [
    {
      key: "when",
      header: "When",
      sortKey: "at",
      defaultDir: "desc",
      className: "whitespace-nowrap",
      cell: (item) => (
        <time className="text-sm text-muted" dateTime={item.at}>
          {period === "today"
            ? timeOnly.format(new Date(item.at))
            : dayAndTime.format(new Date(item.at))}
        </time>
      ),
    },
    {
      key: "what",
      header: "What",
      cell: (item) => (
        <span className="flex items-center gap-2">
          <ChannelIcon channel={channelFor(item)} />
          {statusLabel(item)}
        </span>
      ),
    },
    {
      key: "job",
      header: "Job or employer",
      cell: (item) => (
        <JobLink id={item.application_id} title={item.job_title} company={item.company} />
      ),
    },
    {
      key: "status",
      header: "Status",
      cell: (item) => (
        <StatusChip tone={statusTone(item)}>{statusText(item.status)}</StatusChip>
      ),
    },
  ];

  const filterDefs: FilterDef[] = [
    { name: "kind", label: "Type", options: data?.options.kind ?? [] },
    { name: "status", label: "Status", options: data?.options.status ?? [] },
  ];

  return (
    <>
      <PageHeader title="Activity" description="Everything the app did for you, newest first." />

      {error && <ErrorNotice message={error.message} />}
      {isPending && !error && <p className="text-muted">Loading…</p>}

      {data && (
        <>
          <FilterBar
            searchLabel="Search job or employer"
            search={query.q ?? ""}
            onSearch={(q) => params.update({ q })}
            filters={filterDefs}
            values={{ kind: query.kind ?? "", status: query.status ?? "" }}
            onFilter={(name, value) => params.update({ [name]: value })}
            total={data.total}
            updating={isPlaceholderData}
            onClear={() => params.clear(["period"])}
          >
            <div className="flex flex-col gap-1">
              <label className="label" htmlFor={periodId}>
                Period
              </label>
              <select
                id={periodId}
                value={period}
                onChange={(event) => params.update({ period: event.target.value })}
                className="input"
              >
                {PERIODS.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </FilterBar>

          <p className="m-0 text-sm font-semibold text-slate">{RANGE_NAMES[period]}</p>
          <SummaryTiles summary={data.summary} />
          <ComingUp view={data} />
          <DataTable<ActivityItem>
            label="Activity"
            rows={data.items}
            rowKey={rowKey}
            rowName={(item) => item.job_title ?? item.company ?? statusLabel(item)}
            columns={columns}
            sort={{ key: "at", dir: query.dir ?? "desc" }}
            onSort={(_key, dir) => params.update({ dir })}
            detail={(item) => <ActivityDetail item={item} />}
            updating={isPlaceholderData}
            empty={
              data.total === 0 ? (
                <p className="m-0 text-muted">
                  {filtered
                    ? "No activity matches these filters"
                    : "Nothing has happened in this period yet."}
                </p>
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
      )}
    </>
  );
}
