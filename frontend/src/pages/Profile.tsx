import { useRef, useState, type ChangeEvent } from "react";

import { cvName, type BoardEntry, type ProfileUpdate, type ProfileView, type SkillEntry } from "../api/profile";
import { describeRun, type RunResponse } from "../api/runs";
import ChipEditor, { withValue, withoutValue } from "../components/ChipEditor";
import DeepSearchSettings from "../components/DeepSearchSettings";
import { ErrorNotice, ExampleTag, SuccessNotice } from "../components/Notice";
import SearchSettingsForm, {
  placesIncomplete,
  type SearchSettings,
} from "../components/SearchSettingsForm";
import YourCvs from "../components/YourCvs";
import { useChooseResume, useProfile, useSaveProfile, useUploadResume } from "../hooks/useProfile";
import { useRunSearch } from "../hooks/usePipeline";

const PLATFORMS = [
  ["greenhouse", "Greenhouse"],
  ["lever", "Lever"],
  ["ashby", "Ashby"],
] as const;
const BOARD_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const CONNECTIONS = [
  ["claude", "Claude", "Reads your resume, scores jobs, summarises employers"],
  ["gemini", "Gemini", "Ranks jobs against your profile"],
  ["trademe", "Trade Me", "NZ job listings"],
  ["gmail", "Gmail", "SEEK, LinkedIn and Indeed alert emails"],
  ["places", "Google Places", "Employer address and phone"],
  ["tavily", "Tavily", "Employer news"],
] as const;

const skillLabel = (skill: SkillEntry) =>
  skill.years ? `${skill.name} · ${skill.years} yrs` : skill.name;

function searchMessage(result: RunResponse): { ok?: string; problem?: string } {
  const outcome = describeRun(result);
  const note = outcome.summary ?? outcome.info;
  return { ok: note ? `Saved. ${note}` : undefined, problem: outcome.problem };
}

type FormProps = {
  profile: ProfileView;
  busy: boolean;
  onSave: (body: ProfileUpdate, thenSearch: boolean) => void;
};

