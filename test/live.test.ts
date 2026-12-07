// Live delivery: the stdin codecs of pi and claude, and the ACP request builders (docs/design.md §6).
import { test } from "node:test";
import assert from "node:assert/strict";
import { acp } from "../src/acp.ts";

test("acp request builders", () => {
  assert.deepEqual(acp.initialize(), { method: "initialize", params: { protocolVersion: 1, clientCapabilities: {} } });
  assert.deepEqual(acp.open("/w"), { method: "session/new", params: { cwd: "/w", mcpServers: [] } });
  assert.deepEqual(acp.open("/w", "s1"), { method: "session/load", params: { cwd: "/w", mcpServers: [], sessionId: "s1" } });
  assert.deepEqual(acp.setConfig("s1", "model", "m"), { method: "session/set_config_option", params: { sessionId: "s1", configId: "model", value: "m" } });
  assert.deepEqual(acp.prompt("s1", "hi"), { method: "session/prompt", params: { sessionId: "s1", prompt: [{ type: "text", text: "hi" }] } });
});
