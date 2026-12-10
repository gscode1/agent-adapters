# agent_releases on Windmill

The Windmill flow `u/gs/agent_releases` does what `.potok/agent_releases.yaml` does: it reads the release notes of
claude, pi, codex, agy and opencode versions newer than `agent-versions.json`, opens an issue per change needed and a
pull request that raises `agent-versions.json` for the agents that need none. `dry_run` (the default for a manual
run) prints both in the job log, publishes nothing and keeps the cache.

These files are the source. Windmill does not sync from git: after a change, paste it into the script or flow there.

| File | Windmill path | Settings |
| --- | --- | --- |
| `flow.json` | flow `u/gs/agent_releases` | |
| `gh_token.sh` | script `u/gs/agent_releases_gh_token` | timeout 2 min |
| `review.sh` | script `u/gs/agent_releases_review`, one parallel job per agent | timeout 1 h; restrict the job token to `variables:read:u/gs/agent_releases_gh_token,u/gs/agent_releases_cache,u/gs/litellm_key` |
| `publish.sh` | script `u/gs/agent_releases_publish` | timeout 10 min |

Notifications use the shared script `u/gs/ntfy_send` (source in `gscode1/argo-c2`, `applications/windmill/scripts/`).

Variables: `u/gs/agent_releases_cache` (JSON, latest version analysed per agent), `u/gs/agent_releases_gh_token`
(secret, overwritten each run), `u/gs/litellm_key`, and `u/gs/github_app_id`, `github_app_installation_id` and
`github_app_private_key` of a GitHub App installed on this repo.

Security: the notes are untrusted and the agent reads them, so `review.sh` runs in the Windmill sandbox with no write
credential, and the agent has file read tools only. Issue text is agent prose posted to this public repo; `publish.sh`
refuses text that looks like a secret.
