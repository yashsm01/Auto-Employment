import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import type { ProfileView } from "../api/profile";
import { savedNote, type SearchPlan } from "../api/runs";
import { useSearchPlan } from "../hooks/usePipeline";
import { useProfile, useSaveSearchSettings } from "../hooks/useProfile";
import { ErrorNotice } from "./Notice";
import SearchSettingsForm, { placesIncomplete, type SearchSettings } from "./SearchSettingsForm";

type Source = SearchPlan["sources"][number];

const money = new Intl.NumberFormat("en-NZ");

function filtersLine(plan: SearchPlan): string {
  const parts: string[] = [];
  if (plan.salary_min !== null) parts.push(`Pay at least $${money.format(plan.salary_min)}`);
  if (plan.avoid_keywords.length > 0) {
    parts.push(`avoid ${plan.avoid_keywords.map((word) => `"${word}"`).join(", ")}`);
  }
  parts.push(`shortlist from score ${plan.shortlist_threshold}`);
  return parts.join(" · ");
}

function SourceLine({ source }: { source: Source }) {
  if (source.key === "trademe" && source.state === "not_connected") {
    return (
      <>
        <span>Trade Me is not connected, so it is not searched.</span>{" "}
        <Link to="/settings" className="text-brand-dark font-semibold">
          Connect it in Settings
        </Link>
      </>
    );
  }
  return (
    <>
      <span>{source.label}</span>
      {source.detail && <span className="text-muted"> · {source.detail}</span>}
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-3 text-sm">
      <span className="w-[150px] shrink-0 text-muted">{label}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function Summary({
  onClose,
  onChangeSettings,
  onSearch,
  searching,
}: {
  onClose: () => void;
  onChangeSettings: () => void;
  onSearch: () => void;
  searching: boolean;
}) {
  const { data: plan, error, isPending } = useSearchPlan();
  const canSearch = plan !== undefined && plan.problems.length === 0 && !searching;

  return (
    <>
      <p className="m-0 text-sm text-muted">
        The 7am search uses the same settings. Change them here and they are saved for it too.
      </p>
      {isPending && <p className="m-0 text-sm text-muted">Loading what the search will use…</p>}
      {error && <ErrorNotice message={error.message} />}
      {plan && (
        <div className="flex flex-col gap-2.5">
          <Row label="CV">
            <span>{plan.cv_name}</span>
          </Row>
          <Row label="Search words">
            {plan.search_words.map((word) => (
              <span key={word} className="chip">
                {word}
              </span>
            ))}{" "}
            <span className="text-xs text-muted">
              {plan.words_from === "cv"
                ? "built from your CV's titles and skills"
                : "your saved search words"}
            </span>
          </Row>
          <Row label="Places">
            {plan.place_labels.length > 0 ? (
              plan.place_labels.map((label) => (
                <span key={label} className="chip">
                  {label}
                </span>
              ))
            ) : (
              <span>All of New Zealand</span>
            )}
          </Row>
          <Row label="Filters">
            <span>{filtersLine(plan)}</span>
          </Row>
          <Row label="Where it looks">
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {plan.sources.map((source) => (
                <li key={source.key}>
                  <SourceLine source={source} />
                </li>
              ))}
            </ul>
          </Row>
          {plan.problems.map((problem) => (
            <ErrorNotice key={problem} message={problem} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn" onClick={onChangeSettings}>
          Change settings
        </button>
        <button type="button" className="btn btn-primary" disabled={!canSearch} onClick={() => onSearch()}>
          Search with these
        </button>
      </div>
    </>
  );
}

function EditForm({
  profile,
  onBack,
  onSearch,
  onSavingChange,
}: {
  profile: ProfileView;
  onBack: () => void;
  onSearch: (note?: string) => void;
  onSavingChange: (saving: boolean) => void;
}) {
  const [search, setSearch] = useState<SearchSettings>({
    search_queries: profile.search_queries,
    regions: profile.regions,
    work_rights: profile.work_rights,
    salary_min: profile.salary_min,
    avoid_keywords: profile.avoid_keywords,
    shortlist_threshold: profile.shortlist_threshold,
  });
  const [onlyThese, setOnlyThese] = useState(profile.regions.length > 0);
  const saveMutation = useSaveSearchSettings();

  // The panel reports a running save so Escape cannot close it mid-save.
  useEffect(() => {
    onSavingChange(saveMutation.isPending);
  }, [saveMutation.isPending, onSavingChange]);
  useEffect(() => () => onSavingChange(false), [onSavingChange]);

  const save = () =>
    saveMutation.mutate(search, {
      onSuccess: (view) => onSearch(savedNote(view)),
    });

  return (
    <>
      <SearchSettingsForm
        value={search}
        onChange={setSearch}
        onlyThese={onlyThese}
        onOnlyTheseChange={setOnlyThese}
      />
      {saveMutation.error && <ErrorNotice message={saveMutation.error.message} />}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn" onClick={onBack}>
          Back
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={saveMutation.isPending || placesIncomplete(search, onlyThese)}
          onClick={save}
        >
          Save and search
        </button>
      </div>
    </>
  );
}

function EditSettings({
  onBack,
  onSearch,
  onSavingChange,
}: {
  onBack: () => void;
  onSearch: (note?: string) => void;
  onSavingChange: (saving: boolean) => void;
}) {
  const { data: profile, error, isPending } = useProfile();

  if (!profile) {
    return (
      <>
        {isPending && <p className="m-0 text-sm text-muted">Loading your settings…</p>}
        {error && <ErrorNotice message={error.message} />}
        <div className="flex justify-end">
          <button type="button" className="btn" onClick={onBack}>
            Back
          </button>
        </div>
      </>
    );
  }
  return (
    <EditForm
      profile={profile}
      onBack={onBack}
      onSearch={onSearch}
      onSavingChange={onSavingChange}
    />
  );
}

type Props = {
  onClose: () => void;
  onSearch: (savedNote?: string) => void;
  searching: boolean;
};

/** Shows what a search will use, before it starts. Rendered only while open. */
export default function SearchCheck({ onClose, onSearch, searching }: Props) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);

  // Focus the heading when the panel opens and whenever the view changes, so keyboard users start inside it.
  useEffect(() => {
    titleRef.current?.focus();
  }, [editing]);

  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose, saving]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/35 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex w-full max-w-[620px] flex-col gap-4 rounded-xl bg-white p-5 shadow-xl"
      >
        <h2 id={titleId} ref={titleRef} tabIndex={-1} className="m-0 font-display text-lg font-bold outline-none">
          Search with these settings?
        </h2>
        {editing ? (
          <EditSettings
            onBack={() => setEditing(false)}
            onSearch={onSearch}
            onSavingChange={setSaving}
          />
        ) : (
          <Summary
            onClose={onClose}
            onChangeSettings={() => setEditing(true)}
            onSearch={onSearch}
            searching={searching}
          />
        )}
      </div>
    </div>
  );
}
