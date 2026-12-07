import { useState } from "react";

import type { SearchSettingsUpdate } from "../api/profile";
import ChipEditor, { withoutValue, withValue } from "./ChipEditor";
import PlacePicker from "./PlacePicker";

export type SearchSettings = SearchSettingsUpdate;

const WORK_RIGHTS = [
  ["", "Not set"],
  ["citizen", "Citizen"],
  ["resident", "Resident"],
  ["open_visa", "Open work visa"],
  ["needs_sponsorship", "Needs sponsorship"],
] as const;

/** A picker with "Only these places" chosen needs at least one place, or a search would cover all of New Zealand. */
export const placesIncomplete = (value: SearchSettings, onlyThese: boolean) =>
  onlyThese && value.regions.length === 0;

type Props = {
  value: SearchSettings;
  onChange: (next: SearchSettings) => void;
  onlyThese: boolean;
  onOnlyTheseChange: (onlyThese: boolean) => void;
};

export default function SearchSettingsForm({ value, onChange, onlyThese, onOnlyTheseChange }: Props) {
  const set = (changes: Partial<SearchSettings>) => onChange({ ...value, ...changes });
  // The salary box keeps the text the user typed; the form gets the number (empty means none).
  const [salaryDraft, setSalaryDraft] = useState(value.salary_min == null ? "" : String(value.salary_min));
  const draftNumber = salaryDraft.trim() === "" ? null : Number(salaryDraft);
  const salaryText =
    draftNumber === value.salary_min
      ? salaryDraft
      : value.salary_min == null
        ? ""
        : String(value.salary_min);

  return (
    <>
      <div className="flex flex-col gap-2">
        <span className="label">Search words</span>
        <p className="m-0 text-[13px] text-muted">
          Leave this empty to build searches from your CV's job titles and skills.
        </p>
        <ChipEditor
          addLabel="Add a search"
          placeholder="e.g. API developer Wellington"
          items={value.search_queries.map((query) => ({ key: query, label: query }))}
          onAdd={(query) => set({ search_queries: withValue(value.search_queries, query) })}
          onRemove={(query) => set({ search_queries: withoutValue(value.search_queries, query) })}
        />
      </div>

      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="label mb-2 p-0">Where do you want to work?</legend>
        <PlacePicker
          value={value.regions}
          onChange={(regions) => set({ regions })}
          onlyThese={onlyThese}
          onOnlyTheseChange={onOnlyTheseChange}
        />
      </fieldset>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-4">
        <div className="flex flex-col gap-1.5">
          <label className="label" htmlFor="work-rights">
            Work rights
          </label>
          <select
            id="work-rights"
            className="input"
            value={value.work_rights ?? ""}
            onChange={(event) =>
              set({ work_rights: (event.target.value || null) as SearchSettings["work_rights"] })
            }
          >
            {WORK_RIGHTS.map(([rights, label]) => (
              <option key={rights} value={rights}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="label" htmlFor="salary">
            Lowest salary (NZ$ a year)
          </label>
          <input
            id="salary"
            className="input"
            type="number"
            min={0}
            value={salaryText}
            onChange={(event) => {
              const text = event.target.value;
              setSalaryDraft(text);
              set({ salary_min: text.trim() === "" ? null : Number(text) });
            }}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label className="label" htmlFor="threshold">
            Shortlist when score is at least {value.shortlist_threshold}
          </label>
          <input
            id="threshold"
            type="range"
            min={50}
            max={95}
            step={5}
            value={value.shortlist_threshold}
            onChange={(event) => set({ shortlist_threshold: Number(event.target.value) })}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="label">Words to avoid in job titles</span>
        <ChipEditor
          addLabel="Add a word to avoid"
          items={value.avoid_keywords.map((word) => ({ key: word, label: word }))}
          onAdd={(word) => set({ avoid_keywords: withValue(value.avoid_keywords, word) })}
          onRemove={(word) => set({ avoid_keywords: withoutValue(value.avoid_keywords, word) })}
        />
      </div>
    </>
  );
}
