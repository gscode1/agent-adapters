// The adapter table: one plain entry per agent (docs/design.md §4). Mechanics only: the caller's policy comes in
// as CallOptions.args and env. Per-CLI facts behind each entry: docs/agents.md.
// from potok src/agents.ts@df369e7
import { parseAcp } from "./acp.ts";
import { num, obj, reader, str, TRUNCATED, type Json, type State } from "./scan.ts";

export type AgentName = "pi" | "claude" | "agy" | "opencode" | "codex";
export type Thinking = "low" | "medium" | "high";

export interface CallOptions {
  sessionId: string; // "" with resume false: the agent assigns the id (agy, codex, opencode)
  resume: boolean; // the caller's intent; the package never guesses and does no I/O
  model?: string;
  schema?: string; // JSON Schema text; used only where the CLI checks it (claude --json-schema)
  args?: string[]; // the caller's policy flags
  env?: Record<string, string>; // the caller's policy env
  prompt: string;
  thinking?: Thinking; // opencode needs `model` (a model variant); without one it is dropped
  callerSession?: boolean; // opencode only: `--session <sessionId>` on every call, never `--fork`; the id starts with "ses"
  live?: boolean; // the agent's live transport (Adapter.live) instead of print mode; throws for an agent without one
  // A run nobody resumes: pi --no-session, claude --no-session-persistence; the others get a first call's argv.
  // sessionId is ignored; throws with resume or callerSession.
  noSession?: boolean;
}

export interface Command {
  bin: string; // default binary name; the caller may replace it with a resolved path
  args: string[];
  env: Record<string, string>; // mechanics env + CallOptions.env; apply on top of agentEnv()
  // Text to write, then close; null: open no pipe. With live: the first text to write, and the pipe stays open
  // (stdin codec: the prompt's line + "\n"; ACP: "").
  stdin: string | null;
}

export interface Usage {
  input: number; // every prompt token of this run, cache reads and writes included
  output: number; // every generated token of this run, reasoning included
  cost: number | null; // USD for this run; null = not reported; 0 is a real value
}

export interface Parsed {
  completed: boolean; // the agent's own end event was seen
  error: string | null; // the agent's own verdict; completed && !error is success
  final: string; // all final texts joined (claude can emit several results)
  answer: string; // the last final message alone
  structured?: unknown; // set by agents that check the schema themselves
  schemaFailed?: boolean;
  sessionId?: string; // as the stream reports it; also for a killed run when the first event has it
  newSession?: boolean; // the agent found no session and started an empty one
  denied: string[]; // refused tools: reported, not a failure
  usage: Usage | null;
  plainTail: string; // the last 5 non-JSON lines: login, flag and setup failures
  toolSeen?: boolean; // a tool call or result was seen; pi, claude, agy print (else not reported: maybe)
  tornLine?: boolean; // a line starting with "{" was not JSON (a kill tore it); every agent
}

// Incremental parsing: one per run. parse(out) is a fold fed every line of out.
export interface Fold {
  push(line: string): Record<string, unknown> | null; // one line without "\n"; the event when it is JSON, else null
  parsed(): Parsed; // the result so far; a fresh object, and changes nothing
}

export interface Caps {
  usageScope: "run" | "session"; // "session": the CLI reports only a session total (codex)
  schemaFlag: boolean; // the CLI checks a schema itself; else the caller adds its own prompt suffix
  cleanExit: boolean; // the final event does not count when the agent exits non-zero, by a signal, or unobserved with a stop (opencode)
}

export interface Adapter {
  caps: Caps;
  command(o: CallOptions): Command; // pure
  parse(out: string): Parsed; // pure; stdout and stderr together, matched per line
  fold(): Fold; // pure; parse() line by line, for a caller that reads the stream as it comes
  live?: StdinLive | AcpLive; // pi, claude: stdin; agy: acp; codex, opencode: none
}

