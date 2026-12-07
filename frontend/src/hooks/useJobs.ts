import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { getJobs, type JobQuery, shortlistAnyway } from "../api/jobs";

export const useJobs = (query: JobQuery) =>
  useQuery({
    queryKey: ["jobs", query],
    queryFn: () => getJobs(query),
    placeholderData: keepPreviousData,
  });

export function useShortlistAnyway() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: shortlistAnyway,
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["jobs"] }),
        client.invalidateQueries({ queryKey: ["shortlist"] }),
        client.invalidateQueries({ queryKey: ["pipeline"] }),
      ]),
  });
}
