import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import {
  type AgentCard,
  type AgentRun,
  type AgentStep,
  type StepPlan,
  type Timetable,
} from "../api/agents";
import { type AutoModeView, getAutoMode } from "../api/settings";
import { PageHeader } from "../components/PageHeader";
import { ErrorNotice } from "../components/Notice";
import { type ChipTone, StatusChip } from "../components/StatusChip";
import { useAgents } from "../hooks/useAgents";

const dayAndTime = new Intl.DateTimeFormat("en-NZ", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Pacific/Auckland",
});

const RUN_CHIP: Record<AgentRun["status"], [string, ChipTone]> = {
  running: ["Running", "neutral"],
  ok: ["Finished", "ok"],
  error: ["Failed", "bad"],
};

const KIND_TAG: Record<StepPlan["kind"], string | null> = {
  step: null,
  ai: "AI decides",
  check: "Code check",
};

/** Clock text for the timetable, for example 7 → "7:00am", 13 → "1:00pm", 0 → "12:00am". */
function clock(hour: number): string {
  const suffix = hour < 12 ? "am" : "pm";
  return `${hour % 12 || 12}:00${suffix}`;
}

function took(run: AgentRun, finished: string): string {
  const seconds = Math.max(
    0,
    Math.round((Date.parse(finished) - Date.parse(run.started_at)) / 1000),
  );
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)} min ${seconds % 60}s`;
}

function runTiming(run: AgentRun): string {
  const started = dayAndTime.format(new Date(run.started_at));
  if (run.status === "running" || !run.finished_at) {
    return run.status === "running" ? `Started ${started}` : `Last run ${started}`;
  }
  return `Last run ${started} · took ${took(run, run.finished_at)}`;
}

function jobGate(mode: AutoModeView): string {
  return mode.enabled
    ? `Auto mode approves jobs scoring ${mode.min_score} or more, up to ${mode.daily_limit} a day.`
    : "You approve jobs on the Shortlist page.";
}

function cvGate(mode: AutoModeView): string {
  return mode.enabled
    ? "Auto mode approves the tailored CV."
    : "You check the CV on the Resume review page.";
}

function TimetableCard({ timetable }: { timetable: Timetable }) {
  const text = timetable.scheduler_on
    ? `Daily search at ${clock(timetable.search_hour)} · every 15 minutes: tailoring, the outbox and deep searches · your summary at 6:00pm`
    : "The timetable is switched off, so nothing runs on its own.";
  return (
    <section aria-label="Timetable" className="card px-4 py-3">
      <p className="m-0 text-sm">{text}</p>
    </section>
  );
}

function Handoff({ status }: { status: string }) {
  return (
    <div className="flex justify-center">
      <StatusChip tone="neutral">{`status: ${status}`}</StatusChip>
    </div>
  );
}

function Gate({
  title,
  text,
  error,
}: {
  title: string;
  text: string | undefined;
  error: Error | null;
}) {
  let body: ReactNode = null;
  if (error) body = <ErrorNotice message={error.message} />;
  else if (text) body = <p className="m-0 text-sm text-muted">{text}</p>;
  return (
    <section aria-label={title} className="card flex flex-col gap-1 px-4 py-3">
      <h3 className="m-0 font-display text-base font-bold">{title}</h3>
      {body}
    </section>
  );
}

function StepItem({
  plan,
  row,
  runStatus,
}: {
  plan: StepPlan;
  row: AgentStep | undefined;
  runStatus: AgentRun["status"] | undefined;
}) {
  const tag = KIND_TAG[plan.kind];
  const working = row?.status === "running" && runStatus === "running";
  let text: ReactNode = null;
  let textClass = "text-sm";
  if (row?.status === "done") {
    text = row.summary;
  } else if (row?.status === "running") {
    text = working ? <span>Working…</span> : "Stopped before it finished";
  } else if (row?.status === "error") {
    text = row.error;
    textClass = "text-sm text-bad";
  }
  return (
    <li
      aria-current={working ? "step" : undefined}
      className={`flex flex-col gap-0.5 rounded-lg px-3 py-2 ${working ? "bg-brand-soft" : ""} ${row ? "" : "text-muted"}`}
    >
      <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        {plan.label}
        {tag && (
          <span className="rounded-md bg-column px-2 py-0.5 text-xs font-medium text-slate">
            {tag}
          </span>
        )}
      </span>
      {text && <span className={textClass}>{text}</span>}
    </li>
  );
}

function StepList({ card, run }: { card: AgentCard; run: AgentRun | null }) {
  if (card.steps.length === 0) {
    return (
      <p className="m-0 text-sm text-muted">
        Its steps will show here once it is rebuilt as an agent.
      </p>
    );
  }
  // Steps are logged oldest first, so the last row for a node is the one that counts.
  const rows = new Map<string, AgentStep>();
  for (const row of run?.steps ?? []) rows.set(row.node, row);
  return (
    <>
      {run && run.status !== "running" && run.steps.length === 0 && (
        <p className="m-0 text-sm text-muted">No step log for this run.</p>
      )}
      <ol role="list" className="m-0 flex list-none flex-col gap-1 p-0">
        {card.steps.map((plan) => (
          <StepItem
            key={plan.node}
            plan={plan}
            row={rows.get(plan.node)}
            runStatus={run?.status}
          />
        ))}
      </ol>
    </>
  );
}

function RunChip({ run }: { run: AgentRun }) {
  const [label, tone] = RUN_CHIP[run.status];
  return <StatusChip tone={tone}>{label}</StatusChip>;
}

function RunDetails({ run }: { run: AgentRun }) {
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="m-0 text-muted">{runTiming(run)}</p>
      {run.resumed && (
        <p className="m-0 text-muted">
          Carried on from a failed run. Steps already done were not repeated.
        </p>
      )}
      {run.job && <p className="m-0 break-words font-semibold">{run.job}</p>}
      {run.summary && <p className="m-0 break-words">{run.summary}</p>}
      {run.status === "error" && run.error && (
        <p className="m-0 break-words text-bad">{run.error}</p>
      )}
    </div>
  );
}

function AgentCardView({ card }: { card: AgentCard }) {
  const run = card.latest_run;
  const headingId = `agent-${card.name}`;
  const [stepsOpen, setStepsOpen] = useState(false);
  // Running and failed agents show their steps. Any other agent folds them until asked.
  const folds = card.steps.length > 0 && run?.status !== "running" && run?.status !== "error";
  return (
    <section
      aria-labelledby={headingId}
      className={`card flex flex-col gap-3 ${run?.status === "running" ? "ring-2 ring-brand" : ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={headingId} className="m-0 font-display text-lg font-bold">
          {card.label}
        </h2>
        {run && <RunChip run={run} />}
      </div>
      {run ? <RunDetails run={run} /> : <p className="m-0 text-sm text-muted">No runs yet.</p>}
      {card.name === "prep" && (
        <p className="m-0 text-sm text-muted">Starts from approved jobs when Deep search is on.</p>
      )}
      {folds && (
        <button
          type="button"
          className="btn self-start"
          aria-expanded={stepsOpen}
          onClick={() => setStepsOpen(!stepsOpen)}
        >
          {stepsOpen
            ? "Hide steps"
            : `${card.steps.length} ${card.steps.length === 1 ? "step" : "steps"} · Show steps`}
        </button>
      )}
      {(!folds || stepsOpen) && <StepList card={card} run={run} />}
    </section>
  );
}

