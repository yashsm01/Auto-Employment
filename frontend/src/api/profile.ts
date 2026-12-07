import type { components } from "../types/api";
import { putJson, request } from "./client";

export type ProfileView = components["schemas"]["ProfileView"];
export type ProfileUpdate = components["schemas"]["ProfileUpdate"];
export type BoardEntry = components["schemas"]["BoardEntry"];
export type SkillEntry = components["schemas"]["SkillEntry"];
export type ResumeChoice = components["schemas"]["ResumeChoice"];
export type PlaceRegion = components["schemas"]["PlaceRegion"];
export type SearchSettingsUpdate = components["schemas"]["SearchSettingsUpdate"];

/** The name shown for a CV; a CV without a file is the example profile. */
export const cvName = (cv: { filename: string | null }) => cv.filename ?? "Example CV";

export const getProfile = () => request<ProfileView>("/profile");
export const saveProfile = (body: ProfileUpdate) => putJson<ProfileView>("/profile", body);
export const getPlaceRegions = () => request<PlaceRegion[]>("/profile/places");
export const saveSearchSettings = (body: SearchSettingsUpdate) =>
  putJson<ProfileView>("/profile/search", body);
export const getResumes = () => request<ResumeChoice[]>("/profile/resumes");
export const chooseResume = (id: string) =>
  request<ProfileView>(`/profile/resumes/${id}/current`, { method: "PUT" });

export function uploadResume(file: File): Promise<ProfileView> {
  const form = new FormData();
  form.append("file", file);
  return request<ProfileView>("/profile/resume", { method: "POST", body: form });
}
