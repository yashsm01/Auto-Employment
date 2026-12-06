import { describe, expect, it } from "vitest";

import type { AgentCard, AgentRun, AgentsView } from "../api/agents";
import { refreshEvery } from "./useAgents";

function run(status: AgentRun["status"]): AgentRun {
  return {
    id: "00000000-0000-0000-0000-000000000001",
    status,
    started_at: "2026-12-06T01:00:00Z",
    finished_at: null,
    summary: null,
    error: null,
    job: null,
    resumed: false,
    steps: [],
  };
}

function card(name: AgentCard["name"], latest_run: AgentRun | null): AgentCard {
  return { name, label: name, steps: [], latest_run };
}

function view(...cards: AgentCard[]): AgentsView {
  return { timetable: { search_hour: 7, scheduler_on: true }, agents: cards };
}

describe("refreshEvery", () => {
  it("refreshes fast only while a run is running", () => {
    expect(refreshEvery(undefined)).toBe(30000);
    expect(refreshEvery(view(card("lead", run("ok")), card("resume", null)))).toBe(30000);
    expect(refreshEvery(view(card("lead", run("running"))))).toBe(2000);
  });
});
