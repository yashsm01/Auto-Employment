import { type ReactNode, useState } from "react";
import { Link } from "react-router-dom";

import {
  type ActivityItem,
  type ActivityKind,
  type ActivityRange,
  type ActivitySummary,
  type ActivityView,
} from "../api/activity";
import { type Channel, ChannelIcon } from "../components/ChannelIcon";
import { ErrorNotice } from "../components/Notice";
import { type ChipTone, StatusChip } from "../components/StatusChip";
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

const RANGES: [ActivityRange, string][] = [
  ["today", "Today"],
  ["week", "Last 7 days"],
  ["all", "All"],
];
const FILTERS: [ActivityKind, string][] = [
  ["all", "All"],
  ["emails", "Emails"],
  ["whatsapp", "WhatsApp"],
  ["follow_ups", "Follow-ups"],
  ["replies", "Replies"],
  ["searches", "Searches"],
];
const RANGE_NAMES: Record<ActivityRange, string> = {
  today: "Today",
  week: "Last 7 days",
  all: "All time",
};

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

function ActivityCard({ item, range }: { item: ActivityItem; range: ActivityRange }) {
  const when =
    range === "today" ? timeOnly.format(new Date(item.at)) : dayAndTime.format(new Date(item.at));
  const isEmail = item.kind === "email" || item.kind === "follow_up";
  const isEmployerWhatsApp = item.kind === "whatsapp_employer";

  return (
    <li className="card flex flex-col gap-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ChannelIcon channel={channelFor(item)} />
          <StatusChip tone={statusTone(item)}>{statusLabel(item)}</StatusChip>
          <time className="text-sm text-muted" dateTime={item.at}>
            {when}
          </time>
        </div>
        <SpeculativeTag kind={item.application_kind} />
      </div>
      <JobLink id={item.application_id} title={item.job_title} company={item.company} />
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
    </li>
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

export default function Activity() {
  const [range, setRange] = useState<ActivityRange>("today");
  const [kind, setKind] = useState<ActivityKind>("all");
  const { data, error, isPending } = useActivity(range, kind);

  return (
    <>
      <header className="flex flex-col items-start gap-1.5">
        <h1 className="m-0 font-display text-[28px] font-extrabold tracking-tight">Activity</h1>
        <p className="m-0 text-muted">Everything the app did for you, newest first.</p>
      </header>

      <div className="flex flex-wrap gap-2">
        {RANGES.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={range === value}
            className={range === value ? "btn btn-primary" : "btn"}
            onClick={() => setRange(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            className={kind === value ? "btn btn-primary" : "btn"}
            onClick={() => setKind(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <ErrorNotice message={error.message} />}
      {isPending && !error && <p className="text-muted">Loading activity…</p>}

      {data && (
        <>
          <p className="m-0 text-sm font-semibold text-slate">{RANGE_NAMES[range]}</p>
          <SummaryTiles summary={data.summary} />
          <ComingUp view={data} />
          {data.items.length === 0 ? (
            <p className="m-0 text-muted">Nothing has happened in this period yet.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {data.items.map((item, index) => (
                <ActivityCard key={`${item.kind}-${item.at}-${index}`} item={item} range={range} />
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
