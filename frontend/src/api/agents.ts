import type { components } from "../types/api";
import { request } from "./client";

export type AgentsView = components["schemas"]["AgentsView"];
export type AgentCard = components["schemas"]["AgentCard"];
export type AgentRun = components["schemas"]["AgentRun"];
export type AgentStep = components["schemas"]["AgentStep"];
export type StepPlan = components["schemas"]["StepPlan"];
export type Timetable = components["schemas"]["Timetable"];

export const getAgents = () => request<AgentsView>("/agents");
