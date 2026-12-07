import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { decide, type DecisionAction } from "../api/applications";
import {
  getShortlist,
  type Shortlist,
  type ShortlistItem,
  type ShortlistQuery,
} from "../api/pipeline";

// A query key with no filters, sort or page: the Layout badge's query.
function isUnfiltered(key: readonly unknown[]): boolean {
  const query = (key[1] ?? {}) as Record<string, unknown>;
  return Object.values(query).every((value) => value === undefined);
}

// Keeps the previous page on screen while the next one loads.
export const useShortlist = (query: ShortlistQuery = {}) =>
  useQuery({
    queryKey: ["shortlist", query],
    queryFn: () => getShortlist(query),
    placeholderData: keepPreviousData,
  });

export function useDecision() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ item, action }: { item: ShortlistItem; action: DecisionAction }) =>
      decide(item.id, action),
    onSuccess: (_result, { item }) => {
      for (const [key, current] of client.getQueriesData<Shortlist>({ queryKey: ["shortlist"] })) {
        if (!current) continue;
        // A page that held the job loses it and counts one fewer. The unfiltered query is the Layout
        // badge, which counts every shortlisted job, so it counts one fewer even when its page did not hold it.
        if (current.items.some((candidate) => candidate.id === item.id)) {
          client.setQueryData<Shortlist>(key, {
            ...current,
            items: current.items.filter((candidate) => candidate.id !== item.id),
            total: Math.max(0, current.total - 1),
          });
        } else if (isUnfiltered(key)) {
          client.setQueryData<Shortlist>(key, { ...current, total: Math.max(0, current.total - 1) });
        }
      }
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["shortlist"] }),
        client.invalidateQueries({ queryKey: ["pipeline"] }),
      ]),
  });
}
