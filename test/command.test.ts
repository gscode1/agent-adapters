// Golden command() output per agent: first call, resume, model, schema, args, env (docs/design.md §7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { agents, type AgentName, type CallOptions } from "../src/agents.ts";

const first: CallOptions = { sessionId: "S", resume: false, prompt: "hi" };
const full: CallOptions = { sessionId: "S", resume: true, model: "M", schema: "{}", args: ["--policy", "p"], env: { POLICY: "1" }, prompt: "/go" };
const argv = (a: AgentName, o: CallOptions) => agents[a].command(o).args;

test("pi", () => {
  assert.deepEqual(agents.pi.command(first), { bin: "pi", args: ["-p", "--mode", "json", "--session-id", "S"], env: {}, stdin: "hi" });
  assert.deepEqual(agents.pi.command(full), {
    bin: "pi", args: ["-p", "--mode", "json", "--policy", "p", "--model", "M", "--session-id", "S"], env: { POLICY: "1" }, stdin: " /go",
  });
});

test("claude", () => {
  assert.deepEqual(agents.claude.command(first), {
    bin: "claude", args: ["-p", "--output-format", "stream-json", "--verbose", "--session-id", "S"], env: {}, stdin: "hi",
  });
  assert.deepEqual(agents.claude.command(full), {
    bin: "claude",
    args: ["-p", "--output-format", "stream-json", "--verbose", "--policy", "p", "--model", "M", "--json-schema", "{}", "--resume", "S"],
    env: { POLICY: "1" }, stdin: " /go",
  });
});

test("codex: resume takes the thread id, a model drops the caller's -m", () => {
  assert.deepEqual(agents.codex.command({ ...first, sessionId: "" }), { bin: "codex", args: ["exec", "--json", "-"], env: {}, stdin: "hi" });
  assert.deepEqual(agents.codex.command(full), {
    bin: "codex", args: ["exec", "resume", "--json", "--policy", "p", "-m", "M", "S", "-"], env: { POLICY: "1" }, stdin: "/go",
  });
  const args = ["-m", "x", "--model=y", "--model", "z", "-c", "k=v"];
  assert.deepEqual(argv("codex", { ...first, args, model: "M" }), ["exec", "--json", "-c", "k=v", "-m", "M", "-"]);
  assert.deepEqual(argv("codex", { ...first, args }), ["exec", "--json", ...args, "-"]);
});

test("agy: the prompt is one stream-json line, -p= last", () => {
  assert.deepEqual(agents.agy.command({ ...first, sessionId: "" }), {
    bin: "agy", args: ["--input-format", "stream-json", "--output-format", "stream-json", "-p="], env: {},
    stdin: '{"event":"user","message":{"role":"user","content":"hi"}}\n',
  });
  assert.deepEqual(argv("agy", full), ["--input-format", "stream-json", "--output-format", "stream-json", "--policy", "p", "--model", "M", "--conversation", "S", "-p="]);
});

test("opencode: a resume forks, the file watcher is off, the caller's env wins", () => {
  assert.deepEqual(agents.opencode.command({ ...first, sessionId: "" }), {
    bin: "opencode", args: ["run", "--standalone", "--format", "json"], env: { OPENCODE_DISABLE_FILEWATCHER: "1" }, stdin: "hi",
  });
  assert.deepEqual(agents.opencode.command({ ...full, env: { OPENCODE_DISABLE_FILEWATCHER: "0" } }), {
    bin: "opencode", args: ["run", "--standalone", "--format", "json", "--policy", "p", "-m", "M", "--session", "S", "--fork"],
    env: { OPENCODE_DISABLE_FILEWATCHER: "0" }, stdin: " /go",
  });
});

test("only claude takes the schema, and only codex reports a session total", () => {
  for (const a of ["pi", "codex", "agy", "opencode"] as const) assert.ok(!argv(a, full).includes("{}"), a);
  assert.deepEqual(Object.entries(agents).filter(([, x]) => x.caps.schemaFlag).map(([a]) => a), ["claude"]);
  assert.deepEqual(Object.entries(agents).filter(([, x]) => x.caps.usageScope === "session").map(([a]) => a), ["codex"]);
  assert.deepEqual(Object.entries(agents).filter(([, x]) => x.caps.cleanExit).map(([a]) => a), ["opencode"]);
});
