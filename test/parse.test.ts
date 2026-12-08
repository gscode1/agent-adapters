// Parser rules that no recorded fixture shows yet (docs/agents.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { agents } from "../src/agents.ts";
import { decide } from "../src/outcome.ts";

const lines = (...l: unknown[]) => l.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n");

test("pi: the missing-session warning, coloured or not, sets newSession; a JSON line does not", () => {
  const end = { type: "agent_end" };
  assert.equal(agents.pi.parse(lines("\x1b[33mWarning: No project session found with id 'S'; creating a new session with that id.\x1b[0m", end)).newSession, true);
  assert.equal(agents.pi.parse(lines({ type: "x", text: "Warning: No project session found with id 'S'" }, end)).newSession, false);
});

test("pi: a refused rpc prompt is a finished run with an error", () => {
  const p = agents.pi.parse(lines({ type: "response", command: "prompt", success: false, error: "No model" }));
  assert.deepEqual([p.completed, p.error], [true, "No model"]);
});

test("claude: a subtype error names the subtype; a schema give-up sets schemaFailed", () => {
  const p = agents.claude.parse(lines({ type: "result", subtype: "error_max_structured_output_retries", is_error: true, errors: ["no valid output"] }));
  assert.deepEqual([p.error, p.schemaFailed], ["error_max_structured_output_retries: no valid output", true]);
});

test("codex: turn.completed clears a retry error", () => {
  const p = agents.codex.parse(lines({ type: "error", message: "Reconnecting... 1/5" }, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 2 } }));
  assert.deepEqual([p.completed, p.error, p.usage], [true, null, { input: 1, output: 2, cost: null }]);
});

test("opencode: length is an error, a tool-calls step is not the end", () => {
  const step = (reason: string) => ({ type: "step_finish", sessionID: "ses_1", part: { reason, tokens: { input: 1, output: 1 }, cost: 0 } });
  assert.deepEqual([agents.opencode.parse(lines(step("length"))).completed, agents.opencode.parse(lines(step("length"))).error], [true, "response truncated: output token limit reached"]);
  assert.deepEqual([agents.opencode.parse(lines(step("tool-calls"))).completed, agents.opencode.parse(lines(step("tool-calls"))).error], [false, null]);
  assert.equal(agents.opencode.parse(lines(step("stop"))).usage?.cost, 0);
});

test("plainTail keeps the last five non-JSON lines", () => {
  assert.equal(agents.codex.parse(lines("a", "{torn", "b", "c", "  d  ", "", "e", "f")).plainTail, "b | c | d | e | f");
});

test("acp: an error answer ends the run with its message; max_tokens is truncated", () => {
  const opened = { jsonrpc: "2.0", id: 2, result: { sessionId: "s1" } };
  const refused = agents.agy.parse(lines(opened, { jsonrpc: "2.0", id: 3, error: { code: -32602, message: "invalid value for thought_level" } }));
  assert.deepEqual([refused.completed, refused.error, refused.sessionId], [true, "invalid value for thought_level", "s1"]);
  const cut = agents.agy.parse(lines(opened, { jsonrpc: "2.0", id: 4, result: { stopReason: "max_tokens", usage: { inputTokens: 1, outputTokens: 2 } } }));
  assert.deepEqual([cut.completed, cut.error, cut.usage], [true, "response truncated: output token limit reached", { input: 1, output: 2, cost: null }]);
});

test("acp: output after a superseded prompt's answer un-completes, and that answer's usage stays", () => {
  const steer = readFileSync(join(import.meta.dirname, "..", "fixtures", "agy", "acp-steer.jsonl"), "utf8").trimEnd().split("\n");
  const p = agents.agy.parse(steer.slice(0, -2).join("\n"));
  assert.deepEqual([p.completed, p.error, p.usage], [false, null, { input: 11132, output: 166, cost: null }]);
});