// Live delivery over stdin: the caller writes line(text) + "\n" during the run and keeps the running state.
export interface StdinLive {
  kind: "stdin";
  line(text: string): string; // one JSON line, without the newline
  read(e: Record<string, unknown>): string | null; // the text of a user message the agent echoes as taken
  settled(e: Record<string, unknown>): boolean; // the agent is idle until the next line
}

// Live delivery over ACP (src/acp.ts): the caller's client sends the requests.
export interface AcpLive {
  kind: "acp";
  config(o: CallOptions): Record<string, string>; // config options in key order, set before the first prompt
}

// from potok src/agents.ts@df369e7: a leading `-`, `@` or `/` makes the CLI read the prompt as a flag, a file or
// a command, also on stdin; a space doesn't.
export function protect(prompt: string): string {
  return /^[-@/]/.test(prompt) ? ` ${prompt}` : prompt;
}

// from pi-projects src/agents.ts@ec6494a: `--flag v` and `--flag=v`: the args without these flags, and the last value of one.
// Left to right, so a stripped flag's value is never read as a flag. A one-letter flag also goes as `-mv`.
const without = (a: string[], flags: string[]): string[] => {
  const out: string[] = [];
  let value = false; // the arg is the value of a stripped flag
  for (const x of a) {
    if (value) value = false;
    else if (flags.includes(x)) value = true;
    else if (!flags.some((f) => x.startsWith(/^-\w$/.test(f) ? f : `${f}=`))) out.push(x);
  }
  return out;
};
const flagValue = (a: string[], flag: string): string | undefined =>
  a.reduce<string | undefined>((v, x, i) => (x === flag ? (a[i + 1] ?? v) : x.startsWith(`${flag}=`) ? x.slice(flag.length + 1) : v), undefined);

// The caller's model and thinking flags go when the package sets its own: a CLI may refuse a repeat (codex -m),
// and the others take the last one only by chance.
const callerArgs = (o: CallOptions, model: string[], thinking: string[] = []): string[] =>
  without(o.args ?? [], [...(o.model ? model : []), ...(o.thinking ? thinking : [])]);

const noLive = (agent: string, o: CallOptions): void => {
  if (o.live) throw new Error(`${agent} has no live mode`);
};

const noSession = (o: CallOptions): boolean => {
  if (o.noSession && (o.resume || o.callerSession)) throw new Error("noSession cannot resume or keep a caller session");
  return !!o.noSession;
};

const cmd = (bin: string, args: string[], o: CallOptions, stdin: string, env: Record<string, string> = {}): Command => ({
  bin, args, env: { ...env, ...o.env }, stdin,
});

// from pi-projects src/agents.ts@ec6494a: steer, as a plain prompt while pi works is refused, and steer alone is
// lost once it settled. pi reads it after the current tool batch, also after a final answer.
const piLive: StdinLive = {
  kind: "stdin",
  line: (text) => JSON.stringify({ type: "prompt", message: text, streamingBehavior: "steer" }),
  read: (e) => {
    const m = obj(e.message);
    if (e.type !== "message_end" || m.role !== "user") return null;
    if (typeof m.content === "string") return m.content;
    return (Array.isArray(m.content) ? m.content : []).map(obj).filter((c) => c.type === "text").map((c) => String(c.text)).join("");
  },
  settled: (e) => e.type === "agent_settled" || (e.type === "response" && e.command === "prompt" && e.success === false),
};

// from pi-tick extensions/tick/bin/agents/pi.mjs@46cda19 (messageShowsTool, eventShowsTool): a tool execution, a
// message with a tool call or result (also inside turn_end and agent_end), or a streamed tool-call delta.
const piToolMessage = (v: unknown): boolean => {
  const m = obj(v);
  return m.role === "tool" || m.role === "toolResult" || m.stopReason === "toolUse"
    || (Array.isArray(m.content) && m.content.some((c) => ["toolCall", "tool_use"].includes(String(obj(c).type))));
};
const piTool = (e: Json): boolean => typeof e.type === "string" && (e.type.startsWith("tool_execution_")
  || piToolMessage(e.message) || (Array.isArray(e.messages) && e.messages.some(piToolMessage))
  || (Array.isArray(e.toolResults) && e.toolResults.length > 0) || /^tool_?call/i.test(String(obj(e.assistantMessageEvent).type)));

