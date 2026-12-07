# Changelog

## Unreleased (0.1.0)

- The adapter table for pi, claude, codex, agy and opencode: `command()` (mechanics argv, env and stdin;
  policy comes in as `args`/`env`) and `parse()` into one `Parsed` with usage and cost of one meaning.
- `decide()`: the outcome kind with the precedence of `docs/design.md` §4.
- `./proc`: `agentEnv`, `treeGroups`, `killTree`, `keepAwake`.
- Corpus: 38 fixtures with their expected `Parsed` (`fixtures/versions.json`). CLI versions of the
  recorded corpus: claude 2.1.337, codex 0.174.0, agy 1.5.25, opencode 2.4.4; pi and the pi-projects
  streams have no recorded version yet.
