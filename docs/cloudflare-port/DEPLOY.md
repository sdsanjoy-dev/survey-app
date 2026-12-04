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

`worker/wrangler.toml` vars:
- `APP_ORIGIN=https://<your-pages>.pages.dev` (comma-separated for multiple origins)

## Notes / parity gaps
- Worker supports CSV/JSON/TXT import. XLSX/DOCX import returns 501 on Worker (use CSV/JSON/TXT).
- PDF report endpoint is available on Worker via lightweight built-in PDF generator (simpler formatting than Node/pdfkit).
- AI theme grouping endpoint is ported.
- Rate limiting is active only when `RATE_LIMIT` KV binding is configured.
- For strict legacy parity (XLSX/DOCX parsing, pdfkit layout), use Node server (`npm run start`).
