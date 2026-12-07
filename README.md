# agent-adapters

Drive coding-agent CLIs (pi, Claude Code, Codex, agy, opencode) headlessly with one result shape.

`@gscode1/agent-adapters` builds the command that makes each CLI print a known output stream, parses
that stream into one `Parsed` result (final answer, error, session id, usage and cost with one
meaning), decides the outcome of a run, and provides the child environment and a process-tree kill. From
0.2 it also gives live delivery during a run: a stdin codec for pi and claude, and ACP for agy. From 0.3 it
parses incrementally (`fold()`), runs without a saved session (`noSession`) and cleans up agy conversations.
Permissions, the spawn loop and result files stay with the caller.

Status: 0.3.0; consumers not migrated yet. See [docs/design.md](docs/design.md) and [docs/plan.md](docs/plan.md).

Used by [potok](https://github.com/gscode1/potok), [pi-projects](https://github.com/gscode1/pi-projects)
and [pi-tick](https://github.com/gscode1/pi-tick).

License: MIT.