test("pi toolSeen: a tool execution, a tool message (also in messages[]), tool results, a tool-call delta; latched", () => {
  const seen = (...e: unknown[]) => agents.pi.parse(lines(...e)).toolSeen;
  assert.equal(seen({ type: "tool_execution_start" }, { type: "agent_end" }), true);
  assert.equal(seen({ type: "message_end", message: { role: "assistant", content: [{ type: "toolCall" }] } }), true);
  assert.equal(seen({ type: "agent_end", messages: [{ role: "user" }, { role: "toolResult" }] }), true);
  assert.equal(seen({ type: "turn_end", toolResults: [{}] }), true);
  assert.equal(seen({ type: "message_update", assistantMessageEvent: { type: "toolcall_delta" } }), true);
  assert.equal(seen({ type: "turn_end", toolResults: [], message: { role: "assistant", stopReason: "stop" } }), false);
});

test("fold: push returns the event, null for plain, blank and torn lines; a snapshot is not changed by later lines", () => {
  const f = agents.pi.fold();
  assert.deepEqual([f.push('{"type":"session","id":"S"}'), f.push("plain"), f.push(""), f.push('{"type":"mess')], [{ type: "session", id: "S" }, null, null, null]);
  const before = f.parsed();
  assert.deepEqual([before.sessionId, before.plainTail, before.tornLine, before.usage], ["S", "plain", true, null]);
  f.push(JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "hi" }], usage: { input: 1 } } }));
  assert.deepEqual([before.final, before.usage, f.parsed().final, f.parsed().usage], ["", null, "hi", { input: 1, output: 0, cost: null }]);
  const after = f.parsed();
  f.push(JSON.stringify({ type: "message_end", message: { role: "assistant", usage: { input: 2 } } }));
  assert.deepEqual([after.usage?.input, f.parsed().usage?.input], [1, 3]);
});

test("claude: a run without a result answers with its last assistant text; a result replaces it", () => {
  const said = (text: string) => ({ type: "assistant", message: { content: [{ type: "text", text }, { type: "tool_use" }] } });
  const killed = agents.claude.parse(lines(said("first"), said("second"), said("  ")));
  assert.deepEqual([killed.completed, killed.final, killed.answer, killed.toolSeen], [false, "second", "second", true]);
  assert.equal(agents.claude.parse(lines(said("second"), { type: "result", result: "done" })).final, "done");
});

test("acp: each prompt's answer starts fresh, also after a thought chunk (a steer)", () => {
  const opened = { jsonrpc: "2.0", id: 2, result: { sessionId: "s1" } };
  const say = (text: string) => ({ jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { text } } } });
  const think = { jsonrpc: "2.0", method: "session/update", params: { update: { sessionUpdate: "agent_thought_chunk", content: { text: "hm" } } } };
  const end = (id: number) => ({ jsonrpc: "2.0", id, result: { stopReason: "end_turn" } });
  assert.equal(agents.agy.parse(lines(opened, say("A"), end(3), say("B"), end(4))).final, "B");
  const steer = agents.agy.parse(lines(opened, say("Let me think."), end(3), think, say("BANA"), say("NA"), end(4)));
  assert.deepEqual([steer.completed, steer.final], [true, "BANANA"]);
});

test("an empty error message is still an error", () => {
  const exit0 = { code: 0, signal: null };
  const runs = [
    ["pi", { type: "response", command: "prompt", success: false, error: "" }],
    ["pi", { type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "" } }, { type: "agent_end" }],
    ["codex", { type: "turn.failed", error: { message: "" } }],
    ["codex", { type: "error", message: "" }, { type: "turn.failed", error: {} }],
    ["opencode", { type: "error", error: { message: "" } }],
  ] as const;
  for (const [agent, ...events] of runs) {
    const p = agents[agent].parse(lines(...events));
    assert.equal(decide(agent, { resume: false }, exit0, p), "agent_error", JSON.stringify(events));
    assert.ok(p.error, JSON.stringify(events));
  }
});