// The last assistant message is the answer; pi exits 0 on a model error.
const piState = (): State => {
  const p: Parsed = { completed: false, error: null, final: "", answer: "", denied: [], usage: null, plainTail: "" };
  let [newSession, toolSeen] = [false, false];
  return {
    event: (e) => {
      toolSeen ||= piTool(e);
      if (e.type === "session") p.sessionId ??= str(e.id);
      if (e.type === "agent_end") p.completed = true;
      // from pi-projects src/agents.ts@0a24555: a refused rpc prompt (no model, no login) never reaches agent_end.
      if (e.type === "response" && e.command === "prompt" && e.success === false) [p.completed, p.error] = [true, str(e.error) ?? "prompt refused"];
      const m = obj(e.message);
      if (e.type !== "message_end" || m.role !== "assistant") return;
      const u = obj(m.usage);
      const cost = obj(u.cost).total;
      p.usage ??= { input: 0, output: 0, cost: null };
      p.usage.input += num(u.input) + num(u.cacheRead) + num(u.cacheWrite);
      p.usage.output += num(u.output);
      if (typeof cost === "number") p.usage.cost = (p.usage.cost ?? 0) + cost;
      const text = (Array.isArray(m.content) ? m.content : []).map(obj).filter((c) => c.type === "text").map((c) => String(c.text)).join("");
      if (text) p.final = text;
      // As pi's own print mode: aborted is a failure and length means the answer was cut off.
      const stop = m.stopReason;
      p.error = stop === "error" || stop === "aborted" ? str(m.errorMessage) ?? `request ${stop}` : stop === "length" ? TRUNCATED : null;
    },
    // Only a stderr warning, coloured when forced; printed on a first run too, so decide() reads it only on resume.
    plain: (l) => void (newSession ||= /^[^{]*Warning: No project session found with id /.test(l)),
    parsed: () => ({ ...p, answer: p.final, newSession, toolSeen }),
  };
};

const pi: Adapter = {
  caps: { usageScope: "run", schemaFlag: false, cleanExit: false },
  // --session-id creates a missing session, per cwd. pi reads a piped stdin as the prompt, except in rpc mode.
  command: (o) => cmd("pi", [
    ...(o.live ? ["--mode", "rpc"] : ["-p", "--mode", "json"]), ...callerArgs(o, ["--model"], ["--thinking"]),
    ...(o.model ? ["--model", o.model] : []),
    ...(o.thinking ? ["--thinking", o.thinking] : []),
    ...(noSession(o) ? ["--no-session"] : ["--session-id", o.sessionId]),
  ], o, o.live ? `${piLive.line(o.prompt)}\n` : protect(o.prompt)),
  ...reader(piState),
  live: piLive,
};

// from pi-projects src/agents.ts@ec6494a: read after the current tool result; a line after `result` starts
// another model turn.
const claudeLive: StdinLive = {
  kind: "stdin",
  line: (text) => JSON.stringify({ type: "user", message: { role: "user", content: text } }),
  read: (e) => (e.type === "user" && typeof obj(e.message).content === "string" ? String(obj(e.message).content) : null),
  settled: (e) => e.type === "result",
};

// A background task adds a later `result` line; the last one can be a short follow-up, so all result texts are kept.
// `is_error` decides, not `subtype`: an unknown model ends with subtype "success" and is_error true.
const claudeState = (): State => {
  const usage: Usage = { input: 0, output: 0, cost: null };
  const [texts, errors, denied] = [[] as string[], [] as string[], new Set<string>()];
  let [results, schemaFailed, toolSeen, said] = [0, false, false, ""];
  let [sessionId, structured]: [string | undefined, unknown] = [undefined, undefined];
  return {
    event: (e) => {
      sessionId ??= str(e.session_id);
      // from pi-tick extensions/tick/bin/agents/claude.mjs@46cda19: tool use, and a killed run's last assistant text.
      const content = e.type === "assistant" ? obj(e.message).content : undefined;
      for (const c of (Array.isArray(content) ? content : []).map(obj)) {
        if (c.type === "tool_use") toolSeen = true;
        if (c.type === "text" && String(c.text ?? "").trim()) said = String(c.text);
      }
      if (e.type !== "result") return;
      results++;
      const u = obj(e.usage);
      usage.input += num(u.input_tokens) + num(u.cache_creation_input_tokens) + num(u.cache_read_input_tokens);
      usage.output += num(u.output_tokens);
      // total_cost_usd is cumulative over the session; this run's is per model.
      for (const m of Object.values(obj(e.model_usage_since_last_result))) {
        const c = obj(m).costUSD;
        if (typeof c === "number") usage.cost = (usage.cost ?? 0) + c;
      }
      const sub = typeof e.subtype === "string" && e.subtype !== "success" ? e.subtype : "";
      if (e.is_error || sub) {
        const why = [e.result, ...(Array.isArray(e.errors) ? e.errors : [])].filter(Boolean).join("; ");
        errors.push(sub ? `${sub}: ${why}`.trim() : why || "is_error");
      }
      const denials = Array.isArray(e.permission_denials) ? e.permission_denials : [];
      for (const d of denials) denied.add(String(obj(d).tool_name));
      toolSeen ||= denials.length > 0;
      const text = String(e.result ?? "");
      if (text) texts.push(text);
      // A follow-up result has no structured_output.
      if (e.structured_output != null) structured = e.structured_output;
      schemaFailed ||= /structured_output/.test(String(e.subtype)); // error_max_structured_output_retries
    },
    // Without a result (killed), the last assistant text is the best answer there is.
    parsed: () => ({
      completed: results > 0, error: errors.length ? errors.join("; ") : null,
      final: results ? texts.join("\n\n") : said, answer: results ? (texts.at(-1) ?? "") : said,
      structured, schemaFailed, sessionId, denied: [...denied], usage: results ? usage : null, plainTail: "", toolSeen,
    }),
  };
};

const claude: Adapter = {
  caps: { usageScope: "run", schemaFlag: true, cleanExit: false },
  // --verbose: stream-json needs it. --session-id fails on an existing session, --resume on a missing one.
  command: (o) => cmd("claude", [
    "-p", "--output-format", "stream-json", "--verbose", ...callerArgs(o, ["--model"], ["--effort"]),
    ...(o.model ? ["--model", o.model] : []),
    ...(o.thinking ? ["--effort", o.thinking] : []),
    ...(o.schema ? ["--json-schema", o.schema] : []),
    ...(noSession(o) ? ["--no-session-persistence"] : [o.resume ? "--resume" : "--session-id", o.sessionId]),
    ...(o.live ? ["--input-format", "stream-json", "--replay-user-messages"] : []),
  ], o, o.live ? `${claudeLive.line(o.prompt)}\n` : protect(o.prompt)),
  ...reader(claudeState),
  live: claudeLive,
};

// The last agent_message is the answer. A top-level `error` can be a retry the turn survives, so turn.completed clears
// it; `error` items are config warnings. Usage is cumulative over the session.
const codexState = (): State => {
  const p: Parsed = { completed: false, error: null, final: "", answer: "", denied: [], usage: null, plainTail: "" };
  return {
    event: (e) => {
      const item = obj(e.item);
      if (e.type === "thread.started") p.sessionId = str(e.thread_id);
      else if (e.type === "item.completed" && item.type === "agent_message") p.final = String(item.text ?? "");
      else if (e.type === "error") p.error = str(e.message) ?? "codex error";
      else if (e.type === "turn.failed") [p.error, p.completed] = [str(obj(e.error).message) ?? p.error ?? "turn failed", true];
      else if (e.type === "turn.completed") {
        const u = obj(e.usage);
        // input_tokens includes the cached ones, output_tokens the reasoning ones; no cost.
        [p.error, p.completed, p.usage] = [null, true, { input: num(u.input_tokens), output: num(u.output_tokens), cost: null }];
      }
    },
    parsed: () => ({ ...p, answer: p.final }),
  };
};

const codex: Adapter = {
  caps: { usageScope: "session", schemaFlag: false, cleanExit: false },
  // codex assigns the thread id, so sessionId is only used to resume. `-`: the prompt is on stdin.
  command: (o) => (noLive("codex", o), noSession(o), cmd("codex", [
    "exec", ...(o.resume ? ["resume"] : []), "--json",
    // -m may not repeat and beats -c model=. A caller's -c model_reasoning_effort stays: -c carries every config key.
    ...callerArgs(o, ["-m", "--model"]), ...(o.model ? ["-m", o.model] : []),
    ...(o.thinking ? ["-c", `model_reasoning_effort=${JSON.stringify(o.thinking)}`] : []),
    ...(o.resume ? [o.sessionId] : []), "-",
  ], o, o.prompt)),
  ...reader(codexState),
};

// `result` ends the run. Its usage is cumulative over the conversation, so this run's comes from its finished
// agent_response steps; output_tokens already includes the thinking tokens. No cost. ACP lines (jsonrpc) are kept
// for parseAcp, which needs the whole run.
const agyState = (): State => {
  const p: Parsed = { completed: false, error: null, final: "", answer: "", denied: [], usage: null, plainTail: "" };
  const rpc: Json[] = [];
  let [step, toolSeen]: [unknown, boolean] = [undefined, false];
  return {
    event: (e) => {
      if (e.jsonrpc === "2.0") return void rpc.push(e);
      const s = obj(e.step_update);
      const r = obj(e.result);
      // init comes first, so a killed run still has its id; an early error's result has "".
      p.sessionId = str(e.conversation_id) ?? str(r.conversation_id) ?? p.sessionId;
      // from pi-tick extensions/tick/bin/agents/agy.mjs@46cda19
      toolSeen ||= s.step_type === "tool";
      if (s.step_type === "agent_response") {
        // The text streams as deltas per step; it is the answer of a run killed before its result.
        if (typeof s.text_delta === "string") [p.final, step] = [step === s.step_index ? p.final + s.text_delta : s.text_delta, s.step_index];
        if (s.state !== "DONE") return;
        const u = obj(s.usage);
        p.usage ??= { input: 0, output: 0, cost: null };
        p.usage.input += num(u.input_tokens) + num(u.cache_read_tokens);
        p.usage.output += num(u.output_tokens);
      } else if (e.event === "result") {
        [p.final, p.completed] = [String(r.response ?? ""), true];
        p.error = r.status === "SUCCESS" ? null : String(r.error || r.status || "agy error");
      }
    },
    parsed: () => (rpc.length ? parseAcp(rpc, "") : { ...p, answer: p.final, toolSeen }),
  };
};

const agy: Adapter = {
  caps: { usageScope: "run", schemaFlag: false, cleanExit: false },
  // agy assigns the conversation id. It ignores a plain piped stdin; a bare -p takes the next argument, hence `-p=`.
  // Live is `agy acp`, which exits with its usage on --model and --effort: they become config options (live.config).
  // A caller's --settings stays: `agy acp` refuses it (1.5.25), and a deny must fail loudly, not vanish (design §3).
  command: (o) => (noSession(o), o.live) ? cmd("agy", ["acp", ...without(o.args ?? [], ["--model", "--effort"])], o, "") : cmd("agy", [
    "--input-format", "stream-json", "--output-format", "stream-json", ...callerArgs(o, ["--model"], ["--effort"]),
    ...(o.model ? ["--model", o.model] : []),
    ...(o.thinking ? ["--effort", o.thinking] : []),
    ...(o.resume ? ["--conversation", o.sessionId] : []), "-p=",
  ], o, `${JSON.stringify({ event: "user", message: { role: "user", content: o.prompt } })}\n`),
  ...reader(agyState),
  // from pi-projects src/agents.ts@ec6494a: the model first; agy splits a variant id (gemini-4-hydrogen-low) into
  // model and thought_level (1.5.25).
  live: {
    kind: "acp",
    config: (o) => {
      const [model, effort] = [o.model ?? flagValue(o.args ?? [], "--model"), o.thinking ?? flagValue(o.args ?? [], "--effort")];
      return { ...(model ? { model } : {}), ...(effort ? { thought_level: effort } : {}) };
    },
  },
};

// No end event: the run is over when the last step event is a step_finish for another reason than tool calls, or an
// error.
const opencodeState = (): State => {
  const p: Parsed = { completed: false, error: null, final: "", answer: "", denied: [], usage: null, plainTail: "" };
  let message: unknown;
  let last: Json | undefined;
  return {
    event: (e) => {
      const part = obj(e.part);
      p.sessionId ??= str(e.sessionID);
      if (["step_start", "tool_use", "step_finish", "background_wait", "error"].includes(String(e.type))) last = e;
      if (e.type === "text" && part.text) {
        // a message's text parts together; the last message with text is the answer
        p.final = part.messageID === message ? p.final + String(part.text) : String(part.text);
        message = part.messageID;
      } else if (e.type === "step_finish") {
        const t = obj(part.tokens);
        const cache = obj(t.cache);
        p.usage ??= { input: 0, output: 0, cost: null };
        p.usage.input += num(t.input) + num(cache.read) + num(cache.write);
        p.usage.output += num(t.output) + num(t.reasoning);
        if (typeof part.cost === "number") p.usage.cost = (p.usage.cost ?? 0) + part.cost;
      }
    },
    parsed: () => {
      const reason = last?.type === "step_finish" ? obj(last.part).reason : undefined;
      const error = last?.type === "error" ? str(obj(last.error).message) ?? "opencode error" : reason === "length" ? TRUNCATED
        : reason !== undefined && reason !== "stop" && reason !== "tool-calls" ? `the run ended with reason ${String(reason)}` : null;
      return { ...p, completed: error !== null || reason === "stop", error, answer: p.final };
    },
  };
};

const opencode: Adapter = {
  // A killed run can contain a `stop` step; a background job can follow it, and opencode waits for it to exit.
  caps: { usageScope: "run", schemaFlag: false, cleanExit: true },
  // --standalone: a private server under this process, so killTree reaches its tools. opencode assigns the id;
  // a resume forks it, as a plain --session creates a missing one (callerSession wants exactly that). The file
  // watcher walks / and $HOME first (40 s). Thinking picks the model's variant, so it needs a model.
  command: (o) => (noLive("opencode", o), noSession(o), cmd("opencode", [
    "run", "--standalone", "--format", "json", ...callerArgs(o, ["-m", "--model"]),
    ...(o.model ? ["-m", o.thinking ? `${o.model}#${o.thinking}` : o.model] : []),
    ...(o.callerSession ? ["--session", o.sessionId] : o.resume ? ["--session", o.sessionId, "--fork"] : []),
  ], o, protect(o.prompt), { OPENCODE_DISABLE_FILEWATCHER: "1" })),
  ...reader(opencodeState),
};

export const agents: Record<AgentName, Adapter> = { pi, claude, codex, agy, opencode };
