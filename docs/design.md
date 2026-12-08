# agent-adapters design

The one design page. Settled 2026-12-07 from a three-repo study (potok `df369e7`, pi-projects
`0a24555`, pi-tick `2308c6d`; pi-projects re-read at `ec6494a` (0.7.0) for agy ACP), a Fable draft,
an independent Fable review and operator decisions (§8).
`docs/plan.md` has the phases; `docs/agents.md` has the per-CLI facts.

## 1. Why

potok, pi-projects and pi-tick each carried their own adapters for the same CLIs. potok's were copied
from pi-projects; pi-tick's grew separately. The copies diverged in exactly the places that are hard
to get right: session flags, usage semantics, lost-session detection, env scrub, process kill. One
module with one recorded corpus fixes that.

## 2. Terms

- **adapter**: one table entry per agent: `caps`, `command()`, `parse()`.
- **mechanics**: flags and env that decide the output stream, sessions, model and prompt delivery.
  Owned by the package.
- **policy**: permissions, tool lists, sandbox, MCP, hooks, settings sources, context files. Owned by
  each consumer, passed in as `args`/`env`.
- **consumer**: potok, pi-projects, pi-tick.
- **corpus**: the recorded output streams with their expected `Parsed`.
- **run**: one CLI invocation, start to exit.

## 3. Scope

| Item | Where |
|---|---|
| Stream parsing per agent (`parse`) | package |
| Usage and cost mapping, one meaning (§5) | package |
| Mechanics argv and env (`command`), incl. `--fork` for an opencode resume | package |
| Policy argv and env | each consumer, passed as `CallOptions.args`/`env` |
| Outcome precedence (`decide`) | package; potok and pi-projects call it, pi-tick keeps its own `buildRunRecord` |
| `agentEnv`, `treeGroups`, `killTree`, `keepAwake` | package (`./proc`) |
| pid-proof helpers, `claudeSessionExists` | package `./proc` in 0.2 (pi-projects only) |
| agy conversation cleanup with the id guard | package `./proc` in 0.3 (pi-tick only) |
| Stdin live codec (pi rpc, claude stream-json input) | package `live` field in 0.2 |
| ACP: request builders and the parser, shared by every agent that speaks it; agy's `acp` entry | package in 0.2 (§6) |
| ACP client (request ids, waiters, supersede and settle state, answers to the agent's requests) | pi-projects |
| opencode serve script + HTTP, codex app-server | pi-projects |
| Spawn loop (`run()`, `pp-run`, `runAttempt`) | each consumer, for good (§8 item 7) |
| Rendering transcripts | each consumer |
| Schema prompt suffix, fenced-JSON reader, ajv check, re-ask | potok |
| Retry rules | pi-tick; the package exposes the facts `toolSeen` and `tornLine` (0.3) |
| Result files, run records, exit codes, error messages | each consumer |
| Binary lookup, `command` adapter, taskflow, guards | each consumer |
| Recorded fixtures | package (the main asset) |

### Mechanics vs policy rules

- Mechanics never emit a flag that policy also needs and the CLI accepts only once: `--settings`,
  `--permission-mode`, `--allowedTools`, `--tools`, `--setting-sources`, `OPENCODE_CONFIG_CONTENT`.
- Mechanics do emit what parse or kill correctness needs, even if it looks like policy: claude
  `--verbose`, opencode `--standalone`, `OPENCODE_DISABLE_FILEWATCHER=1`.
- `args` go before the model and session flags. When `model` is set, the package strips the caller's
  model flag from `args` for every agent (pi, claude, agy `--model`; codex, opencode `-m/--model`); when
  `thinking` is set, the caller's thinking flag (pi `--thinking`, claude and agy `--effort`). Both
  `--flag v` and `--flag=v` go, and a one-letter flag's attached `-mv` (0.3.4); `args` are read left to right,
  so a stripped flag's value is never read as a flag. So `model` and `thinking` win with exactly one flag each (codex `-m`
  cannot repeat; pi and claude took the last only by chance). Unset, `args` pass through untouched. A
  caller's codex `-c model_reasoning_effort=…` stays: `-c` carries every config key.
- Knowledge about policy (agy deny kinds, codex `-c` keys on resume, claude hooks) is shared as text in
  `docs/agents.md`, not as presets. Reconsider presets only when two consumers carry the same fragment
  for a month.
