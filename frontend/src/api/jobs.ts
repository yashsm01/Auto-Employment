import type { components, operations } from "../types/api";
import { postJson, request } from "./client";

export type JobList = components["schemas"]["JobList"];
export type JobRow = components["schemas"]["JobRow"];
export type ShortlistAnyway = components["schemas"]["ShortlistAnyway"];

type JobsParams = NonNullable<operations["list_jobs_applications_get"]["parameters"]["query"]>;
export type JobStatus = NonNullable<JobsParams["status"]>;

export type JobQuery = {
  status?: JobStatus;
  min_score?: number;
  max_score?: number;
  source?: string;
  town?: string;
  found_within_days?: "7" | "30";
  q?: string;
  sort?: "newest" | "score";
  dir?: "asc" | "desc";
  page?: number;
};

export function getJobs(query: JobQuery): Promise<JobList> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const search = params.toString();
  return request<JobList>(`/applications${search ? `?${search}` : ""}`);
}

export const shortlistAnyway = (id: string) =>
  postJson<ShortlistAnyway>(`/applications/${id}/shortlist`);
