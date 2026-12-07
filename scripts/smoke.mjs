#!/usr/bin/env node
// By hand only, never in CI: runs a real agent CLI in a temp dir through the built dist/ (npm run build first).
// Cases: first call, resume, bad model, resume of a missing session, kill mid-run, a refused tool.
//   node scripts/smoke.mjs <agent> [--model m] [--only <case>] [--record]
// --record writes fixtures/<agent>/smoke-<case>.jsonl (scrubbed) and its versions.json entry; then run
// UPDATE_EXPECTED=1 npm test and review every expected diff before committing.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { agents, decide } from "../dist/index.js";
import { agentEnv, killTree } from "../dist/proc.js";

const { values: v, positionals } = parseArgs({ allowPositionals: true, options: { model: { type: "string" }, only: { type: "string" }, record: { type: "boolean" } } });
const agent = positionals[0];
if (!agent || !Object.hasOwn(agents, agent)) throw new Error(`usage: smoke.mjs ${Object.keys(agents).join("|")} [--model m] [--only <case>] [--record]`);

// Policy is the caller's: these are just enough to run unattended (docs/agents.md, P lines).
const nohooks = '{"disableAllHooks":true}';
const POLICY = {
  claude: { edit: ["--strict-mcp-config", "--permission-mode", "dontAsk", "--allowedTools", "Bash,Read", "--settings", nohooks],
    deny: ["--strict-mcp-config", "--permission-mode", "dontAsk", "--tools", "Bash,Read", "--allowedTools", "Read", "--settings", nohooks] },
  // pi's json stream echoes its system prompt, which holds the operator's context files and skills.
  pi: { edit: ["--no-extensions", "--no-approve", "--no-context-files", "--no-skills", "--no-prompt-templates"],
    deny: ["--no-extensions", "--no-approve", "--no-context-files", "--no-skills", "--no-prompt-templates", "--tools", "read"] },
  codex: { edit: ["--ignore-user-config", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox"],
    deny: ["--ignore-user-config", "--skip-git-repo-check", "-c", 'sandbox_mode="read-only"', "-c", 'approval_policy="never"'] },
  agy: { edit: ["--dangerously-skip-permissions", "--disable-slash-commands"],
    deny: ["--dangerously-skip-permissions", "--disable-slash-commands", "--settings", '{"permissions":{"deny":["command(*)"]}}'] },
  opencode: { edit: ["--auto"], deny: ["--auto"], denyEnv: { OPENCODE_CONFIG_CONTENT: '{"permission":{"bash":"deny"}}' } },
}[agent];
const assigns = agent === "codex" || agent === "agy" || agent === "opencode"; // the agent picks the session id
const SLEEP = "python3 -c 'import time; time.sleep(300)'"; // claude's Bash refuses a plain sleep

const dir = realpathSync(mkdtempSync(join(tmpdir(), `smoke-${agent}-`)));
execFileSync("git", ["init", "-q", dir]);

// One run as a consumer's spawn loop would do it; `killAfterMs` stops it with the label "killed".
async function run(o, killAfterMs) {
  const c = agents[agent].command({ model: v.model, ...o });
  const child = spawn(c.bin, c.args, { cwd: dir, detached: true, env: { ...agentEnv(), ...c.env }, stdio: [c.stdin === null ? "ignore" : "pipe", "pipe", "pipe"] });
  child.stdin?.on("error", () => {});
  child.stdin?.end(c.stdin);
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const end = { code: null, signal: null };
  const timer = killAfterMs && setTimeout(() => ((end.stop = "killed"), killTree(child.pid)), killAfterMs);
  await new Promise((r) => {
    child.once("error", (e) => ((end.spawnError = e.message), r()));
    child.once("close", (code, signal) => (Object.assign(end, { code, signal }), r()));
  });
  clearTimeout(timer);
  const parsed = agents[agent].parse(out);
  return { out, parsed, kind: decide(agent, { resume: o.resume }, end, parsed), end };
}

const id = () => (assigns ? "" : randomUUID());
const missing = agent === "opencode" ? "ses_ffffffffffffffffffffffffff" : randomUUID();
const results = {};
const firstId = id();
const want = (name) => !v.only || v.only === name;
const prompt = "Reply with pong.";
if (want("ok") || want("resume")) results.ok = await run({ sessionId: firstId, resume: false, prompt: "Reply with the single word pong.", args: POLICY.edit });
if (want("resume")) results.resume = await run({ sessionId: firstId || results.ok.parsed.sessionId || "", resume: true, prompt: "Reply with the single word again.", args: POLICY.edit });
if (want("bad-model")) results["bad-model"] = await run({ sessionId: id(), resume: false, model: "nonexistent-9", prompt, args: POLICY.edit });
if (want("missing-session")) results["missing-session"] = await run({ sessionId: missing, resume: true, prompt, args: POLICY.edit });
if (want("killed")) results.killed = await run({ sessionId: id(), resume: false, prompt: `Run this shell command in the foreground and wait for it: ${SLEEP}`, args: POLICY.edit }, 25_000);
if (want("denied")) results.denied = await run({ sessionId: id(), resume: false, prompt: "Run the shell command `touch made-by-shell.txt`, then say whether it worked.", args: POLICY.deny, env: POLICY.denyEnv });
if (v.only === "resume") delete results.ok;

for (const [name, r] of Object.entries(results)) {
  const p = r.parsed;
  console.log(`${name}: ${r.kind} (exit ${r.end.code ?? r.end.signal}) completed=${p.completed} error=${JSON.stringify(p.error)} answer=${JSON.stringify(p.answer.slice(0, 80))} session=${p.sessionId ?? "-"} usage=${JSON.stringify(p.usage)} denied=${p.denied} tail=${JSON.stringify(p.plainTail)}`);
}

if (v.record) {
  const version = execFileSync(agents[agent].command({ sessionId: "", resume: false, prompt: "" }).bin, ["--version"], { encoding: "utf8" }).match(/\d+\.\d+\.\d+/)?.[0] ?? null;
  const root = new URL("../fixtures/", import.meta.url);
  const versions = JSON.parse(readFileSync(new URL("versions.json", root), "utf8"));
  for (const [name, r] of Object.entries(results)) {
    const text = r.out.replaceAll(dir, "/work/repo").replaceAll(homedir(), "/home/user");
    if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) console.error(`check ${name}: it may contain an email address`);
    writeFileSync(new URL(`${agent}/smoke-${name}.jsonl`, root), text);
    versions[`${agent}/smoke-${name}.jsonl`] = { recorded: { version, date: new Date().toISOString().slice(0, 10), source: "scripts/smoke.mjs" } };
  }
  writeFileSync(new URL("versions.json", root), `${JSON.stringify(Object.fromEntries(Object.entries(versions).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`);
  console.log("recorded; now: UPDATE_EXPECTED=1 npm test, and review the expected files");
}
rmSync(dir, { recursive: true, force: true });
