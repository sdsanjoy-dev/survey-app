# Capability Map: Cloudflare Free Tier Port (Option 2)

Approved direction: deploy frontend on Cloudflare Pages, API on Cloudflare Workers, use Neon free Postgres (external) for data. Keep feature parity with current app where Worker-compatible.

| Module id | Responsibility | Depends on |
|---|---|---|
| pages-frontend | Vite static build (`dist/`) for Cloudflare Pages; frontend API base URL/env; SPA routing/assets | — |
| worker-api | Replace Express/Node server with Worker/Hono fetch handlers; cookie auth/CORS; route parity | pages-frontend |
| data-store | Neon serverless Postgres driver; port db init/migrations/queries; sessions/password resets; transactional flows | worker-api |
| abuse-controls | Turnstile verification, honeypot/timing, rate limits backed by Cloudflare KV/D1 (no in-memory state) | worker-api, data-store |
| files-exports | CSV/XLSX/DOCX/TXT/JSON import, CSV/PDF export, backup/restore using Worker-compatible handling | data-store |
| mail-notify | Password reset delivery via fetch-based email provider API (no SMTP nodemailer dependency in Worker) | worker-api |
| deploy-docs | Wrangler/Pages config, env/bindings/secrets, migration/deploy/runbook docs | all |

Build order: pages-frontend -> worker-api -> data-store -> abuse-controls, files-exports, mail-notify -> deploy-docs

## Constraints / defaults
- Database: Neon free Postgres (Option 2), not D1.
- Runtime: Cloudflare Workers (fetch) + Pages; no long-lived Node process.
- Parity target: existing survey/auth/admin/report/import/export/backup/reset/Turnstile/AI theme features.
- Known compatibility risks to resolve in module specs: `pdfkit`, `exceljs`, `mammoth`, `multer`, `nodemailer`, `express-rate-limit`, PGlite local path.