function ProfileForm({ profile, busy, onSave }: FormProps) {
  const [titles, setTitles] = useState(profile.titles);
  const [skills, setSkills] = useState(profile.skills);
  const [search, setSearch] = useState<SearchSettings>({
    search_queries: profile.search_queries,
    regions: profile.regions,
    work_rights: profile.work_rights,
    salary_min: profile.salary_min,
    avoid_keywords: profile.avoid_keywords,
    shortlist_threshold: profile.shortlist_threshold,
  });
  const [onlyThese, setOnlyThese] = useState(profile.regions.length > 0);
  const [boards, setBoards] = useState(profile.boards);
  const [platform, setPlatform] = useState<BoardEntry["platform"]>("greenhouse");
  const [token, setToken] = useState("");
  const [company, setCompany] = useState("");
  const [boardError, setBoardError] = useState<string | null>(null);
  const [fullName, setFullName] = useState(profile.contact.name ?? "");
  const [email, setEmail] = useState(profile.contact.email ?? "");
  const [phone, setPhone] = useState(profile.contact.phone ?? "");

  const addBoard = () => {
    const name = token.trim();
    const label = company.trim();
    if (!BOARD_NAME.test(name)) {
      setBoardError("Board name can only use letters, numbers, dots, dashes and underscores.");
      return;
    }
    if (!label) {
      setBoardError("Add the company name for this board.");
      return;
    }
    setBoardError(null);
    setBoards([...boards, { platform, token: name, company: label }]);
    setToken("");
    setCompany("");
  };

  const saveDisabled = busy || placesIncomplete(search, onlyThese);

  const save = (thenSearch: boolean) =>
    onSave(
      {
        titles,
        skills,
        tools: profile.tools,
        ...search,
        boards,
        contact: {
          name: fullName.trim() || null,
          email: email.trim() || null,
          phone: phone.trim() || null,
        },
      },
      thenSearch,
    );

  return (
    <>
      <section className="card flex flex-col gap-3">
        <h2 className="m-0 font-display text-[17px] font-bold">What was read</h2>
        <span className="label">Job titles</span>
        <ChipEditor
          addLabel="Add a job title"
          items={titles.map((title) => ({ key: title, label: title }))}
          onAdd={(value) => setTitles(withValue(titles, value))}
          onRemove={(value) => setTitles(withoutValue(titles, value))}
        />
        <span className="label">Skills</span>
        <ChipEditor
          addLabel="Add a skill"
          items={skills.map((skill) => ({ key: skill.name, label: skillLabel(skill) }))}
          onAdd={(value) =>
            setSkills(
              skills.some((skill) => skill.name.toLowerCase() === value.toLowerCase())
                ? skills
                : [...skills, { name: value, years: null, level: null }],
            )
          }
          onRemove={(value) => setSkills(skills.filter((skill) => skill.name !== value))}
        />
        {(profile.seniority || profile.industries.length > 0) && (
          <p className="m-0 text-sm text-muted">
            {[profile.seniority, profile.industries.join(", ")].filter(Boolean).join(" · ")}
          </p>
        )}
      </section>

      <section className="card flex flex-col gap-4">
        <h2 className="m-0 font-display text-[17px] font-bold">Search settings</h2>
        <SearchSettingsForm
          value={search}
          onChange={setSearch}
          onlyThese={onlyThese}
          onOnlyTheseChange={setOnlyThese}
        />
      </section>

      <section className="card flex flex-col gap-3">
        <h2 className="m-0 font-display text-[17px] font-bold">Company careers pages</h2>
        <p className="m-0 text-[13px] text-muted">
          Add companies that post jobs on Greenhouse, Lever or Ashby. The board name is the last
          part of their jobs page address.
        </p>
        {boards.map((board) => (
          <div
            key={`${board.platform}:${board.token}`}
            className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2"
          >
            <span className="text-sm">
              <b>{board.company}</b>
              <span className="text-muted">
                {" "}
                · {board.platform} · {board.token}
              </span>
            </span>
            <button
              type="button"
              className="btn"
              aria-label={`Remove ${board.company}`}
              onClick={() => setBoards(boards.filter((item) => item !== board))}
            >
              Remove
            </button>
          </div>
        ))}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <label className="label" htmlFor="board-platform">
              Platform
            </label>
            <select
              id="board-platform"
              className="input"
              value={platform}
              onChange={(event) => setPlatform(event.target.value as BoardEntry["platform"])}
            >
              {PLATFORMS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="label" htmlFor="board-token">
              Board name
            </label>
            <input
              id="board-token"
              className="input"
              value={token}
              onChange={(event) => setToken(event.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="label" htmlFor="board-company">
              Company name
            </label>
            <input
              id="board-company"
              className="input"
              value={company}
              onChange={(event) => setCompany(event.target.value)}
            />
          </div>
          <button type="button" className="btn" onClick={addBoard}>
            Add board
          </button>
        </div>
        {boardError && <ErrorNotice message={boardError} />}
      </section>

      <section className="card flex flex-col gap-3">
        <h2 className="m-0 font-display text-[17px] font-bold">Your details for resumes</h2>
        <p className="m-0 text-[13px] text-muted">
          Shown at the top of each tailored resume. Your email and phone number are removed
          from your resume before it is sent to AI.
        </p>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="label" htmlFor="full-name">
              Full name
            </label>
            <input id="full-name" className="input" value={fullName} onChange={(event) => setFullName(event.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="label" htmlFor="contact-email">
              Email
            </label>
            <input id="contact-email" className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="label" htmlFor="contact-phone">
              Phone
            </label>
            <input id="contact-phone" className="input" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} />
          </div>
        </div>
      </section>

      <DeepSearchSettings />

      <section className="card flex flex-col gap-2">
        <h2 className="m-0 font-display text-[17px] font-bold">Connections</h2>
        <p className="m-0 text-[13px] text-muted">
          Keys are kept in the backend's .env file, never in this page.
        </p>
        {CONNECTIONS.map(([key, name, purpose]) => (
          <div key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2 text-sm">
            <span className="font-semibold">{name}</span>
            <span className="flex-1 text-[13px] text-muted">{purpose}</span>
            <span className={profile.connections[key] ? "font-semibold text-ok" : "text-muted"}>
              {profile.connections[key] ? "Connected" : "Not connected"}
            </span>
          </div>
        ))}
      </section>

      <div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn" disabled={saveDisabled} onClick={() => save(false)}>
          Save
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={saveDisabled}
          onClick={() => save(true)}
        >
          {busy ? "Working…" : "Save and run search"}
        </button>
      </div>
    </>
  );
}

/** Says how many found or shortlisted jobs a save closed, because they lie outside the new areas. */
function closedOutsideMessage(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? "Closed 1 job outside your areas."
    : `Closed ${count} jobs outside your areas.`;
}

function reopenedMessage(count: number): string | null {
  if (count <= 0) return null;
  return count === 1
    ? "Reopened 1 job that now passes your shortlist score."
    : `Reopened ${count} jobs that now pass your shortlist score.`;
}

export default function Profile() {
  const { data, error, isPending } = useProfile();
  const saveMutation = useSaveProfile();
  const uploadMutation = useUploadResume();
  const searchMutation = useRunSearch();
  const chooseMutation = useChooseResume();
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [closedNote, setClosedNote] = useState<string | null>(null);
  const [reopenedNote, setReopenedNote] = useState<string | null>(null);
  // The form reloads only after a save or upload, so a background refresh keeps unsaved edits.
  const [formVersion, setFormVersion] = useState(0);

  if (isPending) return <p className="text-muted">Loading your profile…</p>;
  if (error) return <ErrorNotice message={error.message} />;

  const busy =
    saveMutation.isPending ||
    uploadMutation.isPending ||
    searchMutation.isPending ||
    chooseMutation.isPending;

  const resetNotices = () => {
    setMessage(null);
    setProblem(null);
    setClosedNote(null);
    setReopenedNote(null);
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    resetNotices();
    try {
      const saved = await uploadMutation.mutateAsync(file);
      setFormVersion((version) => version + 1);
      setMessage(saved.warning ?? "Resume read. Check the details below, then save.");
    } catch (failure) {
      setProblem((failure as Error).message);
    }
  };

  const handleSave = async (body: ProfileUpdate, thenSearch: boolean) => {
    resetNotices();
    try {
      const saved = await saveMutation.mutateAsync(body);
      setFormVersion((version) => version + 1);
      setClosedNote(closedOutsideMessage(saved.closed_outside_areas));
      setReopenedNote(reopenedMessage(saved.reopened));
      if (!thenSearch) {
        setMessage("Profile saved.");
        return;
      }
      const result: RunResponse = await searchMutation.mutateAsync();
      const outcome = searchMessage(result);
      setMessage(outcome.ok ?? null);
      setProblem(outcome.problem ?? null);
    } catch (failure) {
      setProblem((failure as Error).message);
    }
  };

  return (
    <>
      <header className="flex flex-col items-start gap-1.5">
        {data.is_example && <ExampleTag />}
        <h1 className="m-0 font-display text-[28px] font-extrabold tracking-tight">
          My resume profile
        </h1>
        <p className="m-0 text-muted">
          Your resume decides what we search for and how jobs are scored. Check what was read, then
          edit anything that is wrong.
        </p>
      </header>

      {message && <SuccessNotice message={message} />}
      {closedNote && (
        <p role="status" className="m-0 text-sm font-semibold text-warn">
          {closedNote}
        </p>
      )}
      {reopenedNote && (
        <p role="status" className="m-0 text-sm font-semibold text-ok">
          {reopenedNote}
        </p>
      )}
      {problem && <ErrorNotice message={problem} />}

      <section className="card flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <b className="text-[15px]">{data.filename ?? "No resume uploaded"}</b>
          <span className="text-[13px] text-muted">
            {data.is_example
              ? "Upload your resume to replace this example and remove the example jobs."
              : "Your base resume. PDF or Word, up to 5 MB."}
          </span>
        </div>
        <input
          ref={fileInput}
          aria-label="Upload resume"
          className="sr-only"
          type="file"
          accept=".pdf,.docx"
          disabled={busy}
          onChange={handleFile}
        />
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => fileInput.current?.click()}
        >
          {uploadMutation.isPending ? "Reading…" : "Choose resume file"}
        </button>
      </section>

      <YourCvs
        busy={busy}
        chooseMutation={chooseMutation}
        onChosen={(chosen) => {
          resetNotices();
          setFormVersion((version) => version + 1);
          setMessage(
            `Now using ${cvName(chosen)}. New searches and tailored CVs use this CV.`,
          );
        }}
      />

      <ProfileForm key={formVersion} profile={data} busy={busy} onSave={handleSave} />
    </>
  );
}
