# Per-CLI facts

What each CLI does in headless use, as verified by the consumers. Each fact names the CLI version it
was seen on. Flags here are a guide; the golden `command()` tests are the truth. When a CLI upgrade
changes a fact, re-record with `scripts/smoke.mjs --record` and update this page in the same PR. `.potok/agent_releases.yaml`
checks new releases' notes against this page and the code (see AGENTS.md, `agent-versions.json`).

Sources: potok `src/agents.ts`, `docs/design.md` (`df369e7`); pi-projects `src/agents.ts`,
`docs/design.md`, `docs/midturn-pp-send.md` (`0a24555`;
agy ACP from `ec6494a`); pi-tick `extensions/tick/bin/agents/*.mjs` and `test/fixtures/` (`46cda19`, 0.3).
Marked **M** = mechanics (package), **P** = policy (caller), **R** = a difference between the consumers'
parsers, decided in the phase 1 reconciliation (2026-12-07); the corpus and `test/parse.test.ts` hold each
decision.

## Common

- **M** A prompt starting with `-`, `@` or `/` is read as a flag, a file or a command, also on stdin;
  a leading space prevents it (`protect`). claude swallows a leading `/` even with
  `--disable-slash-commands` (2.1.333).
- **M** Spawn throws E2BIG synchronously for a prompt in argv over 128 KiB on Linux (~1 MiB macOS).
  Hence prompts on stdin.
- **M** The agent may spawn commands in their own process groups (claude runs each Bash command in its
  own group). `killTree` lists every descendant's group before SIGTERM (children reparent to pid 1 once
  the agent dies), waits a grace period, lists again, then SIGKILL. Root's own group only if root leads
  it; else that group is the caller's, and root and its descendants in it are signalled by pid. Root's pid is
  always signalled too, so a failed `ps` still kills a root that does not lead its group (0.3.4). Root 0, 1,
  a non-integer or the caller's own pid is refused: nothing is signalled (`kill(-1)` reaches every process).
- **M** Nesting markers make a nested agent misbehave (claude fails to authenticate under `CLAUDECODE`).
  `agentEnv` drops: `CLAUDECODE`, `AI_AGENT`, `AGENT`, `OPENCODE`, `OPENCODE_SESSION_ID`,
  `OPENCODE_TERMINAL`, `PI_CODING_AGENT`, `PI_SESSION_ID`, `PI_SESSION_FILE`, `CLAUDE_CODE_*`,
  `PI_CODING_AGENT_*`, `CODEX_{CI,SESSION_ID,THREAD_ID,TOOL_CALL_ID,VERSION,SANDBOX*}`,
  `ANTIGRAVITY_{AGENT,AGENTAPI_EXE,CONVERSATION_ID,CSRF_TOKEN,LS_ADDRESS,LS_VERSION,SOURCE_METADATA,TRAJECTORY_ID}`,
  `GIT_DIR` and related git variables; sets `GIT_TERMINAL_PROMPT=0`. Keeps logins:
  `CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_CODE_USE_*` (not `*_FILE_DESCRIPTOR`), and from 0.3.4
  `CLAUDE_CODE_{OAUTH_REFRESH_TOKEN,SKIP_BEDROCK_AUTH,SKIP_VERTEX_AUTH,CLIENT_CERT,CLIENT_KEY,CLIENT_KEY_PASSPHRASE,API_KEY_HELPER_TTL_MS}`
  (Bedrock/Vertex auth skips, mTLS client certificate, OAuth refresh, apiKeyHelper TTL), `PI_CODING_AGENT_DIR`,
  `PI_CODING_AGENT_SESSION_DIR`. Source: potok `src/proc.ts:84-88`, minus the `OPENCODE_CONFIG*`/
  `OPENCODE_PERMISSION` names (design §8 item 11).
- **M** Two concurrent runs resuming one session are not refused: pi and claude silently fork the
  session tree. Callers must hold one run per session.
- **M** SIGKILL mid-stream leaves valid session files (the partial reply is lost). A torn last JSON line
  is skipped by the parser and sets `tornLine` (0.3).
- **R** `usage` is null when the stream reports no usage (potok returned zeros for pi, agy and opencode);
  `cost` is null unless the stream has a cost field, and a reported 0 stays 0.

