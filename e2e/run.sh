#!/usr/bin/env bash
# Runs the end-to-end suite from a clean database and a fresh production build.
set -euo pipefail
cd "$(dirname "$0")/.."
rm -rf data dist e2e/.logs e2e/screenshots
mkdir -p e2e/.logs e2e/screenshots
npm run build
npx playwright test --config e2e/playwright.config.mjs
