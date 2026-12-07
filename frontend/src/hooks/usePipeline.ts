import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { getPipeline } from "../api/pipeline";
import { getSearchPlan, runLeadSearch } from "../api/runs";

export const usePipeline = () => useQuery({ queryKey: ["pipeline"], queryFn: getPipeline });

/** Read fresh each time the search check opens, so it shows the settings as they are now. */
export const useSearchPlan = () =>
  useQuery({ queryKey: ["search-plan"], queryFn: getSearchPlan, staleTime: 0 });

export function useRunSearch() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: runLeadSearch,
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ["pipeline"] }),
        client.invalidateQueries({ queryKey: ["shortlist"] }),
      ]),
  });
}
