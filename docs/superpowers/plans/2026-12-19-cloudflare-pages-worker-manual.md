# Manual Cloudflare Pages + Worker Deployment Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prepare the repo's docs so the user can manually deploy the UI on Cloudflare Pages and the API on a Cloudflare Worker, with a safe launch and rollback plan.

**Architecture:** Split-origin deployment. The React/Vite UI is built to `dist/` and hosted on Cloudflare Pages. The Hono API in `worker/` is deployed with Wrangler using `worker/wrangler.toml`, pointed at the same Neon Postgres via `DATABASE_URL`. `APP_ORIGIN` and `VITE_API_BASE_URL` tie the two origins together; `RATE_LIMIT` KV is recommended for production rate limits.

**Tech Stack:** Cloudflare Pages, Cloudflare Workers, Wrangler 4.7, Hono, Neon Postgres, Vite 5, Node 22.

**Spec:** `docs/superpowers/specs/2026-12-19-cloudflare-pages-worker-manual-design.md`

## Global Constraints

- No application runtime code changes. Documentation/config preparation only.
- Keep root `wrangler.toml` (unified Worker+Assets) unchanged; use `worker/wrangler.toml` for the split API Worker.
- Exact values: build `npm ci && npm run build`, output `dist`, `NODE_VERSION=22`, Pages build var `VITE_API_BASE_URL=<worker URL>`, Worker var `APP_ORIGIN=<pages URL>`, health paths `/api/health` and `/api/health/db`.
- Secrets never in git: `DATABASE_URL`, `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY`, `ANTHROPIC_API_KEY`.
- Turnstile hostname: the Pages origin. `PUBLIC_URL`: the Pages origin.
- `RATE_LIMIT` KV binding is optional but recommended; document both states.
- Shipping-and-launch requires: pre-launch checklist, monitoring plan, rollback plan, no feature flag needed (config-only change).

## Review Focus

- Cross-origin login: `APP_ORIGIN` mismatch or missing `VITE_API_BASE_URL` breaks cookies/CORS — pin both in verification steps.
- Turnstile: widget rendered on Pages but verified on Worker; wrong hostname makes every submission fail — pin in smoke test.
- Neon scale-to-zero: first `/api/health/db` may pause; liveness is `/api/health` only — pin in monitoring section.
- Rate limiting: without KV binding, limits are per-isolate best effort — pin as a recommended production step.
- Rollback: Worker and Pages deploy independently; a mismatch between `VITE_API_BASE_URL` and the live Worker URL breaks the UI — pin a paired rollback procedure.

---

### Task 1: Rewrite the Cloudflare section of DEPLOYMENT.md as a manual guide

**Files:**
- Modify: `DEPLOYMENT.md` (section "Cloudflare (recommended for this repo)", Option B)

**Interfaces:**
- Consumes: existing `worker/wrangler.toml`, `client/vite.config.js`, `worker/src/lib/cors.js`, `worker/src/lib/auth.js`.
- Produces: a single ordered manual flow the user can follow without scripts.

- [ ] **Step 1: Replace the option list with a manual split-origin flow**

Cover, in order: prerequisites (Node 22, Wrangler auth, Neon project, Cloudflare account); Neon pooled `DATABASE_URL`; optional `RATE_LIMIT` KV namespace creation; Worker secrets with exact `wrangler secret put` commands from `worker/`; editing `APP_ORIGIN` in `worker/wrangler.toml` to the Pages URL; `npx wrangler deploy` from `worker/`; Pages project with build command `npm ci && npm run build`, output `dist`, `NODE_VERSION=22`, build-time `VITE_API_BASE_URL`; Turnstile hostname; verification via `/api/health`, `/api/health/db`, `/api/config`, login, one survey submission, CSV/PDF.

- [ ] **Step 2: Add a note that the root `wrangler.toml` is the unified path and must not be used for split deployment**

- [ ] **Step 3: Verify doc anchors and commands by reading the file back**

Run: `grep -n "APP_ORIGIN\|VITE_API_BASE_URL\|wrangler secret put\|/api/health\|RATE_LIMIT" DEPLOYMENT.md`
Expected: all present in the Cloudflare section.

### Task 2: Align docs/cloudflare-port/DEPLOY.md with the manual flow

**Files:**
- Modify: `docs/cloudflare-port/DEPLOY.md`

**Interfaces:**
- Consumes: Task 1's values and the verified dry-run output (`worker/wrangler.toml` bundles cleanly).
- Produces: a concise command-level companion with exact config edits and a deployment order.

- [ ] **Step 1: Update the Worker section to use `worker/wrangler.toml` explicitly**

Include `cd worker`, `npx wrangler secret put <name>`, `APP_ORIGIN` edit, `[[kv_namespaces]]` snippet with a placeholder id, and `npx wrangler deploy`. Remove references to the root `npm run deploy:cf`/`deploy:worker` scripts as the primary path; note them only as optional shortcuts.

- [ ] **Step 2: Update the Pages section with explicit dashboard fields**

Build command `npm ci && npm run build`, output `dist`, `NODE_VERSION=22`, build env `VITE_API_BASE_URL=<worker URL>`. Note that changing this variable requires a rebuild.

- [ ] **Step 3: Add a verification and rollback subsection**

Verification: health endpoints, `/api/config`, cross-origin login from Pages, one submission, CSV/PDF, Turnstile box. Rollback: redeploy previous Worker version or Pages deployment; keep `VITE_API_BASE_URL` and `APP_ORIGIN` in sync.

### Task 3: Add launch checklist, monitoring and rollback to GO_LIVE.md and CHANGELOG.md

**Files:**
- Modify: `GO_LIVE.md`, `CHANGELOG.md`

**Interfaces:**
- Consumes: Task 1 and Task 2 flows, shipping-and-launch checklist.
- Produces: a host-choice entry for Cloudflare split origin and a rollback plan.

- [ ] **Step 1: Add Cloudflare Pages + Worker to the host choice and pre-deploy checklist**

Include: Neon project, KV namespace decision, Turnstile hostname, Worker secrets, Pages build-time API URL, `APP_ORIGIN`, and the note that no feature flag is needed.

- [ ] **Step 2: Add monitoring and rollback entries**

Monitor Worker logs, Pages build/deploy history, Neon monitoring, `/api/health` and `/api/health/db`. Rollback triggers: 5xx spike, login failures from Pages, /api/health/db failing, Turnstile failures. Rollback steps: redeploy prior Worker/Pages deploy, keep origin vars paired; data rollback via Neon snapshot/per-survey JSON backup.

- [ ] **Step 3: Add an Unreleased CHANGELOG entry** describing the manual Cloudflare guide.

### Task 4: Final verification

**Files:** none (verification only)

- [ ] **Step 1: Re-run the Worker bundle dry-run**

Run: `npx wrangler deploy --dry-run --outdir /tmp/opencode/cf-verify` from `worker/`.
Expected: exit 0, "Total Upload" line, no auth prompt.

- [ ] **Step 2: Run the project checks**

Run: `npm test && npm run build && npm audit --omit=dev`.
Expected: 16 tests pass, Vite build succeeds, 0 high/critical advisories.

- [ ] **Step 3: Check docs consistency**

Run: `grep -rn "New > Blueprint\|deploy:cf\|deploy:worker" DEPLOYMENT.md GO_LIVE.md docs/cloudflare-port/DEPLOY.md`
Expected: no manual-flow step instructs using a Blueprint; script names appear only as optional shortcuts.

- [ ] **Step 4: Commit the prepared docs** (only if the user asks for a commit; otherwise leave the working tree modified and report it).
