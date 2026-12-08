// Process helpers for one agent run: the child environment, the process-tree kill, pid proofs, claude's session
// lookup and agy's conversation cleanup (docs/design.md §4). The package's I/O lives here, never in the adapter table.
// from potok src/proc.ts@df369e7
import { execFile, execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// from pi-projects src/proc.ts@ec6494a, verbatim to the end of isProvenProcess.
// from pi-tick run-registry.mjs: EPERM proves the pid exists; only ESRCH means gone.
export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

// from pi-tick run-registry.mjs: start time as `ps` prints it, to detect pid reuse. In UTC: local time changes with the zone.
export function processStart(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const r = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, LC_ALL: "C", TZ: "UTC" } });
  if (r.status !== 0 || !r.stdout) return null;
  return r.stdout.trim().replace(/\s+/g, " ") || null;
}

// Alive and still the same process; an unverifiable start time trusts the pid alone. Not for kills.
export function isSameProcess(pid: number, start: string | null | undefined): boolean {
  if (!isPidAlive(pid)) return false;
  if (!start) return true;
  const now = processStart(pid);
  return now === null || now === start;
}

// For kill paths: a reused pid belongs to a stranger, so an unrecorded or unreadable start time proves nothing.
export function isProvenProcess(pid: number, start: string | null | undefined): boolean {
  return !!start && isPidAlive(pid) && processStart(pid) === start;
}

// from pi-projects src/agents.ts@ec6494a: claude's --session-id fails on an existing session and --resume on a
// missing one, so a caller looks for the session file under any project folder (in CLAUDE_CONFIG_DIR when set, as
// claude does) to set CallOptions.resume. The id is a file name, so a path in it finds nothing; an unreadable folder
// has no session.
export function claudeSessionExists(sessionId: string, home = homedir(), configDir = process.env.CLAUDE_CONFIG_DIR): boolean {
  if (!sessionId || /[\\/]|\.\./.test(sessionId)) return false;
  const root = join(configDir || join(home, ".claude"), "projects");
  try {
    return readdirSync(root).some((dir) => existsSync(join(root, dir, `${sessionId}.jsonl`)));
  } catch {
    return false;
  }
}

// Group 0 is the caller's own, -1 every process the caller may signal, and pid 1 the parent of everything.
const safeRoot = (root: number): boolean => Number.isInteger(root) && root > 1 && root !== process.pid;

// What killTree signals: a negative number is a process group, a positive one a single pid. claude runs each Bash
// tool command in its own group, so killing only the agent's group orphans them. Root's own group is signalled
// only when root leads it: otherwise it is the caller's group, and root and the descendants still in it are
// signalled one by one, so the caller never kills itself.
function treeTargets(root: number): Set<number> {
  const out = new Set<number>();
  if (!safeRoot(root)) return out;
  let table: string;
  try {
    table = execFileSync("ps", ["-A", "-o", "pid=,ppid=,pgid="], { encoding: "utf8" });
  } catch {
    return out;
  }
  const children = new Map<number, number[]>();
  const pgid = new Map<number, number>();
  for (const line of table.trim().split("\n")) {
    const [pid, ppid, group] = line.trim().split(/\s+/).map(Number);
    if (pid === undefined || ppid === undefined || group === undefined) continue;
    children.set(ppid, [...(children.get(ppid) ?? []), pid]);
    pgid.set(pid, group);
  }
  const rootGroup = pgid.get(root);
  const stack = [root];
  for (let p = stack.pop(); p !== undefined; p = stack.pop()) {
    const g = pgid.get(p);
    if (g !== undefined && g === rootGroup && g !== root) out.add(p);
    else if (g !== undefined && g > 1) out.add(-g);
    stack.push(...(children.get(p) ?? []));
  }
  return out;
}

// Process groups of `root` and its descendants that are safe to signal (see treeTargets).
export function treeGroups(root: number): Set<number> {
  return new Set([...treeTargets(root)].filter((t) => t < 0).map((t) => -t));
}

function signal(targets: Iterable<number>, sig: "SIGTERM" | "SIGKILL"): void {
  for (const t of targets) {
    try {
      process.kill(t, sig);
    } catch {
      // already gone
    }
  }
}

function anyAlive(targets: Iterable<number>): boolean {
  for (const t of targets) {
    try {
      process.kill(t, 0);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EPERM") return true;
    }
  }
  return false;
}

