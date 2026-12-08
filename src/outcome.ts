// The outcome of one run from what the caller's spawn loop saw and what the stream said (docs/design.md §4,
// Outcome precedence). A kind only: each consumer words its own message.
// from potok src/agent.ts@df369e7 (decide)
import { agents, type AgentName, type Parsed } from "./agents.ts";

// code and signal both null: the exit was not observed.
export interface Ending {
  spawnError?: string;
  stop?: string; // the caller's own label: "killed", "timeout", "idle_timeout", ...
  code: number | null;
  signal: string | null;
}

export type OutcomeKind = "ok" | "spawn_error" | "session_lost" | "stopped" | "agent_error" | "no_final_event";

export function decide(agent: AgentName, o: { resume: boolean }, end: Ending, p: Parsed): OutcomeKind {
  if (end.spawnError !== undefined) return "spawn_error";
  // pi answers normally from an empty session, so this comes before ok.
  if (o.resume && p.newSession) return "session_lost";
  // A finished answer stands even when a kill or the deadline came after it, unless the agent may still be working.
  // An exit nobody observed (the caller's wrapper died) is not a failed one; with a stop, the agent may have been cut off.
  const clean = end.code === 0 || (end.code === null && end.signal === null && !end.stop);
  if (p.completed && !p.error && (!agents[agent].caps.cleanExit || clean)) return "ok";
  // Beats the error text agy and codex print on SIGTERM.
  if (end.stop) return "stopped";
  if (p.error) return "agent_error";
  return "no_final_event";
}
