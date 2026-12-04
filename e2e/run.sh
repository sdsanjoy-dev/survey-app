#!/usr/bin/env bash
# Runs the end-to-end suite from a clean database and a fresh production build.
# E2E_API_MODE=node (default) runs legacy Node server. E2E_API_MODE=worker runs Worker+Pages split-origin.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf data dist e2e/.logs e2e/screenshots
mkdir -p e2e/.logs e2e/screenshots
if [ "${E2E_API_MODE:-node}" = "worker" ]; then
  VITE_API_BASE_URL=http://127.0.0.1:4030 npm run build
else
  npm run build
fi
npx playwright test --config e2e/playwright.config.mjs
