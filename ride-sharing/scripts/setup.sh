#!/usr/bin/env bash
# Backend setup through the pluggie CLI: the services pluggie.yaml cannot hold yet, then the file.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; [ -f .env ] && . ./.env; set +a
: "${PLUGGIE_TOKEN:?set PLUGGIE_TOKEN in .env}" "${PLUGGIE_APP_ID:?set PLUGGIE_APP_ID in .env}"
export PLUGGIE_TOKEN PLUGGIE_API_URL="${PLUGGIE_URL:-https://pluggi.cipherox.com}"
export PLUGGIE_APP="$PLUGGIE_APP_ID" PLUGGIE_ENV="${PLUGGIE_ENVIRONMENT:-dev}"
command -v pluggie >/dev/null || { echo "pluggie CLI not found: see QUICKSTART.md" >&2; exit 1; }
P="pluggie --api-url $PLUGGIE_API_URL"

echo "1. services and features"
if $P do services.add appId="$PLUGGIE_APP" env="$PLUGGIE_ENV" service=postgres >/dev/null 2>/tmp/wayfare-pg.err; then
  echo "  postgres added"
elif grep -q "already has a service" /tmp/wayfare-pg.err; then
  echo "  postgres: exists, skipped"
else
  cat /tmp/wayfare-pg.err >&2; exit 1
fi
for feature in content geo dispatch payments notify ledger jobs chat; do
  $P do features.on appId="$PLUGGIE_APP" env="$PLUGGIE_ENV" feature="$feature" >/dev/null
  echo "  $feature"
done

echo "2. pluggie.yaml"
$P config plan -f pluggie.yaml
$P config apply -f pluggie.yaml >/dev/null
echo "  applied"
