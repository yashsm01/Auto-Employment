import { useId, useState, type KeyboardEvent } from "react";

import type { PlaceRegion } from "../api/profile";
import { usePlaceRegions } from "../hooks/useProfile";
import { ErrorNotice } from "./Notice";

const REMOTE_LABEL = "Remote jobs in New Zealand";
const REMOTE_VALUE = "Remote NZ";
const ISLANDS = [
  ["North", "North Island"],
  ["South", "South Island"],
] as const;

/** Compares place names loosely: case, accents, curly apostrophes and extra spaces do not count. */
function foldPlace(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u2019/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const same = (a: string, b: string) => foldPlace(a) === foldPlace(b);
const isRemote = (value: string) => foldPlace(value).startsWith("remote");

/** A region as a whole (no town), or one town of a region. */
type Place = { region: PlaceRegion; town?: string };

/**
 * The region or town a name means. Checked in the matcher's order: region names, region aliases,
 * town names, then town aliases. Undefined for plain text the map does not know.
 */
function findPlace(regions: PlaceRegion[], text: string): Place | undefined {
  const region = regions.find((item) => same(item.name, text));
  if (region) return { region };
  const regionAlias = regions.find((item) =>
    item.aliases.some((alias) => alias.town === null && same(alias.name, text)),
  );
  if (regionAlias) return { region: regionAlias };
  for (const item of regions) {
    const town = item.towns.find((name) => same(name, text));
    if (town) return { region: item, town };
  }
  for (const item of regions) {
    const alias = item.aliases.find((entry) => entry.town !== null && same(entry.name, text));
    if (alias?.town) return { region: item, town: alias.town };
  }
  return undefined;
}

const placeKey = (place: Place) =>
  place.town === undefined ? `region:${place.region.name}` : `town:${place.region.name}:${place.town}`;

/** What a saved value means, for comparing: "remote", a region or a town. Undefined for plain text. */
function keyOf(regions: PlaceRegion[], value: string): string | undefined {
  if (isRemote(value)) return "remote";
  const place = findPlace(regions, value);
  return place && placeKey(place);
}

function chipLabel(regions: PlaceRegion[], value: string): string {
  if (isRemote(value)) return REMOTE_LABEL;
  const place = findPlace(regions, value);
  if (!place) return value;
  return place.town ?? `${place.region.name} (region)`;
}

type RowProps = {
  region: PlaceRegion;
  ticked: boolean;
  savedTowns: number;
  open: boolean;
  isTownTicked: (town: string) => boolean;
  onTick: (checked: boolean) => void;
  onToggleOpen: () => void;
  onToggleTown: (town: string) => void;
};

function RegionRow({
  region,
  ticked,
  savedTowns,
  open,
  isTownTicked,
  onTick,
  onToggleOpen,
  onToggleTown,
}: RowProps) {
  const { name, hint, towns } = region;
  const countText = !ticked && savedTowns > 0 ? `${savedTowns} of ${towns.length} towns` : hint;

  return (
    <div className="border-t border-line py-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label className="flex min-h-9 items-center gap-1.5 text-sm font-semibold">
          <input
            type="checkbox"
            checked={ticked}
            onChange={(event) => onTick(event.target.checked)}
          />
          {name}
        </label>
        <span className="grow text-[13px] text-muted">{countText}</span>
        {towns.length > 0 && (
          <button
            type="button"
            className="btn"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} towns in ${name}`}
            onClick={onToggleOpen}
          >
            {open ? "Hide towns" : "Show towns"}
          </button>
        )}
      </div>
      {open && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 pb-2 pl-7">
          {towns.map((town) => (
            <label key={town} className="flex min-h-9 items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={ticked || isTownTicked(town)}
                onChange={() => onToggleTown(town)}
              />
              {town}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

type Props = {
  value: string[];
  onChange: (next: string[]) => void;
  onlyThese: boolean;
  onOnlyTheseChange: (onlyThese: boolean) => void;
};

export default function PlacePicker({ value: saved, onChange, onlyThese, onOnlyTheseChange }: Props) {
  const { data, error, isPending } = usePlaceRegions();
  // Blank saved places are never shown, and every change emitted below is built from the rest.
  const value = saved.filter((item) => item.trim() !== "");
  const groupId = useId();
  const inputId = useId();
  const [draft, setDraft] = useState("");
  // Open state is kept per region; until the user toggles it, a region opens when a town in it is saved.
  const [openState, setOpenState] = useState<Record<string, boolean>>({});

  if (isPending) return <p className="m-0 text-sm text-muted">Loading places…</p>;
  // With no list the radios still work; the error is shown above where the regions would be.
  const regions = data ?? [];

  const keyOfValue = (item: string) => keyOf(regions, item);
  const regionKey = (region: PlaceRegion) => `region:${region.name}`;
  const isTicked = (region: PlaceRegion) => value.some((item) => keyOfValue(item) === regionKey(region));
  const isTownTicked = (region: PlaceRegion, town: string) =>
    value.some((item) => keyOfValue(item) === placeKey({ region, town }));
  const isOpen = (region: PlaceRegion) =>
    openState[region.name] ??
    (!isTicked(region) && region.towns.some((town) => isTownTicked(region, town)));

  const tickRegion = (region: PlaceRegion, checked: boolean) => {
    if (checked) {
      const covered = (item: string) => findPlace(regions, item)?.region.name === region.name;
      onChange([...value.filter((item) => !covered(item)), region.name]);
    } else {
      onChange(value.filter((item) => keyOfValue(item) !== regionKey(region)));
    }
  };

  const toggleTown = (region: PlaceRegion, town: string) => {
    if (isTicked(region)) {
      // Unticking a town of a whole region keeps the region's other towns.
      onChange([
        ...value.filter((item) => keyOfValue(item) !== regionKey(region)),
        ...region.towns.filter((name) => !same(name, town)),
      ]);
    } else if (isTownTicked(region, town)) {
      onChange(value.filter((item) => keyOfValue(item) !== placeKey({ region, town })));
    } else {
      onChange([...value, town]);
    }
  };

  const toggleRemote = (checked: boolean) =>
    onChange(checked ? [...value, REMOTE_VALUE] : value.filter((item) => !isRemote(item)));

  const removeChip = (item: string) => {
    const key = keyOfValue(item);
    // A chip removes every saved value that means the same place, so an alias goes with its town.
    onChange(
      key === undefined
        ? value.filter((other) => other !== item)
        : value.filter((other) => keyOfValue(other) !== key),
    );
  };

  const addTyped = () => {
    const text = draft.trim();
    setDraft("");
    if (!text) return;
    if (isRemote(text)) {
      if (!value.some(isRemote)) onChange([...value, REMOTE_VALUE]);
      return;
    }
    const place = findPlace(regions, text);
    const name = place ? (place.town ?? place.region.name) : text;
    const key = keyOfValue(name);
    const exists = value.some((item) =>
      key === undefined ? same(item, name) : keyOfValue(item) === key,
    );
    if (!exists) onChange([...value, name]);
  };

  const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      addTyped();
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <label className="flex min-h-9 items-center gap-1.5 text-sm font-semibold">
        <input
          type="radio"
          name={groupId}
          checked={!onlyThese}
          onChange={() => {
            onChange([]);
            onOnlyTheseChange(false);
          }}
        />
        All of New Zealand
      </label>
      <label className="flex min-h-9 items-center gap-1.5 text-sm font-semibold">
        <input
          type="radio"
          name={groupId}
          checked={onlyThese}
          onChange={() => onOnlyTheseChange(true)}
        />
        Only these places
      </label>

      {onlyThese && (
        <>
          <label className="flex min-h-9 items-center gap-1.5 pl-6 text-sm">
            <input
              type="checkbox"
              checked={value.some(isRemote)}
              onChange={(event) => toggleRemote(event.target.checked)}
            />
            {REMOTE_LABEL}
          </label>

          {error && <ErrorNotice message={error.message} />}
          {ISLANDS.map(([island, heading]) => (
            <div key={island} className="flex flex-col">
              <h3 className="m-0 mt-2 text-sm font-semibold text-muted">{heading}</h3>
              {regions
                .filter((region) => region.island === island)
                .map((region) => (
                  <RegionRow
                    key={region.name}
                    region={region}
                    ticked={isTicked(region)}
                    savedTowns={region.towns.filter((town) => isTownTicked(region, town)).length}
                    open={isOpen(region)}
                    isTownTicked={(town) => isTownTicked(region, town)}
                    onTick={(checked) => tickRegion(region, checked)}
                    onToggleOpen={() =>
                      setOpenState({ ...openState, [region.name]: !isOpen(region) })
                    }
                    onToggleTown={(town) => toggleTown(region, town)}
                  />
                ))}
            </div>
          ))}

          <div className="flex flex-col gap-2">
            <span className="label">Your places</span>
            <ul aria-label="Your places" className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {value.map((item) => {
                const label = chipLabel(regions, item);
                return (
                  <li
                    key={item}
                    className="inline-flex items-center gap-1 rounded-md bg-ok-soft py-0.5 pr-0.5 pl-2 text-xs text-ok"
                  >
                    <span>{label}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${label}`}
                      className="grid size-6 cursor-pointer place-items-center rounded border-0 bg-transparent text-sm text-ok hover:bg-white"
                      onClick={() => removeChip(item)}
                    >
                      ×
                    </button>
                  </li>
                );
              })}
            </ul>
            <div className="flex max-w-xl gap-2">
              <label htmlFor={inputId} className="sr-only">
                Type a place
              </label>
              <input
                id={inputId}
                className="input min-w-0 flex-1"
                placeholder="e.g. Tokomaru Bay"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={handleKey}
              />
              <button type="button" className="btn" onClick={addTyped}>
                Add a place
              </button>
            </div>
            {value.length === 0 && (
              <p className="m-0 text-sm font-semibold text-warn">
                Choose at least one place, or choose All of New Zealand.
              </p>
            )}
          </div>
        </>
      )}
    </div>
  );
}
