import { useQuery } from "@tanstack/react-query";

import { type AgentsView, getAgents } from "../api/agents";

const RUNNING_MS = 2000;
const IDLE_MS = 30000;

/** Check again quickly while any agent is running, and slowly otherwise. */
export function refreshEvery(view: AgentsView | undefined): number {
  const running = view?.agents.some((card) => card.latest_run?.status === "running");
  return running ? RUNNING_MS : IDLE_MS;
}

export const useAgents = () =>
  useQuery({
    queryKey: ["agents"],
    queryFn: getAgents,
    refetchInterval: (query) => refreshEvery(query.state.data),
  });