- ACP: the agent's ACP argv refuses some print flags (`agy acp` exits on `--model`, `--effort`,
  `--settings`). The package turns model and thinking into ACP config options and strips the model and
  effort flags from `args` (also when `model` and `thinking` are unset). It never strips `--settings`: a caller's deny must fail
  loudly, not vanish.

## 4. Contract (v0.3)

v0.2 only adds: the optional `thinking`, `callerSession` and `live` call options, `Adapter.live`, `acp`,
`protect` and the new `./proc` helpers. Every 0.1 call gives the same result.
v0.3 only adds: the optional `noSession` call option, `Adapter.fold()`, the `toolSeen` and `tornLine` facts,
claude's killed-run `final` and `cleanAgyConversation` in `./proc`. Every 0.2 call gives the same `command()`;
`parse()` gives the same values plus the new facts, and a claude run without a `result` now has a `final`.

```ts
export type AgentName = "pi" | "claude" | "agy" | "opencode" | "codex";
export type Thinking = "low" | "medium" | "high";

export interface CallOptions {
  sessionId: string;             // "" with resume false: the agent assigns the id (agy, codex, opencode)
  resume: boolean;               // the caller's intent; the package never guesses and does no I/O
  model?: string;
  schema?: string;               // JSON Schema text; used only where the CLI checks it (claude --json-schema)
  args?: string[];               // the caller's policy flags
  env?: Record<string, string>;  // the caller's policy env
  prompt: string;
  thinking?: Thinking;           // opencode needs `model` (a model variant); without one it is dropped
  callerSession?: boolean;       // opencode only: `--session <sessionId>` on every call, never `--fork`; the id starts
                                 // with "ses"; resume is ignored for argv; other agents ignore it
  live?: boolean;                // the agent's live transport (Adapter.live) instead of print mode; the caller keeps
                                 // stdin open; throws for an agent without live
  noSession?: boolean;           // a run nobody resumes: pi --no-session, claude --no-session-persistence (in the
                                 // session flag's place); agy, codex, opencode get a first call's argv. sessionId is
                                 // ignored; throws with resume or callerSession
}

export interface Command {
  bin: string;                   // default binary name; the caller may replace it with a resolved path
  args: string[];
  env: Record<string, string>;   // mechanics env + CallOptions.env; apply on top of agentEnv()
  stdin: string | null;          // text to write, then close; null: open no pipe (keeps an argv option additive).
                                 // With live: the first text to write, and the pipe stays open (stdin codec: the
                                 // prompt's line + "\n"; ACP: "")
}

export interface Usage {
  input: number;                 // every prompt token of this run, cache reads and writes included
  output: number;                // every generated token of this run, reasoning included
  cost: number | null;           // USD for this run; null = not reported; 0 is a real value
}

export interface Parsed {
  completed: boolean;            // the agent's own end event was seen
  error: string | null;          // the agent's own verdict; completed && !error is success
  final: string;                 // all final texts joined (claude can emit several results)
  answer: string;                // the last final message alone
  structured?: unknown;          // set by agents that check the schema themselves
  schemaFailed?: boolean;
  sessionId?: string;            // as the stream reports it; also for a killed run when the first event has it
  newSession?: boolean;          // the agent found no session and started an empty one
  denied: string[];              // refused tools: reported, not a failure
  usage: Usage | null;
  plainTail: string;             // the last 5 non-JSON lines: login, flag and setup failures
  toolSeen?: boolean;            // a tool call or result was seen anywhere in the run; set by pi, claude and agy print;
                                 // undefined (not reported: "maybe") for codex, opencode and ACP
  tornLine?: boolean;            // a line starting with "{" was not JSON; set for every agent
}

export interface Fold {          // one per run
  push(line: string): Record<string, unknown> | null;  // one line without "\n"; the event when it is JSON, else null
  parsed(): Parsed;              // the result so far; a fresh object each call; changes nothing
}

export interface Caps {
  usageScope: "run" | "session"; // "session": the CLI reports only a session total (codex)
  schemaFlag: boolean;           // the CLI checks a schema itself; else the caller adds its own prompt suffix
  cleanExit: boolean;            // the final event does not count when the agent exits non-zero, by a signal, or unobserved with a stop (opencode)
}

export interface StdinLive {       // pi (rpc), claude (stream-json input)
  kind: "stdin";
  line(text: string): string;        // one JSON line, without the newline
  read(e: Record<string, unknown>): string | null;  // the text of a user message the agent echoes as taken
  settled(e: Record<string, unknown>): boolean;     // the agent is idle until the next line
}
export interface AcpLive {         // agy
  kind: "acp";
  config(o: CallOptions): Record<string, string>;   // config options in key order, set before the first prompt
}

export interface Adapter {
  caps: Caps;
  command(o: CallOptions): Command;  // pure
  parse(out: string): Parsed;        // pure; stdout and stderr together, matched per line
  fold(): Fold;                      // pure; parse(out) = a fold fed every line of out.split("\n"), then parsed()
  live?: StdinLive | AcpLive;        // pi, claude: stdin; agy: acp; codex, opencode: none
}
export const agents: Record<AgentName, Adapter>;
export function protect(prompt: string): string;  // a leading space before a prompt that starts with -, @ or /

// src/acp.ts: the shared protocol. The caller adds jsonrpc "2.0" and its own id, and matches the answers.
export interface AcpRequest { method: string; params: Record<string, unknown> }
export const acp: {
  initialize(): AcpRequest;                            // { protocolVersion: 1, clientCapabilities: {} }
  open(cwd: string, sessionId?: string): AcpRequest;   // session/new { cwd, mcpServers: [] }; with an id session/load
  setConfig(sessionId: string, configId: string, value: string): AcpRequest;  // session/set_config_option
  prompt(sessionId: string, text: string): AcpRequest; // session/prompt
};

export interface Ending {          // what the caller's spawn loop observed
  spawnError?: string;
  stop?: string;                   // the caller's own label: "killed", "timeout", "idle_timeout", ...
  code: number | null;             // code and signal both null: the exit was not observed
  signal: string | null;
}
export type OutcomeKind = "ok" | "spawn_error" | "session_lost" | "stopped" | "agent_error" | "no_final_event";
export function decide(agent: AgentName, o: { resume: boolean }, end: Ending, p: Parsed): OutcomeKind;
```

