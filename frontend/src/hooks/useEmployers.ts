import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  listEmployers,
  type EmployerQuery,
  refreshContacts,
  removeEmployer,
  saveEmployer,
  searchEmployers,
  type NearbyEmployer,
  type SavedEmployers,
} from "../api/employers";

// Keeps the previous page on screen while the next one loads.
export const useSavedEmployers = (query: EmployerQuery) =>
  useQuery({
    queryKey: ["employers", query],
    queryFn: () => listEmployers(query),
    placeholderData: keepPreviousData,
  });

export const useEmployerSearch = () =>
  useMutation({
    mutationFn: ({ business, town }: { business: string; town: string }) =>
      searchEmployers(business, town),
  });

export function useSaveEmployer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ place, foundBy }: { place: NearbyEmployer; foundBy: string }) =>
      saveEmployer(place, foundBy),
    onSettled: () => client.invalidateQueries({ queryKey: ["employers"] }),
  });
}

export function useRefreshContacts() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => refreshContacts(id),
    onSuccess: (contacts, id) =>
      client.setQueriesData<SavedEmployers>({ queryKey: ["employers"] }, (current) =>
        current
          ? {
              ...current,
              items: current.items.map((employer) =>
                employer.id === id ? { ...employer, contacts } : employer,
              ),
            }
          : current,
      ),
    onSettled: () => client.invalidateQueries({ queryKey: ["employers"] }),
  });
}

export function useRemoveEmployer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => removeEmployer(id),
    onSettled: () => client.invalidateQueries({ queryKey: ["employers"] }),
  });
}
