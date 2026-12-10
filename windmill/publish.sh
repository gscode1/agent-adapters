# Publishes the review: one issue per change needed, a pull request raising agent-versions.json for the agents that
# need none, then the versions go into the cache. No agent here. Args: review (the review step's result, JSON), dry_run.
review="$1"
dry_run="${2:-true}"
set -euo pipefail
api="$BASE_INTERNAL_URL/api/w/$WM_WORKSPACE"
wmvar() { curl -sf -H "Authorization: Bearer $WM_TOKEN" "$api/variables/get_value/$1" | jq -r .; }
repo=gscode1/agent-adapters
run="${WM_ROOT_FLOW_JOB_ID:-$WM_JOB_ID}"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf '%s' "$review" > "$work/review.json"
: > "$work/created"; : > "$work/planned"
GH_TOKEN=$(wmvar u/gs/agent_releases_gh_token); export GH_TOKEN
secret=$(wmvar u/gs/litellm_key)

# Skips an issue whose title is already in the repo, open or closed, so a rerun after a failure opens none twice.
jq -c '.analysis.issues // [] | .[]' "$work/review.json" > "$work/issues"
while read -r i <&3; do
  # The agent sometimes repeats "<agent> <version>:" in its title.
  title=$(printf '%s' "$i" | jq -r '"\(.agent) \(.version): " as $p | $p + (.title | ltrimstr($p))')
  body=$(printf '%s' "$i" | jq -r --arg run "$run" '"\(.body)\n\n---\nFound by the Windmill flow agent_releases, run \($run), from the \(.agent) \(.version) release notes. Written by an agent: check before acting."')
  # A steered agent could read secrets into its answer (its read tools are not confined to the repo).
  if printf '%s\n%s\n' "$title" "$body" | grep -qF "$secret" ||
    printf '%s\n%s\n' "$title" "$body" | grep -qE 'PRIVATE KEY|gh[pousr]_[A-Za-z0-9]{20}|github_pat_|sk-[A-Za-z0-9_-]{20}|AKIA[0-9A-Z]{16}|xox[abprs]-'; then
    echo "refused, looks like a secret: $title" >&2; exit 1
  fi
  if [ "$dry_run" = true ]; then
    printf 'issue: %s\n\n%s\n\n' "$title" "$body"
    echo "issue: $title" >> "$work/planned"
  elif gh issue list -R "$repo" --state all --search "in:title \"$title\"" --json title --jq '.[].title' | grep -qxF "$title"; then
    echo "exists: $title"
  else
    url=$(gh issue create -R "$repo" --title "$title" --body "$body")
    echo "issue: $title $url" | tee -a "$work/created"
  fi
done 3< "$work/issues"

versions=$(jq -c '(.analysis.agents // []) as $v
  | ([$v[] | select(.verdict == "no_change") | .agent] - [$v[] | select(.verdict == "change_needed") | .agent]) as $ok
  | [.find.agents[] | select(.new != [] and (.agent | IN($ok[]))) | {(.agent): .latest}] | add // {}' "$work/review.json")
if [ "$versions" != '{}' ]; then
  list=$(printf '%s' "$versions" | jq -r 'to_entries | map("\(.key) \(.value)") | join(", ")')
  if [ "$dry_run" = true ]; then
    echo "pull request: bump agent-versions.json to $list" | tee -a "$work/planned"
  else
    export HOME="$work/home" GIT_TERMINAL_PROMPT=0; mkdir -p "$HOME"
    export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=credential.helper GIT_CONFIG_VALUE_0='!gh auth git-credential'
    git config --global user.name agent-releases
    git config --global user.email agent-releases@invalid
    git clone -q --depth 1 "https://github.com/$repo" "$work/repo"
    jq --argjson v "$versions" '. + $v' "$work/repo/agent-versions.json" > "$work/versions.json"
    cp "$work/versions.json" "$work/repo/agent-versions.json"
    if git -C "$work/repo" diff --quiet; then
      echo "agent-versions.json on main already has $list"
    else
      branch="agent-versions-${run:0:13}"
      git -C "$work/repo" checkout -q -b "$branch"
      git -C "$work/repo" commit -q -am "Bump agent-versions.json: $list"
      git -C "$work/repo" push -q origin "$branch"
      url=$(gh pr create -R "$repo" --base main --head "$branch" --title "Bump agent-versions.json: $list" \
        --body "The release notes up to these versions need no change here, by the Windmill flow agent_releases, run $run. Merge after a look, or after \`scripts/smoke.mjs\` on that version.")
      echo "pull request: Bump agent-versions.json: $list $url" | tee -a "$work/created"
    fi
  fi
fi

# Dry runs leave the cache alone, so a live run still sees the same releases.
if [ "$dry_run" != true ]; then
  old=$(wmvar u/gs/agent_releases_cache)
  jq -c --argjson old "$old" '$old + ([.find.agents[] | {(.agent): .latest}] | add // {})' "$work/review.json" |
    jq -Rs '{value: rtrimstr("\n")}' |
    curl -sf -o /dev/null -H "Authorization: Bearer $WM_TOKEN" -H "Content-Type: application/json" \
      --data-binary @- "$api/variables/update/u/gs/agent_releases_cache"
fi
jq -n --rawfile c "$work/created" --rawfile p "$work/planned" '{created: ($c | rtrimstr("\n")), planned: ($p | rtrimstr("\n"))}' > result.json
