# Worker API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port the existing Express survey API to a Cloudflare Worker (Hono + Neon serverless Postgres) with route/CORS/cookie parity for the Pages frontend.

**Architecture:** Add a `worker/` Worker app that reuses pure `shared/` logic and ports server route behavior into fetch handlers. Keep Node/Express server intact until cutover. Use Neon serverless driver for Postgres, Web Crypto for session/reset tokens, and explicit CORS/cookie policy for Pages↔Worker split origin.

**Tech Stack:** Cloudflare Workers, Hono, `@neondatabase/serverless`, Web Crypto, existing React/Vite client.

**Spec:** `docs/cloudflare-port/SPEC-worker-api.md` (depends on approved `docs/cloudflare-port/CAPABILITY-MAP.md`, `docs/cloudflare-port/SPEC-pages-frontend.md`)

## Global Constraints

- Keep existing `/api/*` route paths, payloads, and status codes compatible with current client.
- Keep owner/admin/disabled authz behavior unchanged.
- No wildcard CORS with credentials; allow only configured origins.
- Session cookie: `HttpOnly; Secure; SameSite=None; Path=/` for cross-origin HTTPS, `SameSite=Lax` for local same-origin.
- No secrets in source; all secrets/bindings from Worker env.
- Do not break existing Node e2e path.

## Review Focus

- Split-origin login: preflight + `Set-Cookie` + subsequent `credentials: include` requests succeed.
- Disabled-user session: disabled account cannot use old session/token.
- JSON/body size: large backup restore rejected/handled safely; malformed JSON returns 400.
- Authz: non-owner cannot access another user's survey; admin can.
- Rate/abuse controls missing in first slice are documented risk (handled by `abuse-controls` module).

---

### Task 1: Worker scaffold

**Files:**
- Create: `worker/package.json`
- Create: `worker/wrangler.toml`
- Create: `worker/src/index.js`
- Create: `worker/src/lib/response.js`

**Interfaces:**
- Produces: Worker entry `export default { fetch }` serving `GET /api/health` => `{ok:true}`.

- [ ] **Step 1: Write failing smoke check command**
Run: `cd worker && npx wrangler --version`
Expected: command resolves after install.

- [ ] **Step 2: Add minimal Hono app**
Implement `GET /api/health` and unknown `/api/*` JSON 404.

- [ ] **Step 3: Run local check**
Run: `cd worker && npm install`
Expected: installs.

- [ ] **Step 4: Commit**
`git add worker && git commit -m "scaffold worker api"`

### Task 2: DB adapter (Neon)

**Files:**
- Create: `worker/src/lib/db.js`
- Test/manual: `worker/src/routes/health.js` (optional)

**Interfaces:**
- Produces: `getDb(env)` returning `query(sql, params)` and `transaction(fn)` over Neon serverless Postgres.

- [ ] **Step 1: Add failing route `/api/health/db` expecting DB ok**
- [ ] **Step 2: Implement Neon adapter using `DATABASE_URL`**
- [ ] **Step 3: Verify with wrangler dev + local env**
Run: `curl http://127.0.0.1:8787/api/health/db`
Expected: 200 JSON.
- [ ] **Step 4: Commit**

### Task 3: Auth primitives + CORS/cookies

**Files:**
- Create: `worker/src/lib/cors.js`
- Create: `worker/src/lib/auth.js`
- Modify: `worker/src/index.js`

**Interfaces:**
- Produces: `requireUser`, `requireAdmin`, cookie set/clear, CORS middleware.

- [ ] **Step 1: Write tests for cookie/cors helpers (node test)**
- [ ] **Step 2: Run tests to see fail**
- [ ] **Step 3: Implement helpers**
- [ ] **Step 4: Run tests pass**
- [ ] **Step 5: Commit**

### Task 4: Auth/admin routes

**Files:**
- Create: `worker/src/routes/auth.js`
- Create: `worker/src/routes/admin.js`
- Modify: `worker/src/index.js`

**Interfaces:**
- Produces: route parity for register/login/logout/me/change-password/forgot/reset/admin users.

- [ ] **Step 1: Add route handlers with same payloads/statuses**
- [ ] **Step 2: Manual smoke with curl/wrangler dev**
- [ ] **Step 3: Commit**

### Task 5: Survey/report/public routes

**Files:**
- Create: `worker/src/routes/surveys.js`
- Create: `worker/src/routes/public.js`
- Create: `worker/src/routes/reports.js`

**Interfaces:**
- Produces: parity for survey CRUD/publish/responses/backup/restore/report/crosstab/csv/pdf/themes/public submit.

- [ ] **Step 1: Port pure report/export logic by importing/reusing shared code**
- [ ] **Step 2: Implement handlers**
- [ ] **Step 3: Smoke test main flows**
- [ ] **Step 4: Commit**

### Task 6: Import + compatibility

**Files:**
- Create: `worker/src/routes/import.js`
- Modify: `worker/src/index.js`

**Interfaces:**
- Produces: template download and multipart import using `formData()`.

- [ ] **Step 1: Implement template endpoints**
- [ ] **Step 2: Implement import parse path (Worker-compatible parser)**
- [ ] **Step 3: Smoke test**
- [ ] **Step 4: Commit**

### Task 7: Frontend/Docs cutover notes

**Files:**
- Modify: `docs/cloudflare-port/SPEC-worker-api.md` (notes)
- Modify: `README.md` or deploy docs (minimal pointer)

- [ ] **Step 1: Document env/bindings**
- [ ] **Step 2: Verify build/tests**
Run: `npm test && npm run build`
- [ ] **Step 3: Commit**
