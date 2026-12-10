# AGENTS.md

## Project

agent-adapters (`@gscode1/agent-adapters`): one shared module for driving coding-agent CLIs headlessly
(pi, claude, codex, agy, opencode). It owns what all callers need the same way: the command that makes
an agent produce a known output stream, parsing that stream into one result shape, usage and cost with
one meaning, outcome precedence, the child environment and process-tree kill. It is used by three
tools: **potok**, **pi-projects** and **pi-tick**. Each tool keeps its own spawn loop, permissions
(policy), result files and UI. Stack: TypeScript (Node), compiled to plain ESM, zero runtime
dependencies. License: MIT.

Status: phase 0 (repo set up, nothing built). Read `docs/design.md` first; it is the one design page.
`docs/plan.md` is the build and migration plan with exit criteria. `docs/agents.md` holds the verified
per-CLI facts. Use the terms of `docs/design.md` in code (adapter, `command()`, `parse()`, `decide()`,
mechanics, policy, corpus, consumer). Do not invent synonyms.

Reference repos, checked out as siblings of this repo (read-only from here; never edit them from a session in this repo):

- potok `../potok` (`gscode1/potok`): the **seed**. `src/agents.ts`, `src/proc.ts`
  and `decide`/`plainTail` in `src/agent.ts`; fixtures in `test/fixtures/`. Seeded from `df369e7`.
- pi-projects `../pi-projects` (`gscode1/pi-projects`): `src/agents.ts`,
  `src/proc.ts`, `src/pp-run.ts`; fixtures in `test/fixtures/`; `docs/midturn-pp-send.md` §8 (seam
  rules). Read at `0a24555`. Also the model for this repo's working rules and toolchain.
- pi-tick `../pi-tick` (`gscode1/pi-tick`): `extensions/tick/bin/agents/*.mjs`,
  `runner.mjs`; fixtures in `test/fixtures/{claude,agy}/`. Use `origin/main`, not the local
  `release/0.5.1` checkout.

## Keep it small

- Size budget for 0.1: about 650 source lines (`src/`) and about 700 test lines (`test/*.ts`, not
  counting fixtures). Exceeding it needs an explicit operator decision, recorded in `docs/design.md` §8.
- **Mechanics in, policy out.** The package emits only flags and env that shape the stream it parses,
  sessions and prompt delivery. Permission modes, tool lists, sandboxing, MCP, hooks, settings and
  context files are the caller's `args`/`env`. A request to "just add a flag for X permission" is
  refused here; see `docs/design.md` §3.
- **Nothing for one future consumer.** v0.1 serves potok. pi-projects' and pi-tick's extra needs are
  added only in the phase just before that consumer migrates (`docs/plan.md`), along a seam of
  `docs/design.md` §6.
- No abstraction with only one implementation. The adapters are a plain table, one entry per agent.
- Code copied from a consumer is marked `// from <repo> <file>@<commit>` in its first commit.

## Toolchain

- Node >= 24.2 for development (tests are TypeScript run by Node type stripping, as in potok and
  pi-projects). The published `dist/` is plain ESM that runs on Node >= 20.6 with no type stripping.
- `npm run check`: type-check `src/` and `test/`, then `node --test`. `npm run build` emits `dist/`
  (`.js` + `.d.ts`). Exact versions of dev dependencies; no runtime dependencies, ever.
- CI (`.github/workflows/ci.yml`) on every PR, Linux only: `npm ci`, `npm run check`, build, and a
  Node 20 job that imports `dist/` from a plain `.mjs` file and parses the whole corpus.
- macOS is not in CI (its runners queue for minutes): run `npm run check` on a Mac before pushing a
  change to `src/proc.ts` or the tests that spawn processes, and say so in the PR.
- Tests use recorded fixtures, a fake agent script and temp dirs. No real agent CLI, no login, no fixed
  ports, no paths outside a temp dir, no real clock for deadlines. Every test has a timeout.
- Real CLIs run only in `scripts/smoke.mjs`, by hand, never in CI.
- `agent-versions.json` holds, per agent, the version whose release notes were last checked against the
  package; `fixtures/versions.json` says which version recorded each fixture. The potok workflow
  `.potok/agent_releases.yaml` reads newer release notes, opens an issue per change needed and a PR raising
  the entries that need none (`potok run .potok/agent_releases.yaml --input mode=create`). A fix PR for a
  newer release raises its agent's entry. The Windmill flow
  `u/gs/agent_releases` (`windmill/`) does the same and is replacing the potok workflow.

## Fixtures

- `fixtures/<agent>/<case>.jsonl` with `<case>.expected.json` (the full `Parsed`) and
  `fixtures/versions.json`: per fixture `recorded` (CLI version and date) or `synthetic`. Only recorded
  fixtures define semantics.
- A fixture is never edited by hand to make a test pass. Re-record it with `scripts/smoke.mjs --record`.
- Never commit a fixture containing a token, a login, an email or a private path; scrub before adding.

## Git workflow

- Start every change from a GitHub issue (reuse one: `gh issue list --state all --search "<words>"`).
  Name the branch `<issue-number>-<slug>`.
- One worktree per change from a fresh `origin/main`:
  `git fetch && git worktree add ../worktrees/agent-adapters-<topic> -b <topic> origin/main`.
  The main checkout stays on `main` and gets no commits.
- Small commits, one logical change each, imperative subjects. No WIP or fixup commits in a PR.
- Push (`git push -u origin <topic>`), open the PR with `gh pr create --fill`. Body: `Closes #<n>.`,
  what changed, why, which checks ran.
- `gh pr checks <n> --watch`; fix and push until green; report the final CI result.
- Merge only after checks pass: `gh pr merge --squash --delete-branch <n>`, then `git pull` on `main`
  and check `git worktree list`.
- Releases: in a PR, bump `package.json` and date the `CHANGELOG.md` section (`## <version> (<date>)`);
  the section lists the CLI versions of the recorded corpus. After the merge, tag `v<version>` on `main`
  and push the tag: `.github/workflows/publish.yml` checks, publishes with npm trusted publishing
  (provenance, no token) and creates the GitHub release from that section. Semver; `0.x` until all three consumers have migrated.
- Never force-push `main`, rewrite shared history or bypass checks. Never use `git stash` when other
  agents may work in parallel worktrees (the stash is shared).

## Coding rules

- Strict TypeScript, no `any`. Small modules. Comments explain why, not what.
- `parse()` is a pure function of the stream text and matches per line, never across the whole text
  (keeps incremental parsing additive). `command()` is pure: no filesystem, no clock, no env reads.
- Success is decided from the agent's final event, never from the exit code alone.
- The package writes nothing to stdout or stderr.
- If code and `docs/design.md` disagree, fix one of them in the same PR.
- Never delete or skip a failing test to get green.

## Secrets

- Never commit `.env` files, keys, tokens, credentials or `auth.json`. Never print or log secret values.
- `agentEnv()` keeps the agents' own login variables; it must never copy them anywhere.

## Working as an AI agent

- Plan, implement, then verify: run the checks and read the diff before you report done.
- A subagent's report is not proof. Verify it yourself.
- Stop and ask before any irreversible action (publishing to npm, deleting a tag), or when a request
  contradicts `docs/design.md`.
