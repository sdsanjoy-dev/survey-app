# Spec: worker-api

## Objective
Port the existing Express/Node API (`server/src/index.js` + auth/import/pdf/mail/turnstile/themes/db helpers) to a Cloudflare Worker (fetch runtime) while preserving route and behavior parity for the Pages frontend.

## Assumptions
- Approved map (Option 2): Pages frontend, Worker API, Neon Postgres.
- `pages-frontend` is done: client uses `VITE_API_BASE_URL` and SPA fallback.
- Free tier: Cloudflare Workers + Neon; no long-lived Node process.
- Split origin in production (Pages origin != Worker origin); same-origin `/api` still supported in local dev.

## Tech Stack
- Worker runtime: `fetch(request, env, ctx)`.
- Router: Hono (small, Worker-native) or equivalent lightweight fetch router. (Default: Hono.)
- Validation/JSON parsing: native `Request.json()`/`formData()`; keep existing shared validators (`shared/*`) where runtime-compatible.
- Crypto: Web Crypto (`crypto.subtle`/`crypto.getRandomValues`) for tokens/hashes; keep password hash format compatible or migrate with backward verification.

## Commands
- Dev: `npx wrangler dev` (after module scaffolding)
- Deploy: `npx wrangler deploy` from `worker/`, or `npx wrangler deploy` / `npm run deploy:worker` from the repo root (root `wrangler.toml` points at `worker/src/index.js`)
- Type/check (if JS only): `node --check` for shared modules; build: `npm run build` (client)
- Tests: existing `npm test`; e2e updated/added in `deploy-docs` (Node-server e2e remains for legacy path until cutover)

## Project Structure
- `worker/src/index.js` (or `worker/src/index.ts`) — Worker entry, route mounting
- `worker/src/routes/*` — auth/admin/surveys/public/import/export
- `worker/src/lib/*` — request helpers, cookies, cors, errors
- `server/src/*` — retained temporarily as reference/legacy Node path until cutover complete
- `shared/` — reused pure logic (`schema.js`, `report.js`) when compatible

## Route Parity (must keep)
- Auth: `POST /api/auth/register|login|logout|forgot|reset`, `GET /api/auth/me`, `POST /api/auth/change-password`
- Admin: `GET/POST /api/admin/users`, `PATCH /api/admin/users/:id`
- Surveys (owner/admin access rules unchanged): list/create/get/put/publish/delete, responses list/delete, backup/restore
- Reports/exports: report, crosstab, export.csv, report.pdf, themes
- Public: `GET /api/config`, `GET /api/public/surveys/:id`, `POST /api/public/surveys/:id/responses`
- Import: `GET /api/import/template.:format`, `POST /api/import`
- Errors: JSON errors, 404 `{error:"Not found."}` for unknown `/api/*`

## Code Style
Handlers return Responses; shared middleware style for auth/cors/errors.

```js
app.get('/api/auth/me', requireUser(), (c) => c.json(c.get('user')));
```

## Boundaries
- Always: preserve response shapes/status codes used by current client; preserve authz rules (owner/admin/disabled).
- Ask first: changing endpoint paths/payloads, dropping features, changing password hash format incompatibly.
- Never: expose secrets; use wildcard CORS with credentials; trust client role/id.

## Cross-Origin / Cookies
- CORS allowlist from env (`APP_ORIGIN`, optional previews). No `*` when credentials used.
- `Access-Control-Allow-Credentials: true`, allow `Content-Type`, methods incl. PATCH/DELETE.
- Session cookie: `HttpOnly; Secure; SameSite=None; Path=/; Max-Age/Expires` for cross-origin HTTPS; `SameSite=Lax` for local same-origin dev.
- Frontend must send `credentials: 'include'` when `VITE_API_BASE_URL` is set (follow-up change in `pages-frontend` code; record in implementation).

## Testing Strategy
- Unit: keep `npm test` passing for shared logic.
- Worker-local smoke: `wrangler dev` + DevTools/ curl for auth cookie, CORS preflight, config, public submit.
- E2E: adapt/add worker-mode e2e in `deploy-docs` module; do not break existing Node e2e until cutover.

## Success Criteria
- All existing API routes respond with compatible JSON/status codes from Worker runtime.
- Login/session works across Pages -> Worker origin (CORS + cookie).
- Admin/owner authz and disabled-user behavior unchanged.
- No Node-only Express/multer/nodemailer/rate-limit/pg imports remain in Worker entry path.

## Open Questions
- Keep Node/Express server as fallback during migration? (default: yes until `deploy-docs` cutover.)
- Password-hash compatibility: keep scrypt format via Node-compat? (default: implement WebCrypto-compatible verifier and migrate-on-login or keep Node compat flag; decide in data-store/auth implementation.)

## Implementation status (2026-12-04)
- Scaffolded Worker (`worker/` Hono app, CORS, Neon Pool DB adapter, migrations, auth/cookie helpers).
- Ported routes: auth, admin users, surveys CRUD/publish/responses/delete, backup/restore, report/crosstab/csv export, public config/survey/response submit, template downloads, import, AI themes, PDF report.
- Password reset uses Resend API when `RESEND_API_KEY`+`MAIL_FROM` set (fallback logs link).
- Turnstile verification supported in Worker public submit when `TURNSTILE_SECRET_KEY` set.
- XLSX/DOCX import supported in Worker via built-in zip/XML parser (CSV/JSON/TXT also supported).
- PDF report uses `pdf-lib` (`shared/pdf.js`) for Worker-safe parity across Node and Worker.
- Rate limiting active when `RATE_LIMIT` KV binding is configured.
- Frontend split-origin credentials handled by `VITE_API_BASE_URL` + `credentials: include`.
- Node/Express server retained as legacy/local fallback; Pages+Worker is the primary deploy target.
