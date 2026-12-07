#!/bin/sh
# Packs the built dist/ (npm run build first), installs the tarball in a clean temp prefix and imports it from a
# plain .mjs with the Node on PATH: CI runs this on Node 20, where the TypeScript build is not run.
set -eu
test -f dist/index.js
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
npm pack --ignore-scripts --pack-destination "$tmp" >/dev/null 2>&1
mkdir "$tmp/app"
(cd "$tmp/app" && npm init -y >/dev/null && npm i "$tmp"/*.tgz >/dev/null)
cp scripts/dist-check.mjs "$tmp/app/check.mjs"
ln -s "$PWD/fixtures" "$tmp/fixtures"
(cd "$tmp/app" && node check.mjs @gscode1/agent-adapters)
