import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { getActivity, type ActivityQuery } from "../api/activity";

const REFRESH_MS = 60_000;

// Keeps the previous page on screen while the next one loads; the list refreshes every minute.
export const useActivity = (query: ActivityQuery = {}) =>
  useQuery({
    queryKey: ["activity", query],
    queryFn: () => getActivity(query),
    placeholderData: keepPreviousData,
    refetchInterval: REFRESH_MS,
  });