## pi (1.8.0)

- **M** An unknown model is only a stderr line, `Error: Model "<m>" not found.`, and exit 1 →
  `no_final_event` with `plainTail` (smoke 1.8.0).
- **P** The json stream echoes the system prompt, which holds every context file pi found (up to
  `$TMPDIR/AGENTS.md` above a temp dir) and the skills list: a transcript or a recording carries them
  unless the caller passes `--no-context-files --no-skills --no-prompt-templates`.

- **M** Print: `pi -p --mode json --session-id <id> [--model m] [--thinking t]`, prompt on stdin (pi
  reads a piped stdin as the prompt outside rpc mode). `--session-id` creates the session if missing,
  per cwd. A caller's `--model`/`--thinking` is stripped when `model`/`thinking` is set.
- **M** On a resume of a missing session pi prints `Warning: No project session found with id '<id>';
  creating a new session with that id.` on stderr and runs on. It prints the same on **every first
  run** too, so it is an error only when the caller says `resume` (`session_lost`). Match per line,
  tolerant of colour codes.
- **M** Parse: answer = last assistant `message_end` text; `completed` = `agent_end`; usage = sum of
  all `message_end` usage: input + cacheRead + cacheWrite, output, `cost.total`. stopReason `error` or
  `aborted` is an error; `length` = "response truncated". pi exits 0 on a model error. `sessionId` from
  the `session` event.
- **R** The rpc refusal (`response` to `prompt` with `success:false`) is a finished run with its error,
  and the `newSession` warning matches per line, colour codes allowed (both from pi-projects).
- **M** rpc (live, 0.2): `--mode rpc`; stdin lines `{"type":"prompt","message":…,"streamingBehavior":"steer"}`
  for the prompt and each delivery (a plain prompt while busy is refused; a refused prompt is a
  `response` with `success:false`: completed + error). Read = user `message_end`; settled =
  `agent_settled` or a refusal. stdin EOF aborts the running turn at once (exit 0, session still
  resumable). rpc prints no `session` event, so `Parsed.sessionId` is unset (the caller chose the id). Smoke
  1.8.0 (`pi/live-steer`): a steer sent at `tool_execution_start` is echoed after the tool result and
  answered in the same run.
- **M** A leading `/` in an rpc prompt runs a prompt template when one by that name is loaded
  (`--prompt-template`, or discovery without `--no-prompt-templates`): the user message is the template's
  text. Any other `/name` (unknown, or an interactive built-in like `/model`) reaches the model as typed
  (1.8.0, 2026-12-07). Live lines are not protected, so a caller that loads templates protects its own text.
  The first prompt sent with `streamingBehavior: "steer"` (the package's `line`) still runs the template, also
  with `--no-session` (smoke 1.8.0, 2026-12-07, `live-template`: user message = the template text, answer
  `TEMPLATE-RAN`).
- **M** `--no-session` (`noSession`, 0.3) replaces `--session-id`, in print and rpc mode: no session file is
  written (smoke 1.8.0, `pi/smoke-no-session`). The json stream still has a `session` event with an id.
- **M** `toolSeen` (0.3, from pi-tick): a `tool_execution_*` event, a message with role `tool`/`toolResult`,
  stopReason `toolUse` or a `toolCall`/`tool_use` part (also inside `messages[]`), a non-empty `toolResults`,
  or a tool-call `assistantMessageEvent`. pi-tick also fails a run whose last stopReason is `toolUse`; the
  package does not (it would change the verdict for 0.1 and 0.2 callers).
- **P** `--no-extensions` (also drops built-in MCP), `--no-approve` (ignores trusted repo
  `.pi/settings.json`, which can run shell), `--no-context-files`, `--tools …`/`--no-tools`.
- pi-tick runs pi with `--no-session`, prompt in argv or rpc; it closes stdin on `agent_settled`, or 1 s
  after a final `agent_end`, or 250 ms after a response with no `agent_start`, and auto-cancels UI
  dialog requests. These RPC end rules stay in pi-tick (0.3 decision).

## claude (2.1.337; smoke 2.1.339)

- **M** `claude -p --output-format stream-json --verbose [--model m] [--effort t] [--json-schema s]
  (--session-id|--resume) <id>`, prompt on stdin. `--session-id` fails on an existing session,
  `--resume` fails on a missing one, so the caller's `resume` must be right (pi-projects checks
  `~/.claude/projects/*/<id>.jsonl`, or `$CLAUDE_CONFIG_DIR`). Flags are variadic: a prompt in argv
  needs `--`. A caller's `--model`/`--effort` is stripped when `model`/`thinking` is set.
