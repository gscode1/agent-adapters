// agentEnv keep/drop lists, killTree, the pid proofs, claudeSessionExists, cleanAgyConversation, and a run of each agent's command() through the fake agent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agents, type AgentName } from "../src/agents.ts";
import { decide } from "../src/outcome.ts";
import { agentEnv, claudeSessionExists, cleanAgyConversation, isPidAlive, isProvenProcess, isSameProcess, killTree, processStart, treeGroups } from "../src/proc.ts";

const fake = join(import.meta.dirname, "fake-agent.mjs");
const fixtures = join(import.meta.dirname, "..", "fixtures");

test("agentEnv drops nesting markers and git locations, keeps logins and policy", () => {
  const keep = ["PATH", "HOME", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "PI_CODING_AGENT_DIR", "PI_CODING_AGENT_SESSION_DIR",
    "OPENCODE_CONFIG", "OPENCODE_CONFIG_CONTENT", "OPENCODE_CONFIG_DIR", "OPENCODE_PERMISSION", "CODEX_HOME", "ANTHROPIC_API_KEY"];
  const drop = ["CLAUDECODE", "AI_AGENT", "AGENT", "OPENCODE", "OPENCODE_SESSION_ID", "OPENCODE_TERMINAL", "PI_CODING_AGENT", "PI_SESSION_ID",
    "PI_SESSION_FILE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_USE_X_FILE_DESCRIPTOR", "PI_CODING_AGENT_X", "CODEX_CI", "CODEX_THREAD_ID",
    "CODEX_SANDBOX_NETWORK_DISABLED", "ANTIGRAVITY_CSRF_TOKEN", "ANTIGRAVITY_LS_ADDRESS", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"];
  const env = agentEnv(Object.fromEntries([...keep, ...drop].map((k) => [k, "v"])));
  assert.deepEqual(Object.keys(env).sort(), [...keep, "GIT_TERMINAL_PROMPT"].sort());
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
});

test("agentEnv keeps claude's auth and client-certificate variables", () => {
  const keep = ["CLAUDE_CODE_SKIP_BEDROCK_AUTH", "CLAUDE_CODE_SKIP_VERTEX_AUTH", "CLAUDE_CODE_CLIENT_CERT", "CLAUDE_CODE_CLIENT_KEY",
    "CLAUDE_CODE_CLIENT_KEY_PASSPHRASE", "CLAUDE_CODE_OAUTH_REFRESH_TOKEN", "CLAUDE_CODE_API_KEY_HELPER_TTL_MS"];
  const env = agentEnv(Object.fromEntries([...keep, "CLAUDE_CODE_CLIENT_KEY_X"].map((k) => [k, "v"])));
  assert.deepEqual(Object.keys(env).sort(), [...keep, "GIT_TERMINAL_PROMPT"].sort());
});

test("killTree kills an agent that ignores SIGTERM and its grandchild in another group", { timeout: 20_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "aa-kill-"));
  try {
    const pids = join(dir, "pids.json");
    const child = spawn(process.execPath, [fake], { detached: true, stdio: "ignore", env: { ...process.env, FAKE_HANG: "1", FAKE_IGNORE_TERM: "1", FAKE_PIDS: pids } });
    const exited = new Promise((r) => child.once("exit", r));
    let p: { agent: number; grandchild: number } | undefined;
    while (!p) {
      await new Promise((r) => setTimeout(r, 50));
      try {
        p = JSON.parse(readFileSync(pids, "utf8")) as { agent: number; grandchild: number };
      } catch {
        // not written yet
      }
    }
    await killTree(p.agent, 300);
    await exited;
    for (let i = 0; i < 50 && isPidAlive(p.grandchild); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(isPidAlive(p.grandchild), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The caller's group must survive an agent that was not spawned detached. A disposable detached `node -e` stands
// in for the caller, so a regression kills it and not the test runner.
test("killTree on an agent sharing the caller's group spares the caller", { timeout: 20_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "aa-kill-"));
  const pids = join(dir, "pids.json");
  const env = { ...process.env, FAKE_HANG: "1", FAKE_IGNORE_TERM: "1", FAKE_PIDS: pids };
  const callerSrc = `require("node:child_process").spawn(process.execPath, [${JSON.stringify(fake)}], { stdio: "ignore" }); setInterval(() => {}, 1 << 30);`;
  const caller = spawn(process.execPath, ["-e", callerSrc], { detached: true, stdio: "ignore", env });
  try {
    let p: { agent: number; grandchild: number } | undefined;
    while (!p) {
      await new Promise((r) => setTimeout(r, 50));
      try {
        p = JSON.parse(readFileSync(pids, "utf8")) as { agent: number; grandchild: number };
      } catch {
        // not written yet
      }
    }
    await killTree(p.agent, 300);
    for (let i = 0; i < 50 && (isPidAlive(p.agent) || isPidAlive(p.grandchild)); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(isPidAlive(p.agent), false);
    assert.equal(isPidAlive(p.grandchild), false);
    assert.equal(isPidAlive(caller.pid!), true);
  } finally {
    try { process.kill(-caller.pid!, "SIGKILL"); } catch { /* already gone */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

// Never killTree(0) or killTree(1) for real: without the guard they signal the caller's group or every process.
test("killTree and treeGroups refuse pid 0, 1, a non-integer and the caller", async () => {
  for (const root of [0, 1, -1, 1.5, NaN, process.pid]) assert.deepEqual([...treeGroups(root)], [], String(root));
  await killTree(process.pid, 0);
  assert.equal(isPidAlive(process.pid), true);
});

test("killTree kills a root that shares the caller's group when ps fails", { timeout: 20_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "aa-kill-"));
  const pids = join(dir, "pids.json");
  const child = spawn(process.execPath, [fake], { stdio: "ignore", env: { ...process.env, FAKE_HANG: "1", FAKE_IGNORE_TERM: "1", FAKE_PIDS: pids } });
  const exited = new Promise((r) => child.once("exit", r));
  const path = process.env.PATH;
  let grandchild: number | undefined;
  try {
    while (grandchild === undefined) {
      await new Promise((r) => setTimeout(r, 50));
      try {
        grandchild = (JSON.parse(readFileSync(pids, "utf8")) as { grandchild: number }).grandchild;
      } catch {
        // not written yet
      }
    }
    process.env.PATH = dir; // no ps
    await killTree(child.pid!, 300);
    process.env.PATH = path;
    assert.equal(await Promise.race([exited.then(() => true), new Promise((r) => setTimeout(() => r(false), 2000))]), true);
  } finally {
    process.env.PATH = path;
    child.kill("SIGKILL");
    if (grandchild !== undefined) try { process.kill(grandchild, "SIGKILL"); } catch { /* already gone */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

// What a consumer's spawn loop does, in short: command(), agentEnv() under its env, stdin, parse, decide.
test("each agent's command runs, replays, parses and decides ok", { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "aa-run-"));
  try {
    for (const agent of Object.keys(agents) as AgentName[]) {
      const c = agents[agent].command({ sessionId: "S", resume: false, prompt: "hi", args: ["--x"], env: { POLICY: "1" } });
      const capture = join(dir, `${agent}.json`);
      const env = { ...agentEnv(), ...c.env, FAKE_CAPTURE: capture, FAKE_STREAM: join(fixtures, agent, "ok.jsonl") };
      const child = spawn(process.execPath, [fake, ...c.args], { cwd: dir, env, stdio: ["pipe", "pipe", "pipe"] });
      child.stdin.end(c.stdin);
      let out = "";
      child.stdout.on("data", (d: Buffer) => (out += d));
      child.stderr.on("data", (d: Buffer) => (out += d));
      const code = await new Promise<number | null>((r) => child.once("close", r));
      const seen = JSON.parse(readFileSync(capture, "utf8")) as { argv: string[]; stdin: string; env: Record<string, string> };
      assert.deepEqual([seen.argv, seen.stdin, seen.env.POLICY], [c.args, c.stdin, "1"], agent);
      assert.equal(decide(agent, { resume: false }, { code, signal: null }, agents[agent].parse(out)), "ok", agent);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// from pi-projects test/proc.test.ts@ec6494a
test("isSameProcess detects a different start time", () => {
  const start = processStart(process.pid);
  assert.ok(start);
  assert.equal(isSameProcess(process.pid, start), true);
  const tz = process.env.TZ; // a time zone change (travel) must not make a live process look new
  process.env.TZ = "Asia/Tokyo";
  try { assert.equal(isSameProcess(process.pid, start), true); } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  assert.equal(isSameProcess(process.pid, "Thu Jan  1 00:00:00 1970"), false);
  assert.equal(isPidAlive(2 ** 22 + 12345), false);
});

test("isProvenProcess needs a recorded start time", () => {
  assert.equal(isProvenProcess(process.pid, processStart(process.pid)), true);
  assert.equal(isProvenProcess(process.pid, null), false);
});

test("claudeSessionExists looks under any project folder, in CLAUDE_CONFIG_DIR when set", () => {
  const dir = mkdtempSync(join(tmpdir(), "aa-claude-"));
  try {
    assert.equal(claudeSessionExists("S", dir, ""), false);
    mkdirSync(join(dir, ".claude", "projects", "-work"), { recursive: true });
    writeFileSync(join(dir, ".claude", "projects", "-work", "S.jsonl"), "");
    assert.deepEqual([claudeSessionExists("S", dir, ""), claudeSessionExists("T", dir, "")], [true, false]);
    assert.equal(claudeSessionExists("S", join(dir, "other"), join(dir, ".claude")), true);
    // An id is a file name: "" would match ".jsonl" and "../x" a file outside the project folders.
    writeFileSync(join(dir, ".claude", "projects", "-work", ".jsonl"), "");
    writeFileSync(join(dir, ".claude", "projects", "x.jsonl"), "");
    for (const bad of ["", "../x", "..\\x", "-work/S"]) assert.equal(claudeSessionExists(bad, dir, ""), false, bad);
    mkdirSync(join(dir, "cfg"));
    writeFileSync(join(dir, "cfg", "projects"), "");
    assert.equal(claudeSessionExists("S", dir, join(dir, "cfg")), false); // projects is a file: ENOTDIR
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cleanAgyConversation runs clean with a valid id only, and never rejects", { timeout: 20_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "aa-agy-"));
  try {
    const bin = join(dir, "agy");
    writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`);
    chmodSync(bin, 0o755);
    const capture = join(dir, "capture.json");
    const env = { ...process.env, FAKE_CAPTURE: capture };
    const id = "0f9e2c4a-1b3d-4e5f-8a7b-6c5d4e3f2a1b";
    assert.equal(await cleanAgyConversation(id, { bin, env }), null);
    assert.deepEqual((JSON.parse(readFileSync(capture, "utf8")) as { argv: string[] }).argv, ["conversations", "clean", "--yes", id]);
    rmSync(capture);
    for (const bad of ["", "--all", "a b", "short", "../abcdefgh", "-abcdefgh", "a".repeat(200)]) {
      assert.equal(typeof (await cleanAgyConversation(bad, { bin, env })), "string", bad);
    }
    assert.equal(existsSync(capture), false);
    assert.equal(typeof (await cleanAgyConversation(id, { bin, env: { ...env, FAKE_EXIT: "1" } })), "string");
    assert.equal(typeof (await cleanAgyConversation(id, { bin: join(dir, "missing"), env })), "string");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
