# Mints a 1 h installation token of the gskode-onecli GitHub App, limited to gscode1/agent-adapters, into the secret
# variable u/gs/agent_releases_gh_token. Runs unsandboxed and without an agent: only this step reads the App key.
# Args: mode ("ro" or "rw").
mode="${1:-ro}"
set -euo pipefail
api="$BASE_INTERNAL_URL/api/w/$WM_WORKSPACE"
wmvar() { curl -sf -H "Authorization: Bearer $WM_TOKEN" "$api/variables/get_value/$1" | jq -r .; }
b64u() { openssl base64 -A | tr '+/' '-_' | tr -d '='; }

case $mode in
  ro) perms='{"contents":"read"}' ;;
  rw) perms='{"contents":"write","issues":"write","pull_requests":"write"}' ;;
  *) echo "mode must be ro or rw" >&2; exit 1 ;;
esac

now=$(date +%s)
hdr=$(printf '{"alg":"RS256","typ":"JWT"}' | b64u)
pay=$(printf '{"iat":%d,"exp":%d,"iss":"%s"}' $((now - 60)) $((now + 540)) "$(wmvar u/gs/github_app_id)" | b64u)
sig=$(printf '%s.%s' "$hdr" "$pay" | openssl dgst -sha256 -sign <(printf '%s\n' "$(wmvar u/gs/github_app_private_key)") | b64u)
resp=$(curl -sS -X POST -H "Authorization: Bearer $hdr.$pay.$sig" -H "Accept: application/vnd.github+json" \
  "https://api.github.com/app/installations/$(wmvar u/gs/github_app_installation_id)/access_tokens" \
  -d "{\"repositories\":[\"agent-adapters\"],\"permissions\":$perms}")
token=$(printf '%s' "$resp" | jq -r '.token // empty')
if [ -z "$token" ]; then
  echo "ERROR: GitHub refused the token: $(printf '%s' "$resp" | jq -r '.message // empty') (is agent-adapters among the App's repositories?)" >&2
  exit 1
fi
printf '%s' "$token" | jq -Rs '{value: .}' |
  curl -sf -o /dev/null -H "Authorization: Bearer $WM_TOKEN" -H "Content-Type: application/json" \
    --data-binary @- "$api/variables/update/u/gs/agent_releases_gh_token"
jq -n --arg mode "$mode" '{minted: true, mode: $mode}' > result.json
