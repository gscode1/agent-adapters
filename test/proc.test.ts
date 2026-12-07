// agentEnv keep/drop lists, killTree, and a run of each agent's command() through the fake agent.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agents, type AgentName } from "../src/agents.ts";
import { decide } from "../src/outcome.ts";
import { agentEnv, killTree } from "../src/proc.ts";

const fake = join(import.meta.dirname, "fake-agent.mjs");
const fixtures = join(import.meta.dirname, "..", "fixtures");
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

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
    for (let i = 0; i < 50 && alive(p.grandchild); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(alive(p.grandchild), false);
  } finally {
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
