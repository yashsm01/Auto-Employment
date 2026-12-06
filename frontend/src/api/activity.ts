import type { components } from "../types/api";
import { request } from "./client";

export type ActivityView = components["schemas"]["ActivityView"];
export type ActivityItem = components["schemas"]["ActivityItem"];
export type ActivitySummary = components["schemas"]["ActivitySummary"];
export type ActivityRange = "today" | "week" | "all";
export type ActivityKind = "all" | "emails" | "follow_ups" | "whatsapp" | "replies" | "searches";

export const getActivity = (range: ActivityRange, kind: ActivityKind) =>
  request<ActivityView>(`/activity?range=${range}&kind=${kind}`);
