# Manual Cloudflare Pages + Worker Deployment — Design

## Intent

The user will deploy this project themselves: UI on Cloudflare Pages, API on a Cloudflare Worker, without a deploy script, CI pipeline, or Blueprint. The repo must be prepared with an exact, step-by-step guide and a safe launch/rollback plan.

## Goals

- Document the split-origin manual flow end to end: Neon, KV, Worker secrets and deploy, Pages build settings, Turnstile, verification.
- Pin every exact value: build commands, `VITE_API_BASE_URL`, `APP_ORIGIN`, `NODE_VERSION`, KV binding, secret names, health paths.
- Include the shipping-and-launch pre-launch checklist, monitoring and rollback for this topology.
- Keep the existing unified Worker+Assets path in the root `wrangler.toml` untouched.

## Non-goals / anti-goals

- No app runtime code changes, no new deploy scripts, no CI/Builds automation.
- No actual deployment by the agent (no Cloudflare credentials).
- Do not convert the app to a single Worker serving static assets.

## Constraints

- The Worker bundles npm packages (`hono`, `@neondatabase/serverless`, `pdf-lib`), so a dashboard-editor-only Worker is not possible without committing a prebuilt bundle. "Manual" means explicit Wrangler commands run by the user from `worker/`, plus a Pages project configured in the dashboard.
- `VITE_API_BASE_URL` is compiled into the client and must be set as a **build-time** Pages environment variable.
- `APP_ORIGIN` must be the exact Pages origin (comma-separated for multiple). It drives CORS, CSRF origin checks and credentialed requests.
- Worker auth cookies are `SameSite=None; Secure` on HTTPS; the client sends `credentials: include` when `VITE_API_BASE_URL` is set. Split-origin login fails if either side is misconfigured.
- Turnstile must allow the **Pages** hostname (where the widget renders), while verification happens on the Worker.
- `RATE_LIMIT` KV binding is optional; without it, auth/import/submission limits are best-effort per isolate only.
- Neon Free suspends compute after 5 idle minutes; `/api/health` is DB-independent, `/api/health/db` touches the DB.
- Cloudflare Pages needs `NODE_VERSION=22` for the repo's `engines` floor of `>=22.9.0`.

## Approaches

1. **Unified Worker + static assets** (root `wrangler.toml`): one origin, no CORS; rejected because the user explicitly wants Pages and Worker deployed separately.
2. **Split Pages + Worker** (`worker/wrangler.toml`): chosen. Matches the request and the repo's existing API-only Worker config.
3. **Dashboard-only Worker with a committed prebuilt bundle**: rejected as unnecessary complexity and a stale-artifact risk.

## Decisions made here

- Keep root `wrangler.toml` as-is; use `worker/wrangler.toml` for the API Worker.
- "Manual" = user runs `wrangler secret put` and `npx wrangler deploy` from `worker/`; Pages is created and configured in the Cloudflare dashboard.
- Document the KV namespace creation and binding as a recommended (not mandatory) production step.
- Document secrets through Wrangler CLI with a dashboard alternative.

## What is left to the builder

Nothing in application code. Documentation preparation only, then a step-by-step handoff to the user.
