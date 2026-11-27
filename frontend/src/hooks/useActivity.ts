import { useQuery } from "@tanstack/react-query";

import { getActivity, type ActivityKind, type ActivityRange } from "../api/activity";

const REFRESH_MS = 60_000;

export const useActivity = (range: ActivityRange, kind: ActivityKind) =>
  useQuery({
    queryKey: ["activity", range, kind],
    queryFn: () => getActivity(range, kind),
    refetchInterval: REFRESH_MS,
  });
