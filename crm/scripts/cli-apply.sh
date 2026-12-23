#!/usr/bin/env bash
# Applies pluggie.yaml with the public `pluggie` CLI instead of src/apply.ts.
# Needs the CLI on PATH (see QUICKSTART.md) and PLUGGIE_URL, PLUGGIE_TOKEN, PLUGGIE_APP_ID in .env.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
P=(pluggie --api-url "$PLUGGIE_URL" --token "$PLUGGIE_TOKEN" -a "$PLUGGIE_APP_ID" -e "${PLUGGIE_ENVIRONMENT:-production}")
merged="$(mktemp)"
trap 'rm -f "$merged"' EXIT
"${P[@]}" config export | npx tsx src/merge.ts pluggie.yaml > "$merged"
"${P[@]}" config plan -f "$merged"
"${P[@]}" config apply -f "$merged"
"${P[@]}" blueprint | head -n 40
