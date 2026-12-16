# Cloudflare Deploy (Option 2: Pages + Worker + Neon)

## Architecture
- Frontend: Cloudflare Pages (`dist/` from `npm run build`)
- API: Cloudflare Worker (`worker/`)
- DB: Neon Postgres (`DATABASE_URL`)

## Frontend (Pages)
- Build command: `npm run build`
- Output dir: `dist`
- Env: `VITE_API_BASE_URL=https://<your-worker>.workers.dev`

## Worker
From `worker/`:
```bash
npm install
npx wrangler secret put DATABASE_URL
npx wrangler secret put TURNSTILE_SECRET_KEY   # optional
npx wrangler secret put ANTHROPIC_API_KEY       # optional
npx wrangler secret put RESEND_API_KEY          # optional
npx wrangler secret put MAIL_FROM               # optional
npx wrangler secret put PUBLIC_URL              # Pages URL
npx wrangler deploy
```

From the repository root, either of these works:
```bash
npm run deploy:worker   # runs wrangler in worker/ with its pinned dependency
npx wrangler deploy     # uses the root wrangler.toml, for hosts with a fixed deploy command
```
The root `wrangler.toml` points wrangler at `worker/src/index.js`. Without a Worker config at the root, wrangler treats the root Vite app as a Workers+Vite project and fails on its Vite version requirement; that Vite app is the Pages frontend built by `npm run build`, not the Worker. Keep the root `wrangler.toml` and `worker/wrangler.toml` in sync (name, compatibility date, flags, vars), and keep the Worker runtime packages (`hono`, `@neondatabase/serverless`) in both `package.json` files: CI installs only the root dependencies, so bundling from the root needs them there too.

`worker/wrangler.toml` vars:
- `APP_ORIGIN=https://<your-pages>.pages.dev` (comma-separated for multiple origins)
- Optional: `ALLOW_REGISTRATION=true` to allow new sign-ups after the first owner exists (they are created as non-admin users). Leave unset to keep registration closed.
- Recommended for production: `[[kv_namespaces]]` binding `RATE_LIMIT` for per-IP rate limiting. Without it, auth/import/public-submission limits are inactive.

A daily Cron Trigger (`0 3 * * *`) runs the same response-retention purge as the Node server. It is enabled in both `wrangler.toml` files; keep them in sync.

Request limits match the Node server: 1 MB for normal JSON requests, 25 MB for `/api/restore`, and a 10 MB uploaded file for `/api/import`.

## Parity / cutover
- Worker supports CSV/JSON/TXT/XLSX/DOCX import (XLSX/DOCX parsed via built-in zip/XML parser; complex spreadsheets should still be exported as CSV for best fidelity).
- PDF report uses `pdf-lib` (Worker-safe) via shared `shared/pdf.js` for both Node and Worker.
- AI theme grouping endpoint is ported.
- Rate limiting is active only when `RATE_LIMIT` KV binding is configured.
- Node/Express server remains available for legacy/local use (`npm run start` / `npm run dev`), but Cloudflare Pages+Worker is the primary deploy path.

## Verification
- Node path: `npm test` and `npm run e2e`
- Worker-path smoke (local): `DATABASE_URL=postgres://... npm run e2e:worker` (runs Worker API via `worker/src/node-serve.js` + split-origin frontend; requires local Postgres)

## Deploy (do this with your Cloudflare/Neon creds)
1. Create Neon DB and copy `DATABASE_URL`.
2. Deploy Worker: in `worker/` set secrets (`DATABASE_URL`, optional Turnstile/Anthropic/Resend/MAIL_FROM/PUBLIC_URL`) then `npx wrangler deploy`. From the repository root, use `npx wrangler deploy` or `npm run deploy:worker`.
3. Set `worker/wrangler.toml` `APP_ORIGIN` to Pages origin.
4. Deploy Pages: build `npm run build`, output `dist`, env `VITE_API_BASE_URL=https://<worker>.workers.dev`.
5. Smoke test: register first admin, create/publish survey, submit response, report CSV/PDF, import XLSX/DOCX.
