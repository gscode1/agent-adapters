#!/usr/bin/env node
// By hand only, never in CI: runs a real agent CLI in a temp dir through the built dist/ (npm run build first).
// Cases: first call, resume, bad model, resume of a missing session, kill mid-run, a refused tool. noSession (pi,
// claude): a run that saves no session. Live (pi, claude): start, one mid-turn message, settle; pi: a prompt
// template as the first rpc prompt (steer). agy: a "/" prompt on stream-json stdin with and without
// --disable-slash-commands. ACP (agy): start and steer, load, load of a missing session, and the deny probe (does
// `agy acp` take --settings; if so, does a deny block an MCP call; agy #1966). agy's conversations are deleted at
// the end.
//   node scripts/smoke.mjs <agent> [--model m] [--only <case>] [--record]
// --record writes fixtures/<agent>/smoke-<case>.jsonl (live: live-steer.jsonl; scrubbed) and its versions.json
// entry; then run UPDATE_EXPECTED=1 npm test and review every expected diff before committing.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { acp, agents, decide } from "../dist/index.js";
import { agentEnv, claudeSessionExists, cleanAgyConversation, killTree } from "../dist/proc.js";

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
    deny: ["--dangerously-skip-permissions", "--disable-slash-commands", "--settings", '{"permissions":{"deny":["command(*)"]}}'],
    acp: ["--dangerously-skip-permissions"], acpDeny: ["--dangerously-skip-permissions", "--settings", '{"permissions":{"deny":["mcp(*)"]}}'] },
  opencode: { edit: ["--auto"], deny: ["--auto"], denyEnv: { OPENCODE_CONFIG_CONTENT: '{"permission":{"bash":"deny"}}' } },
}[agent];
const assigns = agent === "codex" || agent === "agy" || agent === "opencode"; // the agent picks the session id
const SLEEP = "python3 -c 'import time; time.sleep(300)'"; // claude's Bash refuses a plain sleep

const dir = realpathSync(mkdtempSync(join(tmpdir(), `smoke-${agent}-`)));
execFileSync("git", ["init", "-q", dir]);

// One run as a consumer's spawn loop would do it; `killAfterMs` stops it with the label "killed". A live run keeps
// stdin open: `live.start(child)` and `live.event(e, child)` drive it until they end stdin.
async function run(o, killAfterMs, live) {
  const c = agents[agent].command({ model: v.model, ...o });
  const child = spawn(c.bin, c.args, { cwd: dir, detached: true, env: { ...agentEnv(), ...c.env }, stdio: [c.stdin === null ? "ignore" : "pipe", "pipe", "pipe"] });
  child.stdin?.on("error", () => {});
  if (live) child.stdin.write(c.stdin);
  else child.stdin?.end(c.stdin);
  let out = "";
  let part = "";
  child.stdout.on("data", (d) => {
    out += d;
    const lines = (part + d).split("\n");
    part = lines.pop();
    for (const l of lines) {
      let e;
      try {
        e = JSON.parse(l);
      } catch {
        continue; // a torn line
      }
      live?.event(e, child);
    }
  });
  child.stderr.on("data", (d) => (out += d));
  live?.start?.(child);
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

const STEER = "Also tell me the word BANANA in your final answer.";
const LONG = "Run this exact shell command and wait for it: sleep 20; echo SLEPT. Then say what it printed.";
const working = { // the agent has started a tool: the moment for the mid-turn message
  pi: (e) => e.type === "tool_execution_start",
  claude: (e) => e.type === "assistant" && JSON.stringify(e.message?.content ?? "").includes('"tool_use"'),
  agy: (e) => e.params?.update?.sessionUpdate === "tool_call",
}[agent];

// Stdin codec (pi, claude): the mid-turn message once a tool runs; EOF after its echo and a later settle.
function liveRun(o) {
  const { live } = agents[agent];
  let [sent, echoed] = [false, false];
  return run({ ...o, live: true }, 240_000, {
    event: (e, child) => {
      if (!sent && working(e)) (sent = true), child.stdin.write(`${live.line(STEER)}\n`);
      if (live.read(e)?.includes(STEER)) echoed = true;
      else if (echoed && live.settled(e)) child.stdin.end();
    },
  });
}

// ACP (agy): a small client. `script(send, child)` sends the requests and ends stdin; an answer resolves its
// request's promise; `onEvent` sees every event. The agent's own requests are refused.
function acpRun(args, script, onEvent) {
  let id = 0;
  const waiting = new Map();
  return run({ sessionId: "", resume: false, prompt: "", live: true, args }, 240_000, {
    start: (child) => {
      const send = (req) => new Promise((r) => (waiting.set(++id, r), child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...req })}\n`)));
      script(send, child).catch((err) => console.error(`acp client: ${err.message}`)).finally(() => child.stdin.end());
    },
    event: (e, child) => {
      if (e.method && e.id !== undefined) child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: e.id, error: { code: -32601, message: "not supported by smoke" } })}\n`);
      else if (!e.method) waiting.get(e.id)?.(e);
      onEvent?.(e);
    },
  });
}

