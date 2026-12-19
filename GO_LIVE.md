# Go-Live Checklist

Work through this in order. Each step links to the full instructions.

## Before deploying
- [ ] Read SECURITY_REVIEW.md. Note the items marked "Open, by design".
- [ ] Decide your host: **Render Free + Neon Free** (DEPLOYMENT.md section 1), **Cloudflare Pages + Worker, manual** (Cloudflare section), or Docker on a VPS (section 2).
- [ ] Confirm the Neon project and note its pooled connection string (never commit it).
- [ ] Decide your public address. Render gives `*.onrender.com`; Pages gives `*.pages.dev`. A custom domain is in DEPLOYMENT.md section 4.
- [ ] Create a Cloudflare Turnstile widget and note its site key and secret key. On the split Cloudflare setup, add the **Pages** hostname to the widget.
- [ ] For password reset, create a Resend API key and verify a sending domain. **SMTP ports are blocked on Render Free**; the Worker uses the Resend HTTPS API.
- [ ] Decide whether respondents' answers may be sent to Anthropic (AI theme grouping). If not, leave `ANTHROPIC_API_KEY` empty.

## Deploying on Render (manual)
- [ ] Code is in a Git repository; `.env`, `.env.local` and `.neon` are excluded.
- [ ] Web Service created manually via **New > Web Service** (not Blueprint) on `plan: free`, with no Render database.
- [ ] Environment variables set on the Render service: `DATABASE_URL` (Neon pooled), `PGSSL=true`, `PUBLIC_URL`, `TRUST_PROXY=1`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `RESEND_API_KEY`, `MAIL_FROM`, and optionally `ANTHROPIC_API_KEY`.
- [ ] `ALLOW_REGISTRATION=true` for the first account; plan to set it to `false` immediately after.
- [ ] Deployment reaches **Live**; `/api/health` returns `{"ok":true}` (liveness, no DB).
- [ ] `/api/health/db` returns `{"ok":true}` and `/api/config` returns your Turnstile site key.
- [ ] Secrets are stored only in Render/Neon dashboards, not in the repository.

## Deploying on Cloudflare Pages + Worker (manual)
- [ ] Wrangler installed and logged in; a `RATE_LIMIT` KV namespace created and bound in gitignored `worker/wrangler.local.toml` or the dashboard, with no id committed.
- [ ] Worker secrets set with `wrangler secret put`: `DATABASE_URL`, `TURNSTILE_SECRET_KEY`, optional `RESEND_API_KEY` and `ANTHROPIC_API_KEY`.
- [ ] Worker vars set in gitignored `worker/wrangler.local.toml`, dashboard (**Settings > Variables**), or `--var` — not in git: `APP_ORIGIN` = the exact UI origin, `TURNSTILE_SITE_KEY`, `PUBLIC_URL` = Pages URL, `MAIL_FROM`, optional `ALLOW_REGISTRATION`. Dashboard vars require `--keep-vars` on every deploy.
- [ ] Worker deployed from `worker/` with `--config wrangler.local.toml` (or `--config wrangler.toml --keep-vars` when vars are dashboard-managed); URL recorded.
- [ ] Pages project connected to Git: build `npm ci && npm run build`, output `dist`, `NODE_VERSION=22`, build-time `VITE_API_BASE_URL` = the Worker URL.
- [ ] Origin loop closed: `APP_ORIGIN` and `VITE_API_BASE_URL` point at each other's current URLs.
- [ ] Turnstile widget allows the Pages hostname.
- [ ] `<worker>/api/health`, `/api/health/db` and `/api/config` all return OK. Login is tested **from the Pages URL** to exercise cross-site cookies.
- [ ] No feature flag needed — this is a configuration/deployment change, not a new user-facing feature.

## First run
- [ ] Create the owner account from the login screen. Set `ALLOW_REGISTRATION=false` afterwards.
- [ ] Confirm the login screen no longer offers "Create account".
- [ ] Test **Forgot password?** with your own address; confirm the email arrives and the link works.
- [ ] Build a test survey with a consent statement, publish it, and submit one response from a private browser window. Check the Turnstile box appears, the consent tick is required, and the response shows in the report.
- [ ] Download the report as PDF and CSV, and confirm both open correctly.
- [ ] Download a backup of the test survey, delete it using the typed-title confirmation, restore the backup, and confirm the responses came back.
- [ ] Delete the test survey and its restored copy.

## Data protection
- [ ] Neon Free has **no scheduled backups**: schedule `pg_dump` or keep a manual snapshot, and test one restore (DEPLOYMENT.md section 5).
- [ ] Neon usage (100 CU-hours, 1 GB storage, 5 GB egress per project/month) is known and monitored.
- [ ] Each public survey that collects personal data has a consent statement and a retention period you have chosen.
- [ ] You know how to delete a respondent's responses on request (report page, Responses section).

## Free-tier limits to accept or upgrade from
- [ ] Render Free spins down after 15 min idle; the next visit takes ~1 minute to wake. Survey links may be slow after idle.
- [ ] Render Free allows 750 instance hours/month, has 0.1 CPU / 512 MB RAM, no SSH, and blocks SMTP ports.
- [ ] Rollback on Render Free is limited to the two most recent deploys.
- [ ] Neon Free suspends compute after 5 min idle, gives ~6 hours of point-in-time restore, and has no uptime SLA.

## Rollback plan (decide before launch)
- [ ] Render app rollback: dashboard → **Deploys** → select an earlier successful deploy → **Rollback**, or revert the commit and push to `main`.
- [ ] Render config-only rollback: change the setting back in the Settings/Environment tab; a git push does not overwrite dashboard settings.
- [ ] Cloudflare Worker rollback: Worker dashboard → **Deployments** → activate an earlier deployment, or revert the commit and `npx wrangler deploy` again.
- [ ] Cloudflare Pages rollback: Pages project → **Deployments** → promote an earlier deployment.
- [ ] After any Cloudflare rollback, `VITE_API_BASE_URL` and `APP_ORIGIN` still point at each other's current URLs — a mismatch breaks login even when both services are up. If a rollback used dashboard vars, confirm `--keep-vars` was used on the last deploy.
- [ ] Data rollback: restore a Neon snapshot/branch, or a per-survey JSON backup from the builder (Neon keeps ~6 h of history on Free).
- [ ] Rollback triggers: 5xx spike on `/api/config` or `/api/surveys`, cross-origin login failures, Turnstile failures for every submission, `/api/health/db` failing, Neon HTTP 402, or unexpected new accounts.

## Ongoing
- [ ] Run `npm audit --omit=dev` before each update. Current result: 0 high/critical; 6 moderate advisories remain in `exceljs`/`archiver` (owner-only file import) and `hono` (Cloudflare Worker path, not used by the Render Node server). No fixed versions are published in the current registry for these.
- [ ] Review Render Logs or Worker logs + Pages deployment history, and Neon Monitoring, for the first hour after each deployment (Neon Free retains 1 day of metrics).
- [ ] Rotate the Neon connection string, Turnstile secret, and Resend key at least yearly, and immediately if they may have been exposed.
- [ ] Take a backup before any upgrade (DEPLOYMENT.md section 6).
- [ ] Move off the free tiers if you need always-on links, email delivery via SMTP, scheduled backups, or an SLA.
