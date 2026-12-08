# Changelog

## 0.3.4 (2026-12-08)

- ACP `parse`: a later prompt's text starts a fresh answer. It was appended to the earlier answer ("A", end_turn,
  "B" gave "AB"; a steer gave "Let me think.BANANA"), also when a thought chunk came first.
- `parse`: an empty error message falls back to the default text (pi's refused rpc prompt and model error, codex
  `error` and `turn.failed`, opencode `error`). `error: ""` was falsy, so `decide` returned `ok`.
- `command()`: the caller's flags are stripped left to right, so a stripped flag's value is never read as a flag
  (it dropped the arg after a value equal to a stripped flag); a one-letter flag's attached `-mv` goes too (codex
  got two `-m` and refused the run).
- `./proc`: `agentEnv` keeps `CLAUDE_CODE_{OAUTH_REFRESH_TOKEN,SKIP_BEDROCK_AUTH,SKIP_VERTEX_AUTH,CLIENT_CERT,
  CLIENT_KEY,CLIENT_KEY_PASSPHRASE,API_KEY_HELPER_TTL_MS}`. `killTree` and `treeGroups` refuse root 0, 1, a
  non-integer and the caller's own pid (`killTree(1)` signalled group -1, every process); `killTree` also signals
  root by pid, so a failed `ps` still kills a root that does not lead its group. `claudeSessionExists` is false
  for an empty id, one with `/`, `\` or `..`, or an unreadable projects folder (it threw).
- README: status, and TypeScript >= 5.0 for consumers (the `.d.ts` files import `./x.ts`).
- Corpus unchanged. CLI versions of the recorded corpus: claude 2.1.333, 2.1.337 and 2.1.339, codex 0.174.0,
  agy 1.5.20 and 1.5.25, opencode 2.4.4, pi 1.8.0.

## 0.3.3 (2026-12-08)

- `command()`: when `model` is set, the caller's model flag is stripped from `args` for every agent (pi,
  claude, agy `--model`; codex, opencode `-m/--model`), in both `--flag v` and `--flag=v` forms; when
  `thinking` is set, the caller's thinking flag (pi `--thinking`, claude and agy print `--effort`). pi and
  claude got two `--model` flags before (pi-projects). A caller's codex `-c model_reasoning_effort=…` stays.
  Unset, `args` pass through untouched: every call without such a pair gives the same argv as 0.3.2.
- Corpus unchanged. CLI versions of the recorded corpus: claude 2.1.333, 2.1.337 and 2.1.339, codex 0.174.0,
  agy 1.5.20 and 1.5.25, opencode 2.4.4, pi 1.8.0.

## 0.3.2 (2026-12-08)

- `decide`: an `Ending` with code and signal both null means the exit was not observed. For a `cleanExit`
  agent (opencode) a finished answer then counts as `ok` unless a stop is set; before, it fell through to
  `no_final_event` (pi-projects' lost wrapper, pi-projects PR #348).
- Corpus unchanged. CLI versions of the recorded corpus: claude 2.1.333, 2.1.337 and 2.1.339, codex 0.174.0,
  agy 1.5.20 and 1.5.25, opencode 2.4.4, pi 1.8.0.

## 0.3.1 (2026-12-08)

- `./proc`: `killTree` and `treeGroups` no longer signal root's process group unless root leads it. A root
  spawned without `detached: true` shares the caller's group, and killTree killed the caller too. Such a root
  and its descendants in that group are now signalled by pid; groups the descendants lead (claude's Bash
  tools) are still killed as groups. A detached root is killed as before.
- Corpus unchanged. CLI versions of the recorded corpus: claude 2.1.333, 2.1.337 and 2.1.339, codex 0.174.0,
  agy 1.5.20 and 1.5.25, opencode 2.4.4, pi 1.8.0.

## 0.3.0 (2026-12-08)

Additive: every 0.2 call gives the same `command()`; `parse()` gives the same values plus the two new facts,
except `final` of a claude run without a `result`.

- `Adapter.fold()`: incremental parsing, one per run. `push(line)` returns the line's event (or null for a plain,
  blank or torn line), `parsed()` the result so far as a fresh copy. `parse()` is defined through it, and the
  corpus checks both agree at every line. `Fold` is exported.
- `CallOptions.noSession`: pi `--no-session`, claude `--no-session-persistence`; agy, codex and opencode get a
  first call's argv. Throws with `resume` or `callerSession`.
- `Parsed.toolSeen` (pi, claude, agy print; undefined for codex, opencode and ACP) and `Parsed.tornLine` (every
  agent): the facts behind pi-tick's retry rule.
- claude: a run killed before its `result` has `final` and `answer` = the last assistant text (was "").
- `./proc`: `cleanAgyConversation(id, o?)` deletes one agy conversation; an id that is not plainly one is
  refused before any spawn. Never rejects.
- `scripts/smoke.mjs`: `no-session` (pi, claude), pi `live-template`, agy `slash`; agy conversations are
  cleaned at the end.
- Corpus: 85 fixtures, new: pi-tick's 8 (`agy/tick-*`, `claude/tick-*`), `pi/smoke-no-session`,
  `claude/smoke-no-session`. CLI versions of the recorded corpus: claude 2.1.333, 2.1.337 and 2.1.339, codex
  0.174.0, agy 1.5.20 and 1.5.25, opencode 2.4.4, pi 1.8.0; some pi-projects streams have no recorded version.

## 0.2.0 (2026-12-07)

Additive: every 0.1 call gives the same `command()` and `parse()` result.

- `CallOptions.thinking` (`low`, `medium`, `high`): pi `--thinking`, claude and agy `--effort`, codex
  `-c model_reasoning_effort`, opencode a model variant (dropped without a model).
- `CallOptions.callerSession`: opencode keeps a caller-chosen `ses_` id, `--session` on every call, no `--fork`.
- `CallOptions.live` and `Adapter.live`: the stdin codec for pi (`--mode rpc`, steer) and claude
  (`--input-format stream-json --replay-user-messages`) with `line`, `read`, `settled`; ACP for agy
  (`agy acp`, `--model`/`--effort` become the `model` and `thought_level` config options). codex and opencode
  throw on `live`.
- `acp`: the shared ACP request builders; `agy.parse` reads an ACP stream (any `jsonrpc` line). ACP output
  tokens do not add `thoughtTokens` again, cost is null, usage is kept for an unfinished run.
- `protect` is exported.
- `./proc`: `isPidAlive`, `processStart`, `isSameProcess`, `isProvenProcess`, `claudeSessionExists`.
- `scripts/smoke.mjs`: a live case (pi, claude), ACP cases and the deny probe (agy).
- Corpus: 75 fixtures, new: `agy/acp-steer` and `agy/acp-load` (from pi-projects), `pi/live-steer`,
  `claude/live-steer`, `agy/smoke-acp-{steer,load,missing-session}`. CLI versions of the recorded corpus:
  claude 2.1.337 and 2.1.339, codex 0.174.0, agy 1.5.25, opencode 2.4.4, pi 1.8.0; some pi-projects
  streams have no recorded version.

## 0.1.0 (2026-12-07)

- The adapter table for pi, claude, codex, agy and opencode: `command()` (mechanics argv, env and stdin;
  policy comes in as `args`/`env`) and `parse()` into one `Parsed` with usage and cost of one meaning.
- `decide()`: the outcome kind with the precedence of `docs/design.md` §4.
- `./proc`: `agentEnv`, `treeGroups`, `killTree`, `keepAwake`.
- Corpus: 68 fixtures with their expected `Parsed` (`fixtures/versions.json`), 30 of them from
  `scripts/smoke.mjs` (six cases per agent). CLI versions of the recorded corpus: claude 2.1.337 and
  2.1.339, codex 0.174.0, agy 1.5.25, opencode 2.4.4, pi 1.8.0; some pi-projects streams have no
  recorded version.
