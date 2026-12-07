import type { components } from "../types/api";
import { request } from "./client";

export type ActivityView = components["schemas"]["ActivityView"];
export type ActivityItem = components["schemas"]["ActivityItem"];
export type ActivitySummary = components["schemas"]["ActivitySummary"];
export type ActivityRange = "today" | "week" | "all";
export type ActivityKind = "emails" | "follow_ups" | "whatsapp" | "replies" | "searches";
export type ActivityStatus =
  | "sent"
  | "delivered"
  | "queued"
  | "draft"
  | "failed"
  | "bounced"
  | "cancelled"
  | "replied"
  | "approved"
  | "skipped"
  | "note"
  | "ok"
  | "error";

export type ActivityQuery = {
  range?: ActivityRange;
  kind?: ActivityKind;
  q?: string;
  status?: string;
  dir?: "asc" | "desc";
  page?: number;
};

export function getActivity(query: ActivityQuery = {}): Promise<ActivityView> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const search = params.toString();
  return request<ActivityView>(`/activity${search ? `?${search}` : ""}`);
}