- **M** Parse: every `result` event counts (a background task adds a later one); `final` = all result
  texts joined, `answer` = the last. `is_error` decides, not `subtype` (an unknown model gives
  `subtype: "success"` with `is_error: true`). Cost = sum of
  `model_usage_since_last_result[*].costUSD` (`total_cost_usd` is session-cumulative). Usage counts
  cache tokens. `structured_output` from the last result that has one; `schemaFailed` on
  `error_max_structured_output_retries`; `permission_denials` → `denied`.
- **M** stream-json input (live, 0.2): `--input-format stream-json --replay-user-messages`; stdin
  `{"type":"user","message":{"role":"user","content":text}}`. Read = replayed `user` with string
  content; settled = `result`. A line after `result` starts another model turn. EOF finishes the turn,
  waits for background tasks, exits 0. Prompts over 120 kB are accepted on stdin. Smoke 2.1.339
  (`claude/live-steer`): a line sent at the first `tool_use` is replayed after the tool result and answered
  in the same turn, one `result`.
- **M** `--resume` of a missing session: `result` with `error_during_execution: No conversation found with
  session ID: <id>`, exit 1 → `agent_error` (smoke 2.1.339).
- **M** `--resume <id> --tools ""` keeps the `StructuredOutput` tool of `--json-schema`.
- **M** `--no-session-persistence` (`noSession`, 0.3) in the session flag's place, before the live flags: no
  session file is written; the stream still reports a `session_id` (smoke 2.1.339, `claude/smoke-no-session`;
  `claudeSessionExists` false afterwards). Was a P line before 0.3.
