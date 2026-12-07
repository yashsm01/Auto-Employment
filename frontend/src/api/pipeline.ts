import type { components } from "../types/api";
import { request } from "./client";

export type Pipeline = components["schemas"]["Pipeline"];
export type BoardCard = components["schemas"]["BoardCard"];
export type Shortlist = components["schemas"]["Shortlist"];
export type ShortlistItem = components["schemas"]["ShortlistItem"];

export type ShortlistQuery = {
  q?: string;
  place?: string;
  source?: string;
  min_score?: number;
  max_score?: number;
  sort?: "score" | "found";
  dir?: "asc" | "desc";
  page?: number;
};

export type ApplicationDetail = components["schemas"]["ApplicationDetail"];

export const getApplication = (id: string) => request<ApplicationDetail>(`/applications/${id}`);
export const getPipeline = () => request<Pipeline>("/pipeline");
export function getShortlist(query: ShortlistQuery = {}): Promise<Shortlist> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const search = params.toString();
  return request<Shortlist>(`/shortlist${search ? `?${search}` : ""}`);
}
