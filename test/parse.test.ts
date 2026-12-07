// Parser rules that no recorded fixture shows yet (docs/agents.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { agents } from "../src/agents.ts";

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