- **M** `toolSeen` (0.3, from pi-tick): an assistant `tool_use` block, or a `result` with permission denials.
- **P** `--strict-mcp-config`, `--setting-sources project,local` (or `user`), `--permission-mode
  dontAsk|acceptEdits`, `--allowedTools`, `--disallowedTools Task,Agent,Monitor,CronCreate,CronDelete,
  ScheduleWakeup,RemoteTrigger`, `--tools`, `--settings '{"disableAllHooks":true}'` (project and local
  settings load hooks that run shell), `--disable-slash-commands`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`.
  Path-scoped `Write(./**)` confines writes only when user settings are dropped.
- claude's Bash refuses a plain `sleep`; real kill tests use a Python sleep.
- **R** Error text: `<subtype>: <result; errors>` when `subtype` is not `success`, else the result
  text, else `is_error` (potok; pi-projects prefixed `success:` to an unknown-model error). `denied` holds
  tool names only and is not appended to `final` (pi-projects did); pi-tick's denials carry the command,
  which stays in pi-tick (0.3 decision: no command text in `Parsed`).
- **R** A run without a `result` (killed): `final` and `answer` = the last non-blank assistant text block
  (pi-tick; potok and pi-projects returned ""), 0.3. `completed` stays false, so the verdict does not change.

## codex (0.174.0)

- **M** `codex exec [resume] --json [-m m | -c model="m"] [-c model_reasoning_effort="t"] [<thread id>] -`,
  prompt on stdin (`-`). `exec resume` has no `-s`, so sandbox settings go through `-c`. `-m` cannot
  repeat and beats `-c model=…`; strip `-m/--model` (also `-mv`, 0.3.4) from caller `args` when `model` is set. A caller's
  `-c model_reasoning_effort=…` is not stripped (`-c` carries every key). Caller
  `args` must be valid for both `exec` and `exec resume`.
- **M** codex assigns the session id: `thread.started.thread_id`.
- **M** Parse: answer = last `item.completed` `agent_message`; `turn.completed` = completed + usage;
  `turn.failed` = error. A top-level `error` can be a retry the turn survives, so `turn.completed`
  clears it; `error` items are config warnings. Usage: `input_tokens` includes cached, output includes
  reasoning, no cost; it is **cumulative over the session** (a resumed turn includes earlier turns):
  `caps.usageScope: "session"`.
- **M** Unknown session on resume: only stderr `Error:` and exit 1 → `no_final_event` with `plainTail`.
- **R** Confirmed by the smoke run on 0.174.0 (2026-12-07): the resume reported input 28780 after 14381
  for the first call. So potok double-counts a codex re-ask (`potok/src/agent.ts:262-263`); fix it in phase 2. A
  `turn.failed` without a message keeps the earlier `error` text (pi-projects).
- **P** `--ignore-user-config` (drops config.toml, MCP servers, model_provider and project trust; keeps
  login), `--skip-git-repo-check`, `--disable hooks|plugins|apps|shell_tool|unified_exec`,
  `--dangerously-bypass-approvals-and-sandbox` (workspace-write blocks a worktree's `.git` and the
  network), `-c sandbox_mode="read-only" -c approval_policy="never" …`. `--output-schema` needs
  OpenAI-strict schemas, so the schema goes in the prompt (caller's suffix). `-c 'mcp_servers={}'`
  does NOT drop user MCP servers.
- `codex app-server` with full access writes a project trust entry into `CODEX_HOME/config.toml`
  (`codex exec` writes nothing). Live mode is not built.

## agy (1.5.25)

- **M** `agy --input-format stream-json --output-format stream-json [--model m] [--effort t]
  [--conversation <id>] -p=`; stdin is one line `{"event":"user","message":{"role":"user","content":…}}`
  (plain piped stdin is ignored). A bare `-p` takes the next argument, hence `-p=` last. A caller's
  `--model`/`--effort` is stripped when `model`/`thinking` is set.
- **M** Events use the key `event`, not `type`, and nest the payload under their name. agy assigns the
  id: `init` arrives first with it, so a killed run still has one.
- **M** Parse: `result` ends the call. `result.usage` is cumulative over the conversation, so sum this
  run's `step_update` `agent_response` steps with state DONE; `output_tokens` already includes
  `thinking_tokens` (recorded: input 13287 + output 97 = total 13384, thinking 50). No cost. agy prints
  `status: ERROR` also when killed by SIGTERM (the caller's stop label wins in `decide`).
- **R** Error: any status but `SUCCESS` (potok and pi-tick; pi-projects only `ERROR`). Killed run: `final`
  = the streamed `text_delta`s of the last `agent_response` step (pi-projects and pi-tick; potok reads
  `final` only on success). Output tokens: potok's, without adding `thinking_tokens`.
- **M** Every run saves a conversation. `agy conversations clean --yes <id>` deletes it; **without an id
  it deletes all conversations**, so validate the id first: `cleanAgyConversation` (0.3, pi-tick's guard
  `^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$`). The smoke script cleans its own conversations with it (1.5.25).
- **M** `toolSeen` (0.3, from pi-tick): a `step_update` with `step_type: "tool"`. Not reported under ACP.
- **P** `--disable-slash-commands` holds for a `/` prompt on stream-json stdin (smoke 1.5.25, 2026-12-07,
  `slash`): with it, a workspace skill named by the prompt is not expanded; the model sees `/smoke-echo` as
  typed (it may still read the listed skill file itself, a `tool` step). Without it, agy expands the skill and
  the model answers at once. So the flag is what keeps a caller's `/` text literal for agy (`command()`
  does not protect the stream-json content).
- **P** `--dangerously-skip-permissions` (`--mode accept-edits` is no restriction: agy still reports
  `always-proceed`), `--disable-slash-commands`, `--settings '{"permissions":{"deny":[…]}}'`
  (print mode only). Deny rules
  match only kinds (command, read_file, write_file, read_url, execute_url, download_url, mcp,
  unsandboxed), not tool names: schedule, invoke_subagent, send_message, manage_task cannot be denied.
  A later `--settings` in caller args replaces the deny. Repo `.agents/hooks.json` and global hooks
  always run, even with every kind denied (potok refuses read-only mode for agy). `--json-schema` is
  unreliable: agy's retry wrapped a wrong answer in the schema and it passed.
- **M** ACP (pi-projects 0.7.0; package 0.2): `agy acp`, JSON-RPC lines on stdin, answers in the output.
  `initialize`; `session/new {cwd, mcpServers: []}` or `session/load {sessionId}` (also opens a `-p`
  conversation and replays it before its answer); `session/set_config_option` `model`, then
  `thought_level` (unknown value: error -32602); `session/prompt`. `--model`, `--effort` and `--settings`
  make it exit 1 with its usage (`--settings` rechecked by the deny probe, 1.5.25, 2026-12-07).
- **M** ACP parse: the last prompt answer (`stopReason`) or JSON-RPC error answer ends the run; later output
  undoes it (a superseded prompt). The answer is the text after the last tool call and the last prompt answer
  (0.3.4; before, a later prompt's text was appended to the earlier answer). Error text: `end_turn` none, `max_tokens` "response truncated…", another
  reason "the run ended with reason <r>", an error answer its message, else "ACP error". `session/load` of a
  missing session answers the error `Session not found: <id>` and agy exits 0 → `agent_error` (smoke
  1.5.25, `agy/smoke-acp-missing-session`).
- **M** A later `session/prompt` supersedes the running one: that one answers `end_turn` at once and agy
  reads the new text after the running tool (observed, not documented). Usage: sum of all prompt
  answers; `outputTokens` includes `thoughtTokens` (smoke 1.5.25: 11179 + 405 = 11584 total, 350 thought).
  No cost.
- **P** ACP: `--dangerously-skip-permissions`; without it agy sends `session/request_permission` to the
  client. No deny works under ACP (agy #1966, open; reported 1.5.18 to 1.5.24, `--settings` refused on
  1.5.25): every MCP server enabled in agy is reachable; `mcpServers: []` is only the client's list.
  pi-projects accepts this until agy fixes it. Retest on each agy upgrade with the smoke deny probe
  (`smoke.mjs agy --only acp-deny`); when it holds, callers pass their deny again. 2026-12-07, 1.5.25: still
  refused, so the MCP half (does a deny block an MCP call) could not run.

## opencode (2.4.4)

- `opencode acp` starts an ACP server (2.4.4, `--help` only). Not used by a consumer; no entry yet.

- **M** `opencode run --standalone --format json [-m m[#effort]] [--session <id> --fork]`, env
  `OPENCODE_DISABLE_FILEWATCHER=1`, prompt on stdin. `--standalone` keeps the run killable (the shared
  background service escapes kills). The filewatcher walks `/` and `$HOME` (~40 s). Thinking is a model
  variant `model#effort`, dropped without a model. A caller's `-m/--model` (also `-mv`) is stripped when `model` is set.
- **M** Sessions, default scheme (potok): opencode assigns the id; resume with `--session <id> --fork`;
  a missing session fails with "Session not found". `callerSession` (pi-projects, 0.2): `--session
  ses_<hex>` on every call, which creates a missing session silently. Ids must start with `ses`.
- **M** Parse: no end event; `completed` when a `step_finish` reason is not `tool-calls`, or on an
  `error` event; final = text of the last message (concatenated per messageID); usage = sum of
  `step_finish` tokens (input + cache read/write, output + reasoning) and cost. `caps.cleanExit`: a
  killed run can contain a `stop` step, so success also needs exit 0, or an exit nobody observed and no
  stop (pi-projects' lost wrapper, 0.3.2).
- **R** `length` finish: error "response truncated" (potok, as pi; pi-projects took it as success). A last
  `step_finish` with `tool-calls` is not the end; any other reason but `stop` is an error.
  `caps.cleanExit` as potok, plus the unobserved exit: pi-projects did not require exit 0.
- **P** With bash denied, a model searches Code Mode (`execute`) for another way to run shell; the search
  offers `tools.automation.create`, which runs shell later (smoke 2.4.4, DeepSeek). Deny `automation_*` too.
- **P** `--auto`, `--archived`, `OPENCODE_CONFIG_DIR` (an empty dir drops plugins and MCP; opencode
  mkdirs it, and `/var/empty` does not exist on Debian/Ubuntu), `OPENCODE_CONFIG_CONTENT`,
  `OPENCODE_PERMISSION`.
- Live (pi-projects only): a private `opencode serve` with a random password and HTTP steer
  (`POST /api/session/<id>/prompt {text, delivery:"steer", resume:false}`); stays in pi-projects.