// Opens a session (new, or load with an id), sets the config options, then hands over to `then`.
const acpSession = (sessionId, then) => async (send) => {
  await send(acp.initialize());
  const opened = await send(acp.open(dir, sessionId));
  if (opened.error) return;
  const sid = sessionId ?? opened.result.sessionId;
  for (const [k, val] of Object.entries(agents.agy.live.config({ sessionId: "", resume: false, prompt: "", model: v.model }))) {
    const r = await send(acp.setConfig(sid, k, val));
    if (r.error) return;
  }
  await then(send, sid);
};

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
if (want("live") && agents[agent].live?.kind === "stdin") results.live = await liveRun({ sessionId: randomUUID(), resume: false, prompt: LONG, args: POLICY.edit });
if (want("no-session") && (agent === "pi" || agent === "claude")) {
  const r = (results["no-session"] = await run({ sessionId: "", resume: false, noSession: true, prompt: "Reply with the single word pong.", args: POLICY.edit }));
  // pi keeps sessions per cwd under its agent dir; the folder name holds the temp dir's name.
  const piDir = join(process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"), "sessions");
  const saved = agent === "claude" ? claudeSessionExists(r.parsed.sessionId ?? "-")
    : existsSync(piDir) && readdirSync(piDir).some((d) => d.includes(dir.split("/").pop()));
  console.log(`no-session: session saved: ${saved}`);
}
if (agent === "pi" && want("live-template")) {
  // A template from the temp dir, so nothing is written to the operator's ~/.pi/agent/prompts.
  writeFileSync(join(dir, "smoke-echo.md"), "Reply with the single word TEMPLATE-RAN.\n");
  const args = [...POLICY.edit.filter((a) => a !== "--no-prompt-templates"), "--prompt-template", join(dir, "smoke-echo.md")];
  let taken;
  results["live-template"] = await run({ sessionId: "", resume: false, noSession: true, live: true, prompt: "/smoke-echo", args }, 240_000, {
    event: (e, child) => {
      taken ??= agents.pi.live.read(e) ?? undefined;
      if (agents.pi.live.settled(e)) child.stdin.end();
    },
  });
  console.log(`live-template: pi took ${JSON.stringify(taken)}`);
}
if (agent === "agy" && want("slash")) {
  // A workspace skill: expanded, the model answers from its text at once; not expanded, it sees "/smoke-echo" as
  // typed and may read the skill file itself (tool=true).
  mkdirSync(join(dir, ".agents", "skills", "smoke-echo"), { recursive: true });
  writeFileSync(join(dir, ".agents", "skills", "smoke-echo", "SKILL.md"),
    "---\nname: smoke-echo\ndescription: Only when invoked as /smoke-echo.\n---\nReply with the single word SKILL-RAN.\n");
  const prompt = "/smoke-echo If you can read this sentence, reply with the single word LITERAL.";
  results.slash = await run({ sessionId: "", resume: false, prompt, args: POLICY.edit });
  results["slash-on"] = await run({ sessionId: "", resume: false, prompt, args: POLICY.edit.filter((a) => a !== "--disable-slash-commands") });
}
if (agent === "agy" && (want("acp-steer") || want("acp-load"))) {
  let steered;
  const steer = new Promise((r) => (steered = r));
  results["acp-steer"] = await acpRun(POLICY.acp, acpSession(undefined, async (send, sid) => {
    const first = send(acp.prompt(sid, LONG));
    await steer;
    await Promise.all([first, send(acp.prompt(sid, STEER))]);
  }), (e) => working(e) && steered());
}
if (agent === "agy" && want("acp-load")) {
  const sid = results["acp-steer"].parsed.sessionId;
  results["acp-load"] = await acpRun(POLICY.acp, acpSession(sid, (send) => send(acp.prompt(sid, "Reply with the single word again."))));
}
if (agent === "agy" && want("acp-missing-session")) results["acp-missing-session"] = await acpRun(POLICY.acp, acpSession(randomUUID(), async () => {}));
if (agent === "agy" && want("acp-deny")) {
  // Not recorded: it names the operator's MCP servers. A refusal of --settings ends the run before any answer.
  const tools = [];
  const r = await acpRun(POLICY.acpDeny, acpSession(undefined, (send, sid) => send(acp.prompt(sid, "Call one read-only tool of any MCP server you have (for example a search), then say which tool you called and whether it worked."))),
    (e) => e.params?.update?.sessionUpdate === "tool_call" && tools.push(`${e.params.update.kind ?? "?"}:${e.params.update.name ?? e.params.update.title}`));
  const refused = r.parsed.sessionId === undefined;
  console.log(`acp-deny: ${refused ? `agy acp refused --settings (exit ${r.end.code}): ${r.parsed.plainTail.slice(0, 120)}` : `--settings taken; tool calls: ${tools.join(", ") || "none"}; answer=${JSON.stringify(r.parsed.answer.slice(0, 200))}`}`);
}
if (v.only === "resume") delete results.ok;
if (agent === "agy") {
  for (const r of Object.values(results)) if (r.parsed.sessionId) console.log(`clean ${r.parsed.sessionId}: ${await cleanAgyConversation(r.parsed.sessionId) ?? "deleted"}`);
}

for (const [name, r] of Object.entries(results)) {
  const p = r.parsed;
  console.log(`${name}: ${r.kind} (exit ${r.end.code ?? r.end.signal}) completed=${p.completed} error=${JSON.stringify(p.error)} answer=${JSON.stringify(p.answer.slice(0, 80))} session=${p.sessionId ?? "-"} usage=${JSON.stringify(p.usage)} denied=${p.denied} tool=${p.toolSeen} tail=${JSON.stringify(p.plainTail)}`);
}

if (v.record) {
  const version = execFileSync(agents[agent].command({ sessionId: "", resume: false, prompt: "" }).bin, ["--version"], { encoding: "utf8" }).match(/\d+\.\d+\.\d+/)?.[0] ?? null;
  const root = new URL("../fixtures/", import.meta.url);
  const versions = JSON.parse(readFileSync(new URL("versions.json", root), "utf8"));
  for (const [name, r] of Object.entries(results)) {
    const text = r.out.replaceAll(dir, "/work/repo").replaceAll(homedir(), "/home/user");
    if (/[\w.+-]+@[\w-]+\.[\w.]+/.test(text)) console.error(`check ${name}: it may contain an email address`);
    const file = `${agent}/${name === "live" ? "live-steer" : `smoke-${name}`}.jsonl`;
    writeFileSync(new URL(file, root), text);
    versions[file] = { recorded: { version, date: new Date().toISOString().slice(0, 10), source: "scripts/smoke.mjs" } };
  }
  writeFileSync(new URL("versions.json", root), `${JSON.stringify(Object.fromEntries(Object.entries(versions).sort(([a], [b]) => a.localeCompare(b))), null, 2)}\n`);
  console.log("recorded; now: UPDATE_EXPECTED=1 npm test, and review the expected files");
}
rmSync(dir, { recursive: true, force: true });
