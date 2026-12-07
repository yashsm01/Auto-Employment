import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { type FollowUpMode, getFollowUps, saveFollowUps } from "../api/outbox";
import {
  type AutoModeView,
  type CallItem,
  getAutoMode,
  getPhase4,
  getWhatsAppLink,
  saveAutoMode,
  testCall,
  testWhatsApp,
  unlinkWhatsApp,
} from "../api/settings";
import { PageHeader } from "../components/PageHeader";
import ChipEditor from "../components/ChipEditor";
import { ErrorNotice, InfoNotice, SuccessNotice } from "../components/Notice";

const timeFormat = new Intl.DateTimeFormat("en-NZ", {
  dateStyle: "medium",
  timeStyle: "short",
});

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="card flex flex-col gap-3">
      <h2 className="m-0 font-display text-[17px] font-bold">{title}</h2>
      {children}
    </section>
  );
}

function duration(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined) return "";
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function CallRow({ call }: { call: CallItem }) {
  const who =
    call.purpose === "test"
      ? "Test call to your phone"
      : `${call.company} · ${call.title}`;
  return (
    <li className="flex flex-col gap-1 border-t border-line pt-2 text-sm">
      <span>
        <b>{who}</b> · {timeFormat.format(new Date(call.created_at))} ·{" "}
        {call.status}
        {call.duration_sec ? ` · ${duration(call.duration_sec)}` : ""}
      </span>
      {call.captured_email && <span>Email given: {call.captured_email}</span>}
      {call.error && <span className="text-bad">{call.error}</span>}
      {call.transcript && (
        <details>
          <summary className="cursor-pointer text-muted">Transcript</summary>
          <p className="m-0 mt-1 whitespace-pre-line">{call.transcript}</p>
        </details>
      )}
    </li>
  );
}

const MAX_BUSINESS_TYPES = 20;
const MAX_BUSINESS_TYPE_LENGTH = 60;

