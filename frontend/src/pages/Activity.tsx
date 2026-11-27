import { type ReactNode, useState } from "react";
import { Link } from "react-router-dom";

import {
  type ActivityItem,
  type ActivityKind,
  type ActivityRange,
  type ActivityView,
} from "../api/activity";
import { ErrorNotice } from "../components/Notice";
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

function summaryLine(range: ActivityRange, view: ActivityView): string {
  const s = view.summary;
  const parts = [
    plural(s.emails_sent, "email sent", "emails sent"),
    plural(s.follow_ups_sent, "follow-up", "follow-ups"),
    plural(s.replies, "reply", "replies"),
    plural(s.bounces, "bounce", "bounces"),
    `${s.whatsapp_sent} WhatsApp sent`,
    `${s.whatsapp_failed} WhatsApp failed`,
  ];
  return `${RANGE_NAMES[range]}: ${parts.join(" · ")}`;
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
    case "reply":
      return "Reply";
    case "step":
      return item.text ?? item.status;
    case "search":
      return item.status === "error" ? "Search failed" : "Search";
  }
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
  return <span className="text-[13px] text-muted">{children}</span>;
}

function SearchSources({ item }: { item: ActivityItem }) {
  return (
    <>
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
  const failed = item.status === "failed";

  return (
    <li className="card flex flex-col gap-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <time className="text-sm text-muted" dateTime={item.at}>
            {when}
          </time>
          <span className={`font-semibold ${failed ? "text-bad" : ""}`}>{statusLabel(item)}</span>
        </div>
        <SpeculativeTag kind={item.application_kind} />
      </div>
      <JobLink id={item.application_id} title={item.job_title} company={item.company} />
      {isEmail && item.to && <Detail>to {item.to}</Detail>}
      {isEmail && item.subject && <Detail>{item.subject}</Detail>}
      {isEmail && item.job_source && <Detail>job from: {item.job_source}</Detail>}
      {isEmail && item.address_source && <Detail>email found in: {item.address_source}</Detail>}
      {isEmail && item.approved_by === "auto" && <Detail>sent by Auto mode</Detail>}
      {isEmail && item.approved_by === "you" && <Detail>approved by you</Detail>}
      {item.kind === "whatsapp" && item.text && (
        <p className="m-0 whitespace-pre-line text-sm">{item.text}</p>
      )}
      {item.kind === "search" && <SearchSources item={item} />}
      {item.error && <span className="text-sm text-bad">{item.error}</span>}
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
          <p className="m-0 text-sm font-semibold">{summaryLine(range, data)}</p>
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
