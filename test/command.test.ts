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

test("thinking: after the model, per agent; opencode drops it without a model", () => {
  const t: CallOptions = { ...first, model: "M", thinking: "high" };
  assert.deepEqual(argv("pi", t), ["-p", "--mode", "json", "--model", "M", "--thinking", "high", "--session-id", "S"]);
  assert.deepEqual(argv("claude", t), ["-p", "--output-format", "stream-json", "--verbose", "--model", "M", "--effort", "high", "--session-id", "S"]);
  assert.deepEqual(argv("codex", t), ["exec", "--json", "-m", "M", "-c", 'model_reasoning_effort="high"', "-"]);
  assert.deepEqual(argv("agy", t), ["--input-format", "stream-json", "--output-format", "stream-json", "--model", "M", "--effort", "high", "-p="]);
  assert.deepEqual(argv("opencode", t), ["run", "--standalone", "--format", "json", "-m", "M#high"]);
  assert.deepEqual(argv("opencode", { ...t, model: undefined }), ["run", "--standalone", "--format", "json"]);
});

test("opencode callerSession: --session on every call, never --fork", () => {
  const o: CallOptions = { ...first, sessionId: "ses_1", callerSession: true };
  assert.deepEqual(argv("opencode", o), ["run", "--standalone", "--format", "json", "--session", "ses_1"]);
  assert.deepEqual(argv("opencode", { ...o, resume: true }), ["run", "--standalone", "--format", "json", "--session", "ses_1"]);
  assert.deepEqual(argv("pi", o), argv("pi", { ...first, sessionId: "ses_1" }));
});

test("agy live: agy acp without the model and effort flags; they become config options, model first", () => {
  const args = ["--settings", "{}", "--model=x-low", "--effort", "low", "--add-dir", "/d"];
  assert.deepEqual(agents.agy.command({ ...first, live: true, args }), { bin: "agy", args: ["acp", "--settings", "{}", "--add-dir", "/d"], env: {}, stdin: "" });
  const live = agents.agy.live;
  assert.ok(live?.kind === "acp");
  assert.deepEqual(Object.entries(live.config({ ...first, args })), [["model", "x-low"], ["thought_level", "low"]]);
  assert.deepEqual(live.config({ ...first, args, model: "M", thinking: "high" }), { model: "M", thought_level: "high" });
  assert.deepEqual(live.config(first), {});
});

test("codex and opencode have no live mode", () => {
  assert.throws(() => agents.codex.command({ ...first, live: true }), /codex has no live mode/);
  assert.throws(() => agents.opencode.command({ ...first, live: true }), /opencode has no live mode/);
});

test("pi and claude live: the prompt is the first stdin line, unprotected", () => {
  const pi = agents.pi.command({ ...full, live: true });
  assert.deepEqual([pi.bin, pi.args, pi.stdin], ["pi", ["--mode", "rpc", "--policy", "p", "--model", "M", "--session-id", "S"],
    '{"type":"prompt","message":"/go","streamingBehavior":"steer"}\n']);
  const claude = agents.claude.command({ ...full, live: true });
  assert.deepEqual(claude.args.slice(-5), ["--resume", "S", "--input-format", "stream-json", "--replay-user-messages"]);
  assert.equal(claude.stdin, '{"type":"user","message":{"role":"user","content":"/go"}}\n');
});

test("noSession: pi and claude drop their session flag, the others give a first call; resume or callerSession throws", () => {
  const o: CallOptions = { ...first, noSession: true };
  assert.deepEqual(argv("pi", o), ["-p", "--mode", "json", "--no-session"]);
  assert.deepEqual(argv("pi", { ...o, live: true }), ["--mode", "rpc", "--no-session"]);
  assert.deepEqual(argv("claude", { ...o, args: ["--policy", "p"], model: "M" }),
    ["-p", "--output-format", "stream-json", "--verbose", "--policy", "p", "--model", "M", "--no-session-persistence"]);
  assert.deepEqual(argv("claude", { ...o, live: true }).slice(-4), ["--no-session-persistence", "--input-format", "stream-json", "--replay-user-messages"]);
  for (const a of ["agy", "codex", "opencode"] as const) assert.deepEqual(agents[a].command(o), agents[a].command({ ...first, sessionId: "" }), a);
  for (const a of Object.keys(agents) as AgentName[]) {
    assert.throws(() => agents[a].command({ ...o, resume: true }), /noSession/, a);
    assert.throws(() => agents[a].command({ ...o, callerSession: true }), /noSession/, a);
  }
});

