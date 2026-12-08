// The decide() precedence table (docs/design.md §4, Outcome precedence).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Parsed } from "../src/agents.ts";
import { decide, type Ending } from "../src/outcome.ts";

const p = (x: Partial<Parsed>): Parsed => ({ completed: false, error: null, final: "", answer: "", denied: [], usage: null, plainTail: "", ...x });
const done = p({ completed: true, final: "x" });
const exit0: Ending = { code: 0, signal: null };
const killed: Ending = { stop: "killed", code: null, signal: "SIGTERM" };

test("decide precedence", () => {
  const rows: [string, boolean, Ending, Parsed, string][] = [
    ["spawn error beats everything", true, { spawnError: "E2BIG", code: null, signal: null }, p({ newSession: true }), "spawn_error"],
    ["resume, newSession, completed, no error", true, exit0, { ...done, newSession: true }, "session_lost"],
    ["newSession on a first call is normal", false, exit0, { ...done, newSession: true }, "ok"],
    ["completed without error", false, exit0, done, "ok"],
    ["a finished answer beats a later kill", false, killed, done, "ok"],
    ["a stop beats agy's SIGTERM error", false, killed, p({ completed: true, error: "interrupted" }), "stopped"],
    ["the agent's error", false, { code: 1, signal: null }, p({ completed: true, error: "bad model" }), "agent_error"],
    ["no end event", false, { code: 1, signal: null }, p({ plainTail: "Error: not logged in" }), "no_final_event"],
  ];
  for (const [why, resume, end, parsed, kind] of rows) assert.equal(decide("pi", { resume }, end, parsed), kind, why);
});

test("opencode's final event counts only with exit 0 or an unobserved exit", () => {
  assert.equal(decide("opencode", { resume: false }, exit0, done), "ok");
  assert.equal(decide("opencode", { resume: false }, killed, done), "stopped");
  assert.equal(decide("opencode", { resume: false }, { code: null, signal: "SIGKILL" }, done), "no_final_event");
  assert.equal(decide("claude", { resume: false }, { code: null, signal: "SIGKILL" }, done), "ok");
  const unseen: Ending = { code: null, signal: null };
  assert.equal(decide("opencode", { resume: false }, unseen, done), "ok");
  assert.equal(decide("opencode", { resume: false }, { ...unseen, stop: "killed" }, done), "stopped");
  assert.equal(decide("opencode", { resume: false }, unseen, p({})), "no_final_event");
});