// SIGTERM, then SIGKILL after `graceMs`, to every group in the tree. The targets are listed before SIGTERM: once
// the agent dies its children belong to pid 1 and can no longer be found from it. `root` should lead its own
// group (spawned with `detached: true`); if it does not, it and its descendants in that group are killed by pid
// and the group itself, the caller's, is left alone. Group `root` exists only if root leads it, so adding it is
// safe. When `ps` lists nothing (it failed, or root is gone and its pid unused), root's pid is signalled as well, so a
// non-detached root still dies; a listed root is already covered, and a pid seen alive is never guessed at.
// Pid 0, 1 and the caller's own are refused.
export async function killTree(root: number, graceMs = 2000): Promise<void> {
  if (!safeRoot(root)) return;
  const found = treeTargets(root);
  const targets = (found.size ? found : found.add(root)).add(-root);
  signal(targets, "SIGTERM");
  const until = Date.now() + graceMs;
  while (Date.now() < until && anyAlive(targets)) await new Promise((r) => setTimeout(r, 100));
  for (const t of treeTargets(root)) targets.add(t);
  signal(targets, "SIGKILL");
}

// Keeps a Mac awake while `pid` lives. It stays in the caller's process group, so a group kill takes it along.
export function keepAwake(pid: number): void {
  const bin = "/usr/bin/caffeinate";
  if (process.platform !== "darwin" || !existsSync(bin)) return;
  const child = spawn(bin, ["-i", "-w", String(pid)], { stdio: "ignore" });
  child.on("error", () => {}); // staying awake is a convenience, not a reason to fail
  child.unref();
}

// Agents must not believe they are nested in the caller's agent (claude fails to authenticate under CLAUDECODE),
// and git must not follow an inherited repository location. Logins and config locations stay. agy's names are
// listed one by one: its LS_ADDRESS and CSRF_TOKEN would point a nested agy at the parent's language server.
// OPENCODE_CONFIG* and OPENCODE_PERMISSION are a caller's policy, not nesting markers (design §8 item 11).
const NESTED = /^(CLAUDECODE|AI_AGENT|AGENT|OPENCODE|OPENCODE_(SESSION_ID|TERMINAL)|PI_CODING_AGENT|PI_SESSION_ID|PI_SESSION_FILE|CLAUDE_CODE_\w+|PI_CODING_AGENT_\w+|CODEX_(CI|SESSION_ID|THREAD_ID|TOOL_CALL_ID|VERSION|SANDBOX\w*)|ANTIGRAVITY_(AGENT|AGENTAPI_EXE|CONVERSATION_ID|CSRF_TOKEN|LS_ADDRESS|LS_VERSION|SOURCE_METADATA|TRAJECTORY_ID))$/;
const LOGIN = /^(CLAUDE_CODE_(OAUTH_TOKEN|OAUTH_REFRESH_TOKEN|SKIP_BEDROCK_AUTH|SKIP_VERTEX_AUTH|CLIENT_CERT|CLIENT_KEY|CLIENT_KEY_PASSPHRASE|API_KEY_HELPER_TTL_MS)|CLAUDE_CODE_USE_(?!\w*_FILE_DESCRIPTOR$)\w+|PI_CODING_AGENT_DIR|PI_CODING_AGENT_SESSION_DIR)$/;
const GIT = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_PREFIX", "GIT_OBJECT_DIRECTORY", "GIT_NAMESPACE"];

export function agentEnv(base: Record<string, string | undefined> = process.env): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...base, GIT_TERMINAL_PROMPT: "0" };
  for (const k of Object.keys(env)) if ((NESTED.test(k) && !LOGIN.test(k)) || GIT.includes(k)) delete env[k];
  return env;
}

// from pi-tick extensions/tick/bin/agents/agy.mjs@46cda19 (isConversationId, afterRun): every agy run saves a
// conversation. `agy conversations clean --yes` without an id deletes all of them, so anything that is not plainly
// one id is refused before any spawn. Never rejects: null when deleted, else the reason.
const CONVERSATION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;

export function cleanAgyConversation(
  id: string, o: { bin?: string; cwd?: string; env?: Record<string, string | undefined>; timeoutMs?: number } = {},
): Promise<string | null> {
  if (typeof id !== "string" || !CONVERSATION_ID.test(id)) return Promise.resolve(`not a conversation id: ${JSON.stringify(id)}`);
  const timeoutMs = o.timeoutMs ?? 10_000;
  return new Promise((resolve) => {
    try {
      const child = execFile(o.bin ?? "agy", ["conversations", "clean", "--yes", id], {
        cwd: o.cwd, env: o.env ?? agentEnv(), timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 1 << 20,
      }, (err, _stdout, stderr) => {
        if (!err) return resolve(null);
        resolve(err.killed ? `timed out after ${timeoutMs}ms` : String(stderr).trim().split("\n").pop() || err.message);
      });
      child.stdin?.end(); // a question on stdin must not wait for the timeout
    } catch (err) {
      resolve((err as Error).message);
    }
  });
}
