import { useState, type FormEvent, type ReactNode } from "react";

import type { EmployerQuery, NearbyEmployer, SavedEmployer } from "../api/employers";
import { PageHeader } from "../components/PageHeader";
import EmployerContacts, { OpeningHours, RatingLine, webUrl } from "../components/EmployerContacts";
import DataTable, { type Column } from "../components/list/DataTable";
import FilterBar, { type FilterDef } from "../components/list/FilterBar";
import Pager from "../components/list/Pager";
import { ErrorNotice } from "../components/Notice";
import {
  useEmployerSearch,
  useRefreshContacts,
  useRemoveEmployer,
  useSaveEmployer,
  useSavedEmployers,
} from "../hooks/useEmployers";
import { pick, useListParams, type ListParams } from "../hooks/useListParams";

const nzDate = new Intl.DateTimeFormat("en-NZ", {
  day: "numeric",
  month: "numeric",
  timeZone: "Pacific/Auckland",
});
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** A New Zealand day and month such as "2 Dec", with no leading zero on the day. */
function dayMonth(value: string): string {
  const parts = Object.fromEntries(nzDate.formatToParts(new Date(value)).map((p) => [p.type, p.value]));
  return `${Number(parts.day)} ${MONTHS[Number(parts.month) - 1]}`;
}

const SORT_KEYS = ["name", "place", "checked", "saved"] as const;
const DIRS = ["asc", "desc"] as const;
const WEBSITE = ["yes", "no"] as const;
const CONTACT = ["email", "phone_only", "none_found", "not_looked_up"] as const;
const EMAILED = ["no", "emailed", "replied", "do_not_contact"] as const;

const FILTERS = [
  { name: "place", label: "Place" },
  { name: "found_by", label: "Found by" },
  { name: "website", label: "Website" },
  { name: "contact", label: "Contact" },
  { name: "emailed", label: "Emailed" },
] as const;

const CONTACT_LABELS: Record<SavedEmployer["contact_state"], string> = {
  email: "Email found",
  phone_only: "Phone only",
  none_found: "None found",
  not_looked_up: "Not looked up",
};

const SEARCH_MAX_LENGTH = 100;

/**
 * The sort the table shows and the API gets. Name A to Z unless the address says otherwise; a sort
 * without a direction uses that column's default (checked is newest first).
 */
function sortFrom(params: ListParams): { key: (typeof SORT_KEYS)[number]; dir: "asc" | "desc" } {
  const key = pick(params.value("sort"), SORT_KEYS) ?? "name";
  const dir = pick(params.value("dir"), DIRS) ?? (key === "checked" ? "desc" : "asc");
  return { key, dir };
}

/** The saved-list request for the address. Values the API does not know are left out. */
function savedQuery(params: ListParams): EmployerQuery {
  const sort = sortFrom(params);
  // A hand-edited address can hold a longer search than the server accepts, so keep its start.
  const q = params.value("q").slice(0, SEARCH_MAX_LENGTH).trim();
  return {
    q: q || undefined,
    place: params.value("place") || undefined,
    found_by: params.value("found_by") || undefined,
    website: pick(params.value("website"), WEBSITE),
    contact: pick(params.value("contact"), CONTACT),
    emailed: pick(params.value("emailed"), EMAILED),
    sort: sort.key,
    dir: sort.dir,
    page: params.page > 1 ? params.page : undefined,
  };
}

function outreachText(employer: SavedEmployer): { text: string; tone: string } {
  if (employer.outreach_status === "emailed") {
    return {
      text: employer.outreach_at ? `Emailed ${dayMonth(employer.outreach_at)}` : "Emailed",
      tone: "text-muted",
    };
  }
  if (employer.outreach_status === "replied") return { text: "Replied", tone: "text-ok" };
  if (employer.outreach_status === "blocked") return { text: "Do not contact", tone: "text-bad" };
  return { text: "No", tone: "text-muted" };
}

