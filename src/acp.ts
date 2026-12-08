// ACP (Agent Client Protocol): JSON-RPC lines on the agent's stdin, answers and updates in its output. Shared by
// every agent that speaks it (docs/design.md §6); an agent's table entry adds only its argv and config options.
// Pure: the caller's client adds jsonrpc "2.0" and its own ids, matches the answers and keeps the running state.
import type { Parsed } from "./agents.ts";
import { num, obj, str, TRUNCATED, type Json } from "./scan.ts";

export interface AcpRequest {
  method: string;
  params: Json;
}

// from pi-projects src/pp-run.ts@ec6494a: mcpServers is only the client's list; the agent's own servers still load.
export const acp = {
  initialize: (): AcpRequest => ({ method: "initialize", params: { protocolVersion: 1, clientCapabilities: {} } }),
  // session/load also opens a conversation of the agent's print mode, and replays it before its answer.
  open: (cwd: string, sessionId?: string): AcpRequest => sessionId
    ? { method: "session/load", params: { cwd, mcpServers: [], sessionId } }
    : { method: "session/new", params: { cwd, mcpServers: [] } },
  setConfig: (sessionId: string, configId: string, value: string): AcpRequest =>
    ({ method: "session/set_config_option", params: { sessionId, configId, value } }),
  // A later prompt supersedes a running one: that one answers end_turn at once (agy 1.5.25, observed).
  prompt: (sessionId: string, text: string): AcpRequest => ({ method: "session/prompt", params: { sessionId, prompt: [{ type: "text", text }] } }),
};

// from pi-projects src/agents.ts@ec6494a (parseAcp). The requests are on stdin, so only answers and updates are
// here. Observed on agy 1.5.25, not a documented contract: session/load replays the conversation before its answer
// (which, like session/new's, has the sessionId), and each prompt answer's usage covers only its own model calls.
// The last prompt answer (stopReason) or error answer decides, unless the agent worked on after it (that answer
// was superseded); the answer is the text after the last tool call, and after the last prompt answer.
export function parseAcp(events: Json[], plainTail: string): Parsed {
  const p: Parsed = { completed: false, error: null, final: "", answer: "", denied: [], usage: null, plainTail };
  let [open, answered] = [false, false];
  for (const e of events) {
    const r = obj(e.result);
    const u = obj(obj(e.params).update);
    if (typeof r.sessionId === "string") [open, p.sessionId] = [true, p.sessionId ?? r.sessionId];
    if (e.error) [p.completed, p.error] = [true, str(obj(e.error).message) ?? "ACP error"];
    const stop = r.stopReason;
    answered ||= typeof stop === "string";
    if (typeof stop === "string") [p.completed, p.error] = [true, stop === "end_turn" ? null : stop === "max_tokens" ? TRUNCATED : `the run ended with reason ${stop}`];
    if (r.usage && typeof r.usage === "object") {
      // outputTokens already includes thoughtTokens (agy: 11132 + 166 = 11298 total, 106 thought). No cost.
      const t = obj(r.usage);
      p.usage ??= { input: 0, output: 0, cost: null };
      p.usage.input += num(t.inputTokens) + num(t.cachedReadTokens) + num(t.cachedWriteTokens);
      p.usage.output += num(t.outputTokens);
    }
    if (!open) continue; // a replay of earlier turns
    const kind = String(u.sessionUpdate);
    if (/^(tool_call|tool_call_update|agent_message_chunk|agent_thought_chunk)$/.test(kind)) [p.completed, p.error] = [false, null];
    if (kind === "tool_call" || kind === "tool_call_update") p.final = "";
    // A thought chunk can come first, so the next prompt's text is told by the answer before it, not by completed.
    if (kind === "agent_message_chunk") [p.final, answered] = [(answered ? "" : p.final) + String(obj(u.content).text ?? ""), false];
  }
  p.final = p.answer = p.final.trim();
  return p;
}
