import type { components } from "../types/api";
import { postJson, request } from "./client";
import type { ProfileView } from "./profile";

export type RunResponse = components["schemas"]["RunResponse"];
export type SearchPlan = components["schemas"]["SearchPlan"];

export const runLeadSearch = () => postJson<RunResponse>("/runs/lead");
export const getSearchPlan = () => request<SearchPlan>("/runs/lead/plan");

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** What saving the search settings reports: what it closed or reopened, with "Saved." first. */
export function savedNote(view: ProfileView): string {
  const parts = ["Saved."];
  const closed = view.closed_outside_areas;
  const reopened = view.reopened;
  if (closed > 0) {
    parts.push(
      `${closed} open ${plural(closed, "job", "jobs")} outside your places ${plural(closed, "was", "were")} closed.`,
    );
  }
  if (reopened > 0) {
    parts.push(`${reopened} ${plural(reopened, "job", "jobs")} reopened by your new shortlist score.`);
  }
  return parts.join(" ");
}

const NO_SOURCES = "No job sources";

/** Turns a run result into a summary, a how-to note, or a problem to show. */
export function describeRun(result: RunResponse): {
  summary?: string;
  info?: string;
  problem?: string;
} {
  if (result.status === "error") return { problem: result.error ?? "The search failed." };
  const output = result.output as { new_jobs?: number; shortlisted?: number; errors?: string[] };
  const errors = output.errors ?? [];
  const noSources = errors.find((error) => error.startsWith(NO_SOURCES));
  if (noSources) return { info: noSources };
  return {
    summary: `Search finished: ${output.new_jobs ?? 0} new jobs, ${output.shortlisted ?? 0} shortlisted.`,
    problem: errors.length ? `Some sources had problems: ${errors.join("; ")}` : undefined,
  };
}