function Tab({ selected, onSelect, children }: { selected: boolean; onSelect: () => void; children: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      className={selected ? "btn btn-primary" : "btn"}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}

export default function Employers() {
  const params = useListParams();
  const query = savedQuery(params);
  const savedList = useSavedEmployers(query);
  const search = useEmployerSearch();
  const saveMutation = useSaveEmployer();
  const removeMutation = useRemoveEmployer();
  const refreshMutation = useRefreshContacts();
  // The search form and its results live here, above the tabs, so switching tabs keeps them.
  const [business, setBusiness] = useState("");
  const [town, setTown] = useState("");
  const [savedNow, setSavedNow] = useState<Set<string>>(new Set());
  // The saved list does not carry the notes of a lookup, so the page keeps them from the lookup result.
  const [lookupNotes, setLookupNotes] = useState<Record<string, string[]>>({});
  // Each row's lookup is tracked by id, so overlapping lookups each keep their own busy state and notes.
  const [refreshing, setRefreshing] = useState<Set<string>>(new Set());
  const [lookupError, setLookupError] = useState<Error | null>(null);

  const tab = params.value("tab") === "search" ? "search" : "saved";
  const saved = savedList.data;
  const results = search.data;
  const searchesLeft = results?.searches_left ?? saved?.searches_left;
  const savedLabel = saved
    ? `Saved employers · ${saved.total}`
    : savedList.isError
      ? "Saved employers"
      : "Saved employers · Loading…";
  const updating = savedList.isPlaceholderData;
  const filterValues = Object.fromEntries(
    FILTERS.map((filter) => [filter.name, query[filter.name] ?? ""]),
  );
  const hasFilters = Boolean(query.q) || Object.values(filterValues).some(Boolean);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (business.trim() && town.trim()) {
      search.mutate({ business: business.trim(), town: town.trim() });
    }
  };

  const save = (place: NearbyEmployer) =>
    saveMutation.mutate(
      { place, foundBy: results?.query ?? "" },
      { onSuccess: () => setSavedNow((current) => new Set(current).add(place.place_id)) },
    );

  const lookUp = (id: string) => {
    setLookupError(null);
    setRefreshing((current) => new Set(current).add(id));
    refreshMutation
      .mutateAsync(id)
      .then((contacts) =>
        setLookupNotes((current) => ({ ...current, [id]: contacts.notes ?? [] })),
      )
      .catch((error: Error) => setLookupError(error))
      .finally(() =>
        setRefreshing((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        }),
      );
  };

  const remove = (employer: SavedEmployer) => {
    // Removing the only row on a later page would leave that page empty, so step back a page.
    const stepBack = saved?.items.length === 1 && params.page > 1;
    removeMutation.mutate(employer.id, {
      onSuccess: () => {
        if (stepBack) params.goToPage(params.page - 1);
      },
    });
  };

  const problem =
    search.error ?? saveMutation.error ?? lookupError ?? removeMutation.error ?? savedList.error;

  const searchTab = (
    <>
      <form className="card flex flex-wrap items-end gap-3" onSubmit={submit}>
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <label className="label" htmlFor="business">
            Type of business
          </label>
          <input
            id="business"
            className="input"
            placeholder="e.g. software company"
            value={business}
            onChange={(event) => setBusiness(event.target.value)}
          />
        </div>
        <div className="flex min-w-48 flex-1 flex-col gap-1.5">
          <label className="label" htmlFor="town">
            Town or region
          </label>
          <input
            id="town"
            className="input"
            placeholder="e.g. Timaru"
            value={town}
            onChange={(event) => setTown(event.target.value)}
          />
        </div>
        <button type="submit" className="btn btn-primary" disabled={search.isPending}>
          {search.isPending ? "Searching…" : "Search Google Maps"}
        </button>
      </form>

      {searchesLeft !== undefined && (
        <span className="text-[13px] text-muted">{searchesLeft} searches left today</span>
      )}

      {results && (
        <section aria-label="Search results" className="flex flex-col gap-3">
          <span className="text-[13px] text-muted">{results.results.length} found</span>
          <DataTable<NearbyEmployer>
            label="Google Maps results"
            rows={results.results}
            rowKey={(place) => place.place_id}
            empty={<p className="card m-0 text-muted">No businesses found. Try a broader search.</p>}
            columns={[
              {
                key: "name",
                header: "Employer",
                cell: (place) => {
                  const mapUrl = webUrl(place.map_url);
                  return (
                    <div className="flex min-w-0 flex-col gap-1">
                      <b>{place.name}</b>
                      {mapUrl && (
                        <a className="text-brand-dark" href={mapUrl} target="_blank" rel="noopener noreferrer">
                          Map
                        </a>
                      )}
                      {place.hours && place.hours.length > 0 && <OpeningHours hours={place.hours} />}
                    </div>
                  );
                },
              },
              {
                key: "address",
                header: "Address",
                cell: (place) => (
                  <div className="flex flex-col gap-0.5">
                    {place.address && <span>{place.address}</span>}
                    {place.phone && <span className="text-muted">{place.phone}</span>}
                  </div>
                ),
              },
              { key: "type", header: "Type", cell: (place) => place.business_type ?? "" },
              {
                key: "rating",
                header: "Rating",
                cell: (place) =>
                  place.rating != null ? (
                    <RatingLine rating={place.rating} count={place.rating_count} />
                  ) : (
                    ""
                  ),
              },
              {
                key: "website",
                header: "Website",
                cell: (place) => {
                  const website = webUrl(place.website);
                  return website ? (
                    <a className="text-brand-dark" href={website} target="_blank" rel="noopener noreferrer">
                      Website
                    </a>
                  ) : (
                    "No"
                  );
                },
              },
              {
                key: "save",
                header: "",
                cell: (place) => {
                  if (place.saved || savedNow.has(place.place_id)) {
                    return (
                      <button type="button" className="btn" disabled>
                        Saved
                      </button>
                    );
                  }
                  const busy =
                    saveMutation.isPending && saveMutation.variables?.place.place_id === place.place_id;
                  return (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busy}
                      aria-label={`Save ${place.name}`}
                      onClick={() => save(place)}
                    >
                      Save
                    </button>
                  );
                },
              },
            ]}
          />
        </section>
      )}
    </>
  );

  const filterDefs: FilterDef[] = FILTERS.map((filter) => ({
    name: filter.name,
    label: filter.label,
    options: saved?.options[filter.name] ?? [],
  }));

  const columns: Column<SavedEmployer>[] = [
    { key: "name", header: "Employer", sortKey: "name", defaultDir: "asc", cell: (e) => <b>{e.name}</b> },
    { key: "place", header: "Place", sortKey: "place", defaultDir: "asc", cell: (e) => e.place },
    { key: "found_by", header: "Found by", cell: (e) => e.found_by || "Not recorded" },
    { key: "website", header: "Website", cell: (e) => (e.website ? "Yes" : "No") },
    { key: "contact", header: "Contact", cell: (e) => CONTACT_LABELS[e.contact_state] },
    {
      key: "emailed",
      header: "Emailed",
      cell: (e) => {
        const outreach = outreachText(e);
        return <span className={`font-semibold ${outreach.tone}`}>{outreach.text}</span>;
      },
    },
    {
      key: "checked",
      header: "Checked",
      sortKey: "checked",
      defaultDir: "desc",
      cell: (e) => (e.last_checked ? dayMonth(e.last_checked) : "Never"),
    },
    {
      key: "remove",
      header: "",
      cell: (e) => (
        <button
          type="button"
          className="btn"
          disabled={removeMutation.isPending}
          aria-label={`Remove ${e.name}`}
          onClick={() => remove(e)}
        >
          Remove
        </button>
      ),
    },
  ];

  const savedDetail = (employer: SavedEmployer) => {
    const website = webUrl(employer.website);
    const mapUrl = webUrl(employer.map_url);
    return (
      <div className="flex flex-col gap-2 text-sm">
        {employer.address && <span className="text-muted">{employer.address}</span>}
        {employer.phone && <span className="text-muted">{employer.phone}</span>}
        <div className="flex flex-wrap gap-4 font-semibold">
          {mapUrl && (
            <a className="text-brand-dark" href={mapUrl} target="_blank" rel="noopener noreferrer">
              Map
            </a>
          )}
          {website && (
            <a className="text-brand-dark" href={website} target="_blank" rel="noopener noreferrer">
              Website
            </a>
          )}
        </div>
        <EmployerContacts
          contacts={{
            ...employer.contacts,
            notes: lookupNotes[employer.id] ?? employer.contacts?.notes ?? [],
          }}
          onRefresh={() => lookUp(employer.id)}
          busy={refreshing.has(employer.id)}
        />
      </div>
    );
  };

  let emptyNote: ReactNode = null;
  if (saved && saved.total === 0) {
    emptyNote = hasFilters ? (
      <p className="m-0 text-sm text-muted">No employers match these filters</p>
    ) : (
      <p className="m-0 text-sm text-muted">
        No employers saved yet. Search Google Maps, or run a job search to add some automatically.
      </p>
    );
  }

  const savedTab = (
    <>
      {savedList.isPending && <p className="m-0 text-sm text-muted">Loading…</p>}
      {saved && (
        <>
          <FilterBar
            searchLabel="Search name or address"
            search={query.q ?? ""}
            onSearch={(q) => params.update({ q })}
            filters={filterDefs}
            values={filterValues}
            onFilter={(name, value) => params.update({ [name]: value })}
            total={saved.total}
            updating={updating}
            onClear={() => params.clear(["tab"])}
          />
          <DataTable<SavedEmployer>
            label="Saved employers"
            rows={saved.items}
            rowKey={(employer) => employer.id}
            rowName={(employer) => employer.name}
            columns={columns}
            sort={sortFrom(params)}
            onSort={params.sortBy}
            detail={savedDetail}
            updating={updating}
            empty={emptyNote}
          />
          <Pager
            page={params.page}
            pageSize={saved.page_size}
            total={saved.total}
            shown={saved.items.length}
            onPage={params.goToPage}
          />
        </>
      )}
    </>
  );

  return (
    <>
      <PageHeader
        title="Nearby employers"
        description="Google Maps lists businesses, not jobs. Saved employers have their websites checked for open jobs on every search. Searches also add employers for your towns automatically."
      />

      {problem && <ErrorNotice message={problem.message} />}

      <div role="tablist" aria-label="Employers" className="flex flex-wrap gap-2">
        <Tab selected={tab === "saved"} onSelect={() => params.update({ tab: "" })}>
          {savedLabel}
        </Tab>
        <Tab selected={tab === "search"} onSelect={() => params.update({ tab: "search" })}>
          Search Google Maps
        </Tab>
      </div>

      {tab === "search" ? searchTab : savedTab}
    </>
  );
}
