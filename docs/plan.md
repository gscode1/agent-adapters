# Build and migration plan

The package is built and released first; then one consumer migrates per phase: potok, pi-projects,
pi-tick. A phase that adds to the package ends with a release; the consumer's switch is a separate
step against that released version. Consumer development is frozen meanwhile (design.md §8 item 6).
Delete this file when phase 4 is done; anything lasting moves to `docs/design.md` first.

## Stop rule

Patch releases are free. Stop and revisit with the operator when (a) a second breaking release is
needed within one migration phase, or (b) a fix has to be made in both the package and a consumer's own
adapter code. If the project stops, the corpus and contract remain useful on their own.

## Phase 0: repo, toolchain, corpus

- [x] Repo with `AGENTS.md`, `docs/design.md`, `docs/plan.md`, `docs/agents.md`.
- [x] `package.json` (`@gscode1/agent-adapters`, `0.0.0`, `"type": "module"`, `engines >= 20.6`,
  `exports` for `.` and `./proc`, `files: ["dist/", ...]`, `publishConfig.access: public`, exact
  dev deps: `typescript` 7.0.2, `@types/node`). Copy the script names from pi-projects
  (`build`, `typecheck`, `test`, `check`, `prepack`).
- [x] `tsconfig.json` from pi-projects (strict, `noUncheckedIndexedAccess`, `erasableSyntaxOnly`,
  `verbatimModuleSyntax`, `rewriteRelativeImportExtensions`) but `target: es2022`, `declaration: true`;
  `test/tsconfig.json` for the tests.
- [x] CI from pi-projects' `.github/workflows/ci.yml` (changes job, Linux only since #9, one `check`
  job to require) plus a Node 20 job: build, then a plain `.mjs` imports `dist/` and parses the corpus.