export default function Agents() {
  const agents = useAgents();
  const autoMode = useQuery({ queryKey: ["auto-mode"], queryFn: getAutoMode });
  const view = agents.data;
  const agent = (name: AgentCard["name"]) => {
    const card = view?.agents.find((item) => item.name === name);
    return card ? <AgentCardView card={card} /> : null;
  };

  return (
    <>
      <PageHeader
        title="Agents"
        description="What each agent did last, step by step. This page refreshes on its own."
      />

      {agents.error && <ErrorNotice message={agents.error.message} />}
      {agents.isPending && !agents.error && <p className="text-muted">Loading agents…</p>}

      {view && (
        <div className="flex flex-col gap-3">
          <TimetableCard timetable={view.timetable} />
          {agent("lead")}
          <Handoff status="shortlisted" />
          <Gate
            title="Approve the job"
            text={autoMode.data && jobGate(autoMode.data)}
            error={autoMode.error}
          />
          <Handoff status="tailoring" />
          {agent("resume")}
          <Handoff status="ready" />
          <Gate
            title="Approve the CV"
            text={autoMode.data && cvGate(autoMode.data)}
            error={autoMode.error}
          />
          <Handoff status="approved" />
          {agent("outreach")}
          <Handoff status="sent" />
          {agent("follow_up")}
          {agent("prep")}
        </div>
      )}
    </>
  );
}
