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

From the repository root (for CI hosts with a deploy command), use:
```bash
npm run deploy:worker
```
This runs wrangler in `worker/`, where `wrangler.toml` and the pinned wrangler dependency live.
Do **not** run `npx wrangler deploy` at the repository root: with no Worker config there, wrangler treats the root Vite app as a Workers+Vite project and fails on its Vite version requirement. That Vite app is the Pages frontend, built by `npm run build`, not the Worker.

`worker/wrangler.toml` vars:
- `APP_ORIGIN=https://<your-pages>.pages.dev` (comma-separated for multiple origins)
- Optional: `[[kv_namespaces]]` binding `RATE_LIMIT` for per-IP rate limiting.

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
2. Deploy Worker: in `worker/` set secrets (`DATABASE_URL`, optional Turnstile/Anthropic/Resend/MAIL_FROM/PUBLIC_URL`) then `npx wrangler deploy`. From the repository root, use `npm run deploy:worker` instead.
3. Set `worker/wrangler.toml` `APP_ORIGIN` to Pages origin.
4. Deploy Pages: build `npm run build`, output `dist`, env `VITE_API_BASE_URL=https://<worker>.workers.dev`.
5. Smoke test: register first admin, create/publish survey, submit response, report CSV/PDF, import XLSX/DOCX.