test("a set model or thinking strips the caller's flag (both forms); unset, args pass through", () => {
  const m = ["--model", "x", "--policy", "p", "--model=y"];
  assert.deepEqual(argv("pi", { ...first, args: m, model: "M" }), ["-p", "--mode", "json", "--policy", "p", "--model", "M", "--session-id", "S"]);
  assert.deepEqual(argv("claude", { ...first, args: m, model: "M" }),
    ["-p", "--output-format", "stream-json", "--verbose", "--policy", "p", "--model", "M", "--session-id", "S"]);
  assert.deepEqual(argv("agy", { ...first, sessionId: "", args: m, model: "M" }),
    ["--input-format", "stream-json", "--output-format", "stream-json", "--policy", "p", "--model", "M", "-p="]);
  assert.deepEqual(argv("opencode", { ...first, sessionId: "", args: ["-m", "x", "--policy", "p", "--model=y"], model: "M", thinking: "low" }),
    ["run", "--standalone", "--format", "json", "--policy", "p", "-m", "M#low"]);
  // thinking alone strips only the thinking flag; opencode keeps the caller's model, which carries its variant
  const pt = ["--thinking", "low", "--model", "x", "--thinking=medium"];
  assert.deepEqual(argv("pi", { ...first, args: pt, thinking: "high" }), ["-p", "--mode", "json", "--model", "x", "--thinking", "high", "--session-id", "S"]);
  const et = ["--effort=low", "--model", "x", "--effort", "medium"];
  assert.deepEqual(argv("claude", { ...first, args: et, thinking: "high" }),
    ["-p", "--output-format", "stream-json", "--verbose", "--model", "x", "--effort", "high", "--session-id", "S"]);
  assert.deepEqual(argv("agy", { ...first, sessionId: "", args: et, thinking: "high" }),
    ["--input-format", "stream-json", "--output-format", "stream-json", "--model", "x", "--effort", "high", "-p="]);
  assert.deepEqual(argv("opencode", { ...first, sessionId: "", args: ["-m", "x#low"], thinking: "high" }), ["run", "--standalone", "--format", "json", "-m", "x#low"]);
  // codex: -c model_reasoning_effort is not stripped (-c carries every config key)
  const ct = ["-c", 'model_reasoning_effort="low"', "--model=x"];
  assert.deepEqual(argv("codex", { ...first, sessionId: "", args: ct, model: "M", thinking: "high" }),
    ["exec", "--json", "-c", 'model_reasoning_effort="low"', "-m", "M", "-c", 'model_reasoning_effort="high"', "-"]);
  const all = [...m, ...pt, ...et, "-m", "x", ...ct];
  for (const a of Object.keys(agents) as AgentName[]) assert.ok(argv(a, { ...first, args: all }).join("\0").includes(all.join("\0")), a);
});

test("stripping: a stripped flag's value is never read as a flag; an attached short value goes too", () => {
  assert.deepEqual(argv("claude", { ...first, thinking: "high", args: ["--effort", "--effort", "--permission-mode", "plan"] }),
    ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "plan", "--effort", "high", "--session-id", "S"]);
  assert.deepEqual(argv("codex", { ...first, model: "M", args: ["-mfoo", "-c", "k=v", "-m=bar"] }), ["exec", "--json", "-c", "k=v", "-m", "M", "-"]);
  assert.deepEqual(argv("opencode", { ...first, model: "M", args: ["-mfoo"] }), ["run", "--standalone", "--format", "json", "-m", "M"]);
  assert.deepEqual(argv("codex", { ...first, args: ["-mfoo"] }), ["exec", "--json", "-mfoo", "-"]);
});