- `parse` must work without `command()`: pi-projects' live opencode builds its own argv. pi-tick calls
  `command()` for pi, claude and agy with only its policy as `args` (0.3 spec), and does not call `decide`.
- From 0.2 `parse` takes both streams of an agent with ACP: a `jsonrpc` line marks ACP.
- `decide` returns a kind only. Each consumer words its own message (their tests assert different text).
- `protect()` is exported from 0.2 (a caller's own argv, e.g. pi-projects' live opencode). Live lines are not
  protected (as pi-projects). `newSessionId()` stays in pi-projects.
- `command()` argv order: fixed flags, caller `args`, model, thinking, schema, session (claude live adds its
  input flags last).
- ACP `parse`: `completed` from the last prompt answer (`stopReason`) or error answer, undone by later
  output (a superseded prompt); the answer is the text after the last tool call and the last prompt answer
  (0.3.4: a later prompt's text no longer joins an earlier answer's); usage is set once a prompt
  answer carried it, also for an unfinished run. Error text: `max_tokens` = "response truncated…", another
  stop reason = "the run ended with reason <r>", a JSON-RPC error = its message, else "ACP error".
- `./proc` exports: `agentEnv(base?)`, `treeGroups`, `killTree(pid, graceMs?)`, `keepAwake`; from 0.2
  `isPidAlive(pid)`, `processStart(pid)`, `isSameProcess(pid, start)` (not for kills), `isProvenProcess(pid,
  start)` (for kill paths), `claudeSessionExists(sessionId, home?, configDir?)` (I/O, so not in `command()`; false for an empty id, one
  with `/`, `\` or `..`, or an unreadable folder);
  from 0.3 `cleanAgyConversation(id, { bin?, cwd?, env?, timeoutMs? })`: `<bin> conversations clean --yes <id>`
  (defaults `agy`, `agentEnv()`, 10 s, SIGKILL on timeout). An id not matching `^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$`
  is refused before any spawn (without an id agy deletes every conversation). Never rejects: null when deleted,
  else the reason; the caller words its own message.
- `fold()` (0.3): each table entry has a per-run state (`event`, optional `plain`, `parsed`) behind one shared
  line reader, which keeps `plainTail` and `tornLine`. The state does not grow with the stream, except agy's ACP
  lines, which `parseAcp` needs whole. `push` returns the event so a caller can keep its own rules (pi-tick's pi
  `toolUse` and RPC end rules) on the same lines. `parsed()` is a deep copy: a snapshot does not change later.
- `toolSeen` (0.3) is latched: pi a `tool_execution_*` event, a message (or one of `messages[]`) with role
  `tool`/`toolResult`, stopReason `toolUse` or a `toolCall`/`tool_use` part, a non-empty `toolResults`, or a
  tool-call `assistantMessageEvent`; claude an assistant `tool_use` block or a `result` with permission denials;
  agy print a `tool` step. It is a fact for the caller's retry rule, never part of the verdict.

### Outcome precedence

1. `spawn_error`.
2. `session_lost`: `resume && newSession`. pi answers normally from an empty session, so this must come
   before `ok`.
3. `ok`: `completed && !error`; with `caps.cleanExit` also exit 0, or an unobserved exit (code and signal
   null) without a stop. A finished answer stands even when a kill or deadline came after it.
4. `stopped`: the caller's stop label. Beats the error text agy and codex print on SIGTERM.
5. `agent_error`: `parsed.error`.
6. `no_final_event`: with the exit code or signal and `plainTail`.

Caller-only causes wrap this call: pi-projects' stop marker, setup and lost wrapper; potok's
`schema_invalid`. pi-tick does not call `decide` (§8 item 6).

## 5. Usage semantics

`usage` is this run's tokens: input with cache, output with reasoning, cost in USD or null. `usage` is
null when the stream reports none.

- codex reports only the session total (`caps.usageScope: "session"`); the caller subtracts or shows it
  as a total.
- agy's `result.usage` is cumulative; the parser sums this run's finished `agent_response` steps.
  `output_tokens` already includes `thinking_tokens` (recorded: input 13287 + output 97 = total 13384,
  thinking 50); never add thinking again.
- pi: sum over all `message_end` events of the run, with cache and cost.
- claude: per-call cost from `model_usage_since_last_result[*].costUSD` (`total_cost_usd` is cumulative).
- ACP: the sum of every `session/prompt` answer's usage (each covers only its own model calls); input
  with cached read and write. agy: `outputTokens` already includes `thoughtTokens` (recorded: 11132 +
  166 = 11298, thought 106). Whether that holds for another agent is checked on its recording.

## 6. Seams for later additions

Each addition lands in the package phase just before its consumer migrates and must not change what
earlier callers see. Anything that does not fit a seam is a breaking change and needs its own decision.

- New call options are optional `CallOptions` fields with today's behaviour as default. Done:
  `thinking`, `live`, `callerSession` (pi-projects, 0.2); `noSession` (pi-tick, 0.3).
- New facts are optional `Parsed` fields. Done: `toolSeen` and `tornLine` (pi-tick retry rule, 0.3). A new
  fact must not change a verdict earlier callers see (pi-tick's "pi `toolUse` is an error" stays in pi-tick).
- Live delivery is an optional `live` field on the table entry. Protocol code only there, running state
  in the caller, never mixed into `parse`. Two shapes: the stdin codec (`line`, `read`, `settled`; pi,
  claude) and ACP (pure request builders; the caller owns ids and matching). ACP is one module shared by
  the agents that speak it; an agent's entry adds only its ACP argv and config-option names. Print mode
  stays the default; the caller picks ACP per call. agy gets ACP in 0.2; opencode (`opencode acp`, 2.4.4)
  gets an entry only when a consumer uses it.
- Incremental parsing is a second entry point next to `parse`: `fold()`, a per-run fold over lines, with
  `parse` defined as feeding it every line (0.3). The corpus asserts both agree at every line.
- New process helpers are new `./proc` exports.

## 7. Package shape

- npm `@gscode1/agent-adapters`, repo `gscode1/agent-adapters`, public, MIT.
- `src/agents.ts` (table), `src/acp.ts` (ACP builders and parser), `src/scan.ts` (the line reader behind
  `fold`/`parse` and value readers shared by both), `src/outcome.ts` (`decide`), `src/proc.ts`, `src/index.ts`. Exports: `.` (table,
  types, `decide`, `acp`, `protect`) and `./proc`. A fixture path export may be added for consumers' own tests.
- Build: `tsc` to `dist/*.js` + `.d.ts`, ES2022 ESM, `"type": "module"`, `engines.node >= 20.6`, no
  `node:` API newer than Node 20.
- Versioning: semver, `0.x` until pi-tick has migrated (breaking = minor bump in `0.x`), `1.0.0` after.
  Consumers pin exactly. No run-time CLI version gate; `fixtures/versions.json` records what was tested.
- Corpus and tests: every fixture against its expected `Parsed`; every fixture truncated at each line
  never throws and never reports success without the end event, a fold read after every line agrees with
  `parse` of the text so far, and a line cut inside sets `tornLine`; golden `command()` output per agent
  for first call, resume, model, schema, `args`, `env`; `agentEnv` keep/drop lists; `killTree` against a
  child that ignores TERM and a grandchild in its own group; the `decide` precedence table, including
  "resume, newSession, completed, no error → session_lost".
- `scripts/smoke.mjs <agent> [--record]`: real CLI in a temp dir on a cheap model: first call, resume,
  bad model, resume of a missing session, kill mid-run, a refused tool; live (pi, claude): start, one
  mid-turn message, settle; ACP (agy): start and steer, load, load of a missing session, the deny probe. By hand on every CLI upgrade and
  before each minor release.

## 8. Decisions

1. Extract into one package, built first, seeded from potok; consumers migrate one at a time: potok,
   then pi-projects, then pi-tick (operator, 2026-12-07).
2. v0.1 = contract + print-mode adapters for all five agents. Consumer-specific capabilities land just
   before that consumer migrates (operator).
3. Policy argv stays per tool; mechanics argv moves with the parser. Amends potok `docs/design.md:323`
   and pi-projects `docs/midturn-pp-send.md` §8 in their migration PRs (operator).
4. Name `@gscode1/agent-adapters`, public npm (operator).
5. The pinned dependency does not count toward a consumer's line budget; each budget drops by the lines
   that leave, set in the migration PR from real numbers (coordinator, delegated by operator).
6. Phases 0 and 1 start now; potok is tagged v1 before it migrates. Development of the three consumers
   is frozen until the package work is done (operator).
7. opencode in pi-projects keeps its caller-chosen `ses_` id without `--fork`, via `callerSession` in
   0.2; potok's scheme (opencode assigns the id, resume with `--fork`) is the default (Fable, accepted).
8. pi-projects print turns move the prompt to stdin; no prompt-in-argv option. Its Rex remote op is
   renamed so an older host refuses. Live opencode keeps its own argv (Fable, accepted).
9. pi-tick 0.6.0 takes summed pi usage with cache and cost, the env scrub for pi/claude/agy children
   only, and tree kill. It keeps its own outcome order and exit codes 124/143 and does not call
   `decide` (Fable, accepted).
10. potok's `run()` stays in potok; spawn loops are per consumer (Fable, accepted).
11. `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT`, `OPENCODE_CONFIG_DIR`, `OPENCODE_PERMISSION` are potok
    policy, not nesting markers: they are not in the shared `agentEnv`.
12. Budget for 0.1: about 650 source and 700 test lines.
13. ACP is mechanics and a shared protocol, not an agy feature: request builders and the parser land in
    0.2, with `live` allowed two shapes (stdin codec and ACP) and agy as the first ACP agent; other
    agents opt in by an entry when a consumer needs it. The JSON-RPC client stays in pi-projects. MCP
    cannot be denied under `agy acp` (agy #1966): pi-projects' accepted risk, expected to be fixed in
    agy; the package passes `args` through untouched so the deny returns without a release (operator,
    2026-12-07).
14. Budget for 0.2: about 800 source and 850 test lines (operator, 2026-12-07).
15. Budget for 0.3: about 850 source and 900 test lines (coordinator, delegated by operator, 2026-12-07).
    The 0.3 spec's open questions were decided by the coordinator the same day: no pi `toolUse` error, no
    pi RPC end rules and no denied command text in the package (they stay in pi-tick); claude's killed-run
    `final` is the last assistant text; no codex `--ephemeral`.
16. An `Ending` with code and signal both null means the exit was not observed. For a `cleanExit` agent a
    finished answer then stands unless a stop is set (pi-projects' lost wrapper; potok never passes it
    without `spawnError`). 0.3.2 (Fable, accepted by the coordinator, 2026-12-08).
17. The package strips the caller's model/thinking flags from `args` when `model`/`thinking` is set
    (§3); a call with both gives one flag where it gave two. 0.3.3 (operator, 2026-12-08).
