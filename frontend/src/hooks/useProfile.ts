import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  chooseResume,
  getPlaceRegions,
  getProfile,
  getResumes,
  saveProfile,
  saveSearchSettings,
  uploadResume,
  type ProfileView,
} from "../api/profile";

export const useProfile = () => useQuery({ queryKey: ["profile"], queryFn: getProfile });

export const usePlaceRegions = () =>
  useQuery({ queryKey: ["place-regions"], queryFn: getPlaceRegions, staleTime: Infinity });

export const useResumes = () => useQuery({ queryKey: ["resumes"], queryFn: getResumes });

export function useSaveProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: saveProfile,
    onSuccess: (saved: ProfileView) => client.setQueryData(["profile"], saved),
  });
}

export function useSaveSearchSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: saveSearchSettings,
    onSuccess: () =>
      Promise.all(
        ["profile", "search-plan", "pipeline", "shortlist", "jobs"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      ),
  });
}

export function useUploadResume() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: uploadResume,
    onSuccess: async (saved: ProfileView) => {
      client.setQueryData(["profile"], saved);
      // The first real resume removes the example jobs.
      await Promise.all([
        client.invalidateQueries({ queryKey: ["pipeline"] }),
        client.invalidateQueries({ queryKey: ["shortlist"] }),
        client.invalidateQueries({ queryKey: ["resumes"] }),
      ]);
    },
  });
}

export function useChooseResume() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: chooseResume,
    onSuccess: (saved: ProfileView) => {
      client.setQueryData(["profile"], saved);
      // Not awaited: the form must reload as soon as the switch lands.
      void client.invalidateQueries({ queryKey: ["resumes"] });
    },
  });
}