- [x] Corpus: copy potok's 28 recorded streams (`potok/test/fixtures/*.jsonl` at `df369e7`) into
  `fixtures/<agent>/`, add pi-projects' 15 (`pi-projects/test/fixtures/` at `0a24555`) where they are
  not duplicates, mark each `recorded` (CLI version, date) or `synthetic` in `fixtures/versions.json`.
  pi-projects' `agy-ok.jsonl` is synthetic. pi-tick's fixtures join in phase 4.
  Done: 38 fixtures. Skipped as duplicates: pi-projects' three pi streams (identical to potok's),
  `agy-killed` and `agy-error` (synthetic, covered by potok's recorded `killed` and `missing-conv`).
  pi-projects' `codex-error` is synthetic too. Scrubbed: home paths and a temp cwd in claude init events.
- [x] A test that loads every fixture and `versions.json` and checks each fixture is listed.
- Exit: CI green on `main`.

## Phase 1: package v0.1 (serves potok)

- [x] Seed: copy potok `src/agents.ts`, `src/proc.ts` and `decide`/`plainTail` from `src/agent.ts` at
  `df369e7`, marked `// from potok <file>@df369e7`. Do not copy `render`, `withSchema`, the `Tools`
  presets, `NO_READ`, the re-ask or `run()`.
- [x] Change to the contract of design.md §4: `command()` (argv + env + stdin), policy lifted out into
  `args`/`env`, `Usage` with nullable cost, `Caps`, `plainTail` in `Parsed`, `denied` always an array,
  `decide` returning a kind with the §4 precedence. Parsers match per line (pi's `newSession` check
  becomes a per-line regex tolerant of colour codes, from pi-projects `src/agents.ts:155`).
- [x] `--fork` on an opencode resume is mechanics (potok passes it in `args` today).
- [x] Remove the four `OPENCODE_CONFIG*`/`OPENCODE_PERMISSION` names from `agentEnv` (design §8 item 11).
- [x] Expected `Parsed` for every recorded fixture; the contract tests of design.md §7.
- [x] Parser reconciliation: run every pi-projects fixture (and read pi-tick's parsers) against the
  seeded parsers and decide each difference in `docs/agents.md`. Known:
  - agy output tokens: potok is right; pi-projects and pi-tick add `thinking_tokens` twice.
  - agy error: potok fails any status but `SUCCESS`; pi-projects only `ERROR`.
  - agy killed run: pi-projects and pi-tick keep the streamed text as `final`; potok returns "".
  - opencode `length` finish: error in potok, success in pi-projects.
  - opencode `cleanExit`: potok requires exit 0 (`opencode-killed.jsonl` has a `stop` step); pi-projects does not.
  - pi: pi-projects handles the rpc refusal event and a stricter `newSession` regex.
  - claude error text format differs (potok `src/agents.ts:151-153` vs pi-projects `:200`).
  - codex: confirm `turn.completed.usage` is a session total (memory says yes for 0.174.0); if so
    potok double-counts a codex re-ask (`potok/src/agent.ts:262-263`).
  Decided 2026-12-07: the **R** lines of `docs/agents.md`. The codex session total waits for the smoke run.
- [x] Minimal fake agent for the package's own tests (replay, argv/stdin/env capture, exit code,
  ignore-TERM, grandchild in its own group).
- [x] `scripts/smoke.mjs` and one smoke run per agent on current CLIs, recorded in `versions.json`
  (2026-12-07: claude haiku, codex and agy defaults, pi and opencode on DeepSeek).
- [x] `npm pack`, install the tarball in a clean temp prefix, import from a plain `.mjs` on Node 20.
- [x] Publish `0.1.0` (operator's go, 2026-12-07).
- Exit: check green; reconciliation decided in writing; smoke run of all five agents; `0.1.0` on npm.
  No consumer has changed.

## Phase 2: potok migrates

Before: tag potok v1 (it is `0.0.0` with no tag; it needs its first release flow).

- [ ] potok depends on `0.1.x`, pinned. `agents.ts` shrinks to its policy table (`Tools` → `args`/`env`,
  `NO_READ`), `render`, `withSchema` and `POTOK_*_BIN`. `proc.ts` goes (potok keeps its
  `OPENCODE_*` deletions where it builds the env, `src/agent.ts:226`). `agent.ts` keeps `run()`, the
  re-ask and result files, calls `decide` and words its own messages.
- [ ] potok gains the `session_lost` check on its main resume call (today only the re-ask checks it).
- [ ] potok passes a real `0` cost through (`agent.ts:267` turns `0` into null today).
- [ ] Tests: expectations may change only in flag order, each change listed in the PR (e.g.
  `test/agent.test.ts:742, 826`). Any other change is a finding against the package.
- [ ] Amend potok `docs/design.md:323` (decision 3).
- Exit: potok `check` green; one real nightly workflow through pi-tick and one agent-started run;
  potok released; one week of use with no breaking package release.

## Phase 3: package v0.2, then pi-projects migrates

Line references to pi-projects in this phase are at `0a24555` unless marked; re-pin them when the phase
starts. Package first, released as `0.2.0`; potok bumps with no code change (proof of additivity):

- [x] `thinking` (pi `--thinking`, claude/codex `--effort`, as pi-projects `src/agents.ts:126-225`).
- [x] `callerSession` for opencode: `--session <id>` on every call, no `--fork` (decision 7).
- [x] `live` field with the stdin codec for pi (rpc, `streamingBehavior: "steer"`) and claude
  (`--input-format stream-json --replay-user-messages`): `line`, `read`, `settled`, pure.
- [x] ACP (decision 13): shared request builders (`initialize`, `session/new`, `session/load`,
  `session/set_config_option`, `session/prompt`) and parser, from pi-projects `src/agents.ts@ec6494a`;
  agy's entry (`agy acp`, `model` then `thought_level` as config options); fixtures `agy-acp-steer`,
  `agy-acp-load`. Fix: pi-projects adds `thoughtTokens` to output a second time.
- [x] `./proc`: `processStart`, `isPidAlive`, `isSameProcess`, `isProvenProcess`, `claudeSessionExists`.
- [x] Export `protect` if pi-projects' live opencode argv needs it. Live-mode fixtures.
- [x] `scripts/smoke.mjs`: a small ACP client to record agy, and the agy deny probe (does `agy acp`
  take `--settings`; does a deny block an MCP call), run on every agy upgrade (agy #1966).
  Done 2026-12-07 (#16): live fixtures `pi/live-steer`, `claude/live-steer`, `agy/smoke-acp-*`; `agy acp`
  still refuses `--settings` on 1.5.25, so the MCP half could not run.

The operator skipped the waits between phases on 2026-12-07: 0.2.0 was built before phase 2's week of
use; the additivity proof is the unchanged 0.1 golden tests and corpus.

Then pi-projects:

- [ ] Keeps: policy args, `agentArgs`, `noContext`, the opencode serve script and HTTP client, `pp-run`
  with its ACP client, the dropping of `--settings` for local agy turns, `finish()` causes, `view.ts`, the Rex argv patch (`rex.ts:224-225`; the session file is on the host).
- [ ] Loses: parsers (incl. `parseAcp`), mechanics argv, `agentEnv`, kill and pid code, the codex case
  in `footer.ts:38` (use `caps.usageScope`).
- [ ] Print turns: prompt on stdin via `RunSpec.stdin` (holds `Command.stdin`), about 3 lines in
  `pp-run.ts:127-129`; 120 kB guard (`threads.ts:102`) only for live opencode; rename the remote op
  `launch` → `launch2` so an old host refuses (decision 8).
- [ ] Behaviour changes to list in the changelog: a finished answer now beats the deadline
  (`pp-run.ts:75` today); opencode needs exit 0; agy output tokens drop (print and ACP); the
  agy/opencode verdict changes decided in phase 1.
- [ ] Optional: detect a lost opencode session in live turns from the inbox call (`pp-run.ts:164`,
  about 4 lines) — needs a smoke run first.
- [ ] Update pi-projects `docs/design.md` and `docs/midturn-pp-send.md` §8; new budget from real numbers.
- Exit: pi-projects `check` green; smoke per agent (start, resume, deadline kill, a mid-turn message for
  pi, claude, opencode, agy; an agy `session/load` of a print-mode
  conversation; a stdin print turn through setup and caffeinate, also on a Rex host; an old host
  refuses `launch2`); released; two weeks of daily use.

## Phase 4: package v0.3, then pi-tick migrates

Start by reading pi-tick at `origin/main` (the local checkout is on `release/0.5.1`). First decide
whether pi-tick calls `command()` or only `parse`, `agentEnv` and `killTree`: it drives pi, claude and
agy (plus `command`) with no sessions (`--no-session`, `--no-session-persistence`, agy `--print=`),
its claude denials carry the command, and its outcome uses exit codes.

Package first, `0.3.0`; potok and pi-projects bump with no code change:

- [x] Incremental parsing entry point (§6 of design); corpus asserts it agrees with `parse`.
- [x] Session-less call option; retry facts (`toolSeen`, `tornLine`); agy conversation cleanup with the
  id guard (`agy conversations clean --yes <id>`; never without a validated id: it deletes all).
- [x] pi-tick's recorded fixtures (`test/fixtures/{claude,agy}/`); pi RPC end rules if they fit `live`.
  Done 2026-12-07 (#18): `fold()`, `noSession`, `toolSeen`, `tornLine`, claude's killed-run `final`,
  `cleanAgyConversation`; pi-tick's 8 fixtures as `tick-*` (@`46cda19`). pi-tick calls `command()` for pi,
  claude and agy. The pi RPC end rules and the pi `toolUse` error stay in pi-tick (they would change 0.2
  verdicts). Smoke: `no-session` (pi, claude), pi `live-template`, agy `slash`.

Then pi-tick (release 0.6.0):

- [ ] First runtime dependency; `install-bundle.mjs`/`bundle.mjs` copy the package's `package.json`
  and `dist/**` into `cli/<ver>-<hash>/node_modules/@gscode1/agent-adapters/` (bundle walks only
  `.mjs` today). Spike first; fallback: vendor `dist` with a CI check against the pinned version.
  Verify pi installs a package's `dependencies` for the in-process extension.
- [ ] Install test running the bundled copy with no other `node_modules` in reach.
- [ ] Summed pi usage with cache and cost; rewrite `README.md:845`.
- [ ] `agentEnv` for pi, claude and agy children only (not command jobs, guards, setup, hooks).
- [ ] `killTree` in the runner and in `pi-tick kill`; check the fallback when `ps` fails.
- [ ] Keeps `buildRunRecord`, exit codes 124/143, `runAttempt`, retry, `command`, taskflow, guards,
  transcript view, binary lookup.
- Exit: tests green on Node 20 and 24; one real launchd and one real cron fire per agent; changelog
  "Changed": pi tokens and cost, agy tokens, env scrub, tree kill. Then package `1.0.0`.

## Not verified yet

- `opencode run --server <url> --fork` and whether a fork inherits the inbox (only if decision 7 reopens).
- The opencode inbox GET failing cleanly for a missing session (optional lost-session detection).
- BusyBox `ps -A -o pid=,ppid=,pgid=` (killTree's tree walk).
- How often a pi-tick agent prints its final event and then fails to exit.
- pi installing a package's runtime `dependencies` for an extension.
