# Changelog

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
