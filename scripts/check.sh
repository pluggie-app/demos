#!/usr/bin/env bash
# Checks every demo folder that has a package.json: a clean install, then its own check.
set -euo pipefail
cd "$(dirname "$0")/.."
for file in */package.json; do
  (cd "$(dirname "$file")" && npm ci --no-audit --no-fund && npm run check)
done
