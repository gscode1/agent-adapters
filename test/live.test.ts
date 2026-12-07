// Live delivery: the stdin codecs of pi and claude, and the ACP request builders (docs/design.md §6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { acp } from "../src/acp.ts";
import { agents, type StdinLive } from "../src/agents.ts";

test("acp request builders", () => {
  assert.deepEqual(acp.initialize(), { method: "initialize", params: { protocolVersion: 1, clientCapabilities: {} } });
  assert.deepEqual(acp.open("/w"), { method: "session/new", params: { cwd: "/w", mcpServers: [] } });
  assert.deepEqual(acp.open("/w", "s1"), { method: "session/load", params: { cwd: "/w", mcpServers: [], sessionId: "s1" } });
  assert.deepEqual(acp.setConfig("s1", "model", "m"), { method: "session/set_config_option", params: { sessionId: "s1", configId: "model", value: "m" } });
  assert.deepEqual(acp.prompt("s1", "hi"), { method: "session/prompt", params: { sessionId: "s1", prompt: [{ type: "text", text: "hi" }] } });
});

const stdin = (a: "pi" | "claude"): StdinLive => {
  const live = agents[a].live;
  assert.ok(live?.kind === "stdin");
  return live;
};

test("stdin codecs: a line round-trips through the agent's echo", () => {
  const pi = stdin("pi");
  const claude = stdin("claude");
  assert.deepEqual(JSON.parse(pi.line("hi")), { type: "prompt", message: "hi", streamingBehavior: "steer" });
  assert.equal(pi.read({ type: "message_end", message: { role: "user", content: "hi" } }), "hi");
  const sent = JSON.parse(claude.line("hi")) as Record<string, unknown>;
  assert.deepEqual(sent, { type: "user", message: { role: "user", content: "hi" } });
  assert.equal(claude.read(sent), "hi");
});

test("stdin codecs: read takes only the user's echo", () => {
  const pi = stdin("pi");
  const claude = stdin("claude");
  assert.equal(pi.read({ type: "message_end", message: { role: "user", content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }] } }), "ab");
  assert.equal(pi.read({ type: "message_end", message: { role: "assistant", content: "x" } }), null);
  assert.equal(pi.read({ type: "message_start", message: { role: "user", content: "x" } }), null);
  assert.equal(claude.read({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "x" }] } }), null);
});

test("stdin codecs: settled", () => {
  const pi = stdin("pi");
  assert.equal(pi.settled({ type: "agent_settled" }), true);
  assert.equal(pi.settled({ type: "response", command: "prompt", success: false, error: "busy" }), true);
  assert.equal(pi.settled({ type: "response", command: "prompt", success: true }), false);
  assert.equal(pi.settled({ type: "agent_end" }), false);
  assert.equal(stdin("claude").settled({ type: "result" }), true);
  assert.equal(stdin("claude").settled({ type: "assistant" }), false);
});