function AutoModeForm({ value }: { value: AutoModeView }) {
  const client = useQueryClient();
  const [enabled, setEnabled] = useState(value.enabled ?? false);
  const [minScore, setMinScore] = useState(String(value.min_score ?? 80));
  const [limit, setLimit] = useState(String(value.daily_limit ?? 5));
  const [prospects, setProspects] = useState(value.prospects_enabled ?? false);
  const [perDayText, setPerDayText] = useState(String(value.prospects_per_day ?? 5));
  // Until something is saved, the chips start from the suggestions made from the resume.
  const savedTypes = value.business_types ?? [];
  const [businessTypes, setBusinessTypes] = useState<string[]>(
    savedTypes.length > 0 ? savedTypes : (value.business_types_suggested ?? []),
  );
  const [typeProblem, setTypeProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: saveAutoMode,
    onSuccess: (saved) => client.setQueryData(["auto-mode"], saved),
  });
  const score = Number.parseInt(minScore, 10);
  const dailyLimit = Number.parseInt(limit, 10);
  const perDay = Number.parseInt(perDayText, 10);
  const scoreOk = score >= 0 && score <= 100;
  const limitOk = dailyLimit >= 0 && dailyLimit <= 20;
  const perDayOk = perDay >= 1 && perDay <= 10;
  const valid = scoreOk && limitOk && perDayOk;

  const addBusinessType = (text: string) => {
    if (text.length > MAX_BUSINESS_TYPE_LENGTH) {
      setTypeProblem(`Business types can be up to ${MAX_BUSINESS_TYPE_LENGTH} characters.`);
      return;
    }
    const key = text.toLocaleLowerCase();
    if (businessTypes.some((item) => item.toLocaleLowerCase() === key)) {
      setTypeProblem(null);
      return;
    }
    if (businessTypes.length >= MAX_BUSINESS_TYPES) {
      setTypeProblem(`You can save up to ${MAX_BUSINESS_TYPES} business types.`);
      return;
    }
    setTypeProblem(null);
    setBusinessTypes([...businessTypes, text]);
  };

  return (
    <Card title="Auto mode">
      <p className="m-0 text-sm">
        When on, the app acts for you every 15 minutes. It approves shortlisted
        jobs that score at least your minimum, up to your daily limit, best
        first. It then approves the tailored resume and queues the email when
        the advert gives an address. Jobs without an address wait in the Outbox
        for you to apply. It never approves resumes for jobs you approved
        yourself.
      </p>
      {!value.sending_enabled && (
        <InfoNotice message="Email sending is off, so auto mode will approve and tailor, but emails wait in the Outbox until you add EMAIL_SEND_ENABLED=true." />
      )}
      <label className="flex min-h-9 items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        Auto mode
      </label>
      <div className="flex flex-wrap gap-4">
        <div className="flex flex-col gap-1.5">
          <label className="label" htmlFor="auto-min-score">
            Minimum score
          </label>
          <input
            id="auto-min-score"
            className="input max-w-28"
            type="number"
            min={0}
            max={100}
            value={minScore}
            aria-invalid={!scoreOk}
            aria-describedby={scoreOk ? undefined : "auto-min-score-message"}
            onChange={(event) => setMinScore(event.target.value)}
          />
          {!scoreOk && (
            <p id="auto-min-score-message" className="m-0 text-[13px] text-bad">
              Use a score from 0 to 100.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="label" htmlFor="auto-daily-limit">
            Jobs a day
          </label>
          <input
            id="auto-daily-limit"
            className="input max-w-28"
            type="number"
            min={0}
            max={20}
            value={limit}
            aria-invalid={!limitOk}
            aria-describedby={limitOk ? undefined : "auto-daily-limit-message"}
            onChange={(event) => setLimit(event.target.value)}
          />
          {!limitOk && (
            <p id="auto-daily-limit-message" className="m-0 text-[13px] text-bad">
              Use a number from 0 to 20.
            </p>
          )}
        </div>
      </div>
      <p className="m-0 text-sm">
        {value.approved_today} jobs approved by auto mode today
      </p>

      <section
        aria-label="Google Maps employers"
        className="flex flex-col gap-3 border-t border-line pt-3"
      >
        <h3 className="m-0 font-display text-[15px] font-bold">Google Maps employers</h3>
        <p className="m-0 text-sm">
          Each day, auto mode can email employers it finds on Google Maps to ask whether they
          would consider you. It emails at most the number of new employers set below each day,
          with one follow-up. A reply or a bounced email stops further emails to that employer.
        </p>
        <div className="flex flex-col gap-1.5">
          <label className="flex min-h-9 items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={enabled && prospects}
              disabled={!enabled}
              onChange={(event) => setProspects(event.target.checked)}
            />
            Email Google Maps employers automatically
          </label>
          {!enabled && <p className="m-0 text-[13px] text-muted">Turn on Auto mode first.</p>}
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="label" htmlFor="auto-prospects-per-day">
            New employers a day
          </label>
          <input
            id="auto-prospects-per-day"
            className="input max-w-28"
            type="number"
            min={1}
            max={10}
            value={perDayText}
            aria-invalid={!perDayOk}
            aria-describedby={perDayOk ? undefined : "auto-prospects-per-day-message"}
            onChange={(event) => setPerDayText(event.target.value)}
          />
          {!perDayOk && (
            <p id="auto-prospects-per-day-message" className="m-0 text-[13px] text-bad">
              Use a number from 1 to 10.
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <span className="label">Business types</span>
          {businessTypes.length > 0 && savedTypes.length === 0 && (
            <p className="m-0 text-[13px] text-muted">
              Suggested from your resume. Change them as you like, then save.
            </p>
          )}
          <ChipEditor
            items={businessTypes.map((text) => ({ key: text, label: text }))}
            addLabel="Add a business type"
            placeholder="For example, plumbing"
            onAdd={addBusinessType}
            onRemove={(key) => {
              setTypeProblem(null);
              setBusinessTypes(businessTypes.filter((text) => text !== key));
            }}
          />
          {typeProblem && <p className="m-0 text-sm text-bad">{typeProblem}</p>}
        </div>
      </section>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn self-start"
          disabled={!valid || save.isPending}
          onClick={() =>
            save.mutate({
              enabled,
              min_score: score,
              daily_limit: dailyLimit,
              // Google Maps outreach needs Auto mode, so it is only sent on together with it.
              prospects_enabled: enabled && prospects,
              prospects_per_day: perDay,
              business_types: businessTypes,
            })
          }
        >
          Save auto mode
        </button>
        {save.isSuccess && <span className="text-sm text-ok">Auto mode settings saved.</span>}
      </div>
      {save.error && <ErrorNotice message={save.error.message} />}
    </Card>
  );
}

const FOLLOW_UP_OPTIONS: { mode: FollowUpMode; label: string }[] = [
  { mode: "auto", label: "Send follow-ups automatically" },
  { mode: "ask", label: "Ask me before each follow-up" },
];

function FollowUps() {
  const client = useQueryClient();
  const { data, error, isPending } = useQuery({
    queryKey: ["follow-up-settings"],
    queryFn: getFollowUps,
  });
  const save = useMutation({
    mutationFn: saveFollowUps,
    onSuccess: (saved) => client.setQueryData(["follow-up-settings"], saved),
  });
  if (isPending) return null;
  if (error) return <ErrorNotice message={error.message} />;

  return (
    <Card title="Follow-ups">
      <p className="m-0 text-sm">
        A polite follow-up goes out 5 working days after an emailed application with no reply.
      </p>
      <div role="radiogroup" aria-label="Follow-up mode" className="flex flex-col gap-2">
        {FOLLOW_UP_OPTIONS.map((option) => (
          <label key={option.mode} className="flex min-h-9 items-center gap-2 text-sm font-semibold">
            <input
              type="radio"
              name="follow-up-mode"
              value={option.mode}
              checked={data.mode === option.mode}
              disabled={save.isPending}
              onChange={() => save.mutate(option.mode)}
            />
            {option.label}
          </label>
        ))}
      </div>
      {save.isSuccess && <span className="text-sm text-ok">Follow-up setting saved.</span>}
      {save.error && <ErrorNotice message={save.error.message} />}
    </Card>
  );
}

function AutoMode() {
  const { data, error, isPending } = useQuery({
    queryKey: ["auto-mode"],
    queryFn: getAutoMode,
  });
  if (isPending) return null;
  if (error) return <ErrorNotice message={error.message} />;
  return (
    <>
      <AutoModeForm value={data} />
      <FollowUps />
    </>
  );
}

const LINK_POLL_MS = 3000;
const TABS = ["Auto mode", "AI calls", "WhatsApp"] as const;
type Tab = (typeof TABS)[number];

function WhatsAppLinkPanel() {
  const client = useQueryClient();
  const { data, error } = useQuery({
    queryKey: ["whatsapp-link"],
    queryFn: getWhatsAppLink,
    // Keep checking until it is linked, so the QR code and the result appear by themselves.
    refetchInterval: (query) =>
      query.state.data?.state === "connected" ||
      query.state.data?.state === "disabled"
        ? false
        : LINK_POLL_MS,
  });
  const unlink = useMutation({
    mutationFn: unlinkWhatsApp,
    onSettled: () => client.invalidateQueries({ queryKey: ["whatsapp-link"] }),
  });

  return (
    <Card title="WhatsApp link">
      {error && <ErrorNotice message={error.message} />}
      {!data && !error && (
        <p className="m-0 text-sm text-muted">Checking WhatsApp…</p>
      )}
      {data?.state === "disabled" && (
        <InfoNotice message={data.error ?? "Not set up."} />
      )}
      {data?.state === "offline" && (
        <InfoNotice message="The WhatsApp service isn't running. In a new terminal run: cd whatsapp-service, then npm install (first time only), then npm start. This page updates by itself." />
      )}
      {data?.state === "qr" && data.qr && (
        <div className="flex flex-wrap items-start gap-5">
          <img
            src={data.qr}
            alt="WhatsApp QR code"
            width={264}
            height={264}
            className="rounded-lg border border-line bg-white p-2"
          />
          <ol className="m-0 flex flex-col gap-1.5 pl-5 text-sm">
            <li>Open WhatsApp on your phone.</li>
            <li>Go to Settings, then Linked devices, then Link a device.</li>
            <li>Scan this code. It refreshes by itself every few seconds.</li>
          </ol>
        </div>
      )}
      {data &&
        ["starting", "reconnecting", "logged_out"].includes(data.state) && (
          <p className="m-0 text-sm text-muted">Connecting to WhatsApp…</p>
        )}
      {data?.state === "connected" && (
        <>
          <p className="m-0 text-sm font-semibold text-ok">
            Linked to {data.me}
          </p>
          <button
            type="button"
            className="btn self-start"
            disabled={unlink.isPending}
            onClick={() => unlink.mutate()}
          >
            Unlink WhatsApp
          </button>
        </>
      )}
      {data?.state === "error" && (
        <ErrorNotice message={data.error ?? "WhatsApp link failed."} />
      )}
      {unlink.error && <ErrorNotice message={unlink.error.message} />}
      <p className="m-0 text-[13px] text-muted">
        This uses WhatsApp Web, which isn't an official WhatsApp product, so
        keep it to your own updates. Messages to your own number appear in
        "Message yourself" and may arrive silently.
      </p>
    </Card>
  );
}

export default function Settings() {
  const client = useQueryClient();
  const { data, error, isPending } = useQuery({
    queryKey: ["phase4"],
    queryFn: getPhase4,
  });
  const call = useMutation({
    mutationFn: testCall,
    onSuccess: (view) => client.setQueryData(["phase4"], view),
  });
  const whatsapp = useMutation({
    mutationFn: testWhatsApp,
    onSuccess: (view) => client.setQueryData(["phase4"], view),
  });

  const [tab, setTab] = useState<Tab>("Auto mode");

  if (isPending) return <p className="text-muted">Loading settings…</p>;
  if (error) return <ErrorNotice message={error.message} />;
  const recent = data.recent_calls ?? [];

  return (
    <>
      <PageHeader
        title="Settings"
        description="Auto mode, AI phone calls and WhatsApp. Calls and WhatsApp updates are switched on in backend/.env."
      />

      <div
        role="tablist"
        aria-label="Settings sections"
        className="inline-flex flex-wrap gap-1 self-start rounded-xl bg-column p-1"
      >
        {TABS.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            className={`min-h-11 cursor-pointer rounded-lg border-0 px-4 text-sm font-semibold ${
              tab === name
                ? "bg-white text-brand-dark shadow-sm"
                : "bg-transparent text-muted"
            }`}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>

      {tab === "Auto mode" && <AutoMode />}

      {tab === "AI calls" && (
        <>
          <Card title="AI phone calls">
            <p className="m-0 text-sm">
              When an emailed application gets no reply after two follow-ups, an
              AI assistant calls the employer's published business number, says
              it is calling for you, and asks where to send your resume. Calls
              go out Monday to Friday, 9:30 to 4:30 NZ time.
            </p>
            {data.calls.configured ? (
              <>
                <p className="m-0 text-sm">
                  Automatic calls:{" "}
                  <b className={data.calls.enabled ? "text-ok" : "text-muted"}>
                    {data.calls.enabled ? "On" : "Off"}
                  </b>
                  {!data.calls.enabled &&
                    " (add CALLS_ENABLED=true to switch them on)"}
                </p>
                <p className="m-0 text-sm">
                  {data.calls.used_this_month} of {data.calls.monthly_limit}{" "}
                  calls used this month
                </p>
                <button
                  type="button"
                  className="btn self-start"
                  disabled={call.isPending}
                  onClick={() => call.mutate()}
                >
                  Test call to my phone
                </button>
                {call.isSuccess && (
                  <SuccessNotice message="Calling your phone now." />
                )}
                {call.error && <ErrorNotice message={call.error.message} />}
              </>
            ) : (
              <InfoNotice message="Not set up. Create an outgoing agent in your OmniDimension dashboard (set its maximum call length to 3 minutes), then add OMNIDIM_API_KEY and OMNIDIM_AGENT_ID to backend/.env and restart the backend." />
            )}
          </Card>
          {recent.length > 0 && (
            <Card title="Recent calls">
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {recent.map((item) => (
                  <CallRow key={item.id} call={item} />
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      {tab === "WhatsApp" && (
        <>
          <WhatsAppLinkPanel />
          <Card title="WhatsApp updates">
            <p className="m-0 text-sm">
              Updates go only to you: new shortlisted jobs, resumes ready,
              replies, follow-ups due, finished calls and failed emails. Nothing
              is sent to employers on WhatsApp.
            </p>
            {data.whatsapp.configured ? (
              <>
                <p className="m-0 text-sm">Sending to {data.whatsapp.to}</p>
                <button
                  type="button"
                  className="btn self-start"
                  disabled={whatsapp.isPending}
                  onClick={() => whatsapp.mutate()}
                >
                  Send me a test WhatsApp
                </button>
                {whatsapp.isSuccess && (
                  <SuccessNotice message="Test WhatsApp sent." />
                )}
                {whatsapp.error && (
                  <ErrorNotice message={whatsapp.error.message} />
                )}
              </>
            ) : (
              <InfoNotice message="Not set up. Add WHATSAPP_ENABLED=true and WHATSAPP_TO (your number, +64…) to backend/.env and restart the backend." />
            )}
          </Card>
        </>
      )}
    </>
  );
}
