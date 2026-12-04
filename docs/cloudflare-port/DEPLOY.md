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
- Worker supports CSV/JSON/TXT import; XLSX/DOCX import currently returns 501 on Worker.
- PDF report and AI theme grouping: theme endpoint ported; PDF export still needs Worker-safe PDF path.
- Rate limiting not yet KV-backed.
- Use Node server (`npm run start`) for full legacy parity until Worker gaps are closed.
