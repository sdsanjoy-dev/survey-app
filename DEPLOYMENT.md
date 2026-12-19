# Deployment Guide

This guide covers these ways to run the app:

1. **Cloudflare Worker + static assets** (recommended Cloudflare option): one Worker serves the API and the Vite UI (same origin). This repo is already wired for it.
2. **Cloudflare Pages + separate Worker**: static UI on Pages, API on a Worker (two deployments, CORS/cross-origin cookies).
3. **Render**: managed hosting with HTTPS and a managed PostgreSQL database (Node server).
4. **Docker on a VPS** (for example Hetzner or DigitalOcean): more control, more upkeep.
5. **Local Docker** (for testing the production image).

Before you start, read [GO_LIVE.md](GO_LIVE.md), which lists every step in order. You need:

- This project, as a folder or a Git repository.
- A PostgreSQL database for production (the Cloudflare Worker path requires an external DB such as Neon; the Node server can also use an external `DATABASE_URL`).
- A Cloudflare account, for Turnstile (free) and for Cloudflare deployment.
- Optional: an Anthropic API key, for AI theme grouping.

---

## Cloudflare: Pages + Worker (manual, split origin)

This is the manual path: the React UI is built to `dist/` and hosted on **Cloudflare Pages**, and the Hono API runs on a separate **Cloudflare Worker**. They are two deployments on two origins. The repo also supports a unified single-Worker deploy (root `wrangler.toml` with `[assets]`); that path is **not** used here — leave it alone.

### Prerequisites

- Node.js 22+ and Wrangler installed locally: `npm --prefix worker install`
- Logged in: from `worker/`, run `npx wrangler login` (or set `CLOUDFLARE_API_TOKEN`)
- A Cloudflare account, a Neon Postgres project, and a Cloudflare Turnstile widget
- Your repo pushed to GitHub/GitLab so Pages can build from Git

### Step 1: Neon database (Free plan is fine)

Create a Neon project and copy its **pooled** connection string with `?sslmode=require`. The Worker uses it as `DATABASE_URL`; tables are created automatically on the first request by the Worker's migration routine. Do not commit the URL.

### Step 2: Rate-limit KV (recommended for production)

Rate limits on auth, import and public submissions are only best-effort per-isolate without a KV binding. Create one and bind it:

```bash
cd worker
npx wrangler kv namespace create RATE_LIMIT
```

Keep the namespace id out of git. Recommended: copy `worker/wrangler.toml` to `worker/wrangler.local.toml` (gitignored) and uncomment the `[[kv_namespaces]]` block there with the real id:

```toml
[[kv_namespaces]]
binding = "RATE_LIMIT"
id = "<real-id>"
```

Then deploy with `--config worker/wrangler.local.toml`. Alternative: add the binding in the dashboard (**Settings > Bindings > Add binding > KV Namespace**, variable name `RATE_LIMIT`). If you manage vars in the dashboard too, you must pass `--keep-vars` on every deploy — see step 3.

### Step 3: Worker secrets and vars (from `worker/`)

```bash
cd worker
npx wrangler secret put DATABASE_URL            # Neon pooled URL
npx wrangler secret put TURNSTILE_SECRET_KEY     # from the Turnstile widget
npx wrangler secret put RESEND_API_KEY           # optional: password reset email
npx wrangler secret put ANTHROPIC_API_KEY        # optional: AI theme grouping
```

Keep deployment-specific values out of git. Recommended: put them in the gitignored `worker/wrangler.local.toml` from step 2 and deploy with that config. Alternative: set them in the dashboard (**Settings > Variables**) or pass `--var KEY:value`. **If you set vars in the dashboard, add `--keep-vars` to every `wrangler deploy`** — Wrangler otherwise deletes dashboard vars that are absent from the config file. Secrets are never deleted by a deploy. `--var` values can appear in shell history, so the local config or dashboard is safer on shared machines.

- `APP_ORIGIN = "https://<your-project>.pages.dev"` — the exact Pages origin. This drives CORS, the cross-site origin check, and credentialed cookies. Comma-separate multiple origins. Do not leave `http://localhost:5173` in production.
- `TURNSTILE_SITE_KEY` — the public widget key
- `PUBLIC_URL = "https://<your-project>.pages.dev"` — used in password-reset links
- `MAIL_FROM` — e.g. `Surveys <no-reply@yourdomain.com>`
- `ALLOW_REGISTRATION` — omit (closed) or set `true` to allow extra sign-ups

### Step 4: Deploy the Worker

```bash
cd worker
npx wrangler deploy --config wrangler.local.toml   # recommended, gitignored config
# or: npx wrangler deploy --config wrangler.toml --keep-vars  # if vars live in the dashboard
```

Note the deployed URL, e.g. `https://survey-app.<subdomain>.workers.dev`. Check `https://<worker>/api/health` returns `{"ok":true}` and `/api/health/db` returns `{"ok":true}` (the latter may pause while a suspended Neon compute wakes).

### Step 5: Create the Pages project

In Cloudflare dashboard: **Workers & Pages > Create > Pages > Connect to Git**, select the repository, then set:

| Setting | Value |
|---|---|
| Build command | `npm ci && npm run build` |
| Output directory | `dist` |
| Root directory | leave blank (build runs at repo root) |
| `NODE_VERSION` | `22` |
| `VITE_API_BASE_URL` | the Worker URL from step 4 — **build-time** variable |

`VITE_API_BASE_URL` is compiled into the client. Changing it later requires a rebuild/redeploy. `client/public/_headers` is copied into `dist/` by Vite and supplies the security headers and SPA-safe CSP; no `_redirects` file is needed.

### Step 6: Close the origin loop

The Worker needs the Pages URL and Pages needs the Worker URL. The simplest order is: deploy the Worker with its local `APP_ORIGIN` default (step 4), create Pages (step 5), then set `APP_ORIGIN` to the real Pages URL in `worker/wrangler.local.toml` (or the dashboard, with `--keep-vars` on redeploy) and redeploy. If you deploy Pages first, rebuild it after the Worker URL is known.

### Step 7: Turnstile

In the Cloudflare Turnstile widget, add the **Pages** hostname (that is where the widget renders). The secret is verified by the Worker. A hostname mismatch makes every public submission fail with "Verification failed".

### Step 8: Verify

1. `GET https://<worker>/api/health` → `{"ok":true}`; `/api/health/db` → `{"ok":true}`; `/api/config` → your site key.
2. Open the Pages URL. Log in from **Pages** (not the Worker URL) so the cross-site cookie flow is exercised.
3. Create the first owner account, then close registration.
4. Publish a short survey with a consent statement; submit it from a private window. The Turnstile box must appear and the response must show in the report.
5. Download the report as PDF and CSV.

> **If the UI is served from a Worker (a `workers.dev` URL) instead of Pages:** that Worker applies its own CSP, so the API origin must be allowed in `connect-src`. `worker/src/index.js` now allows any HTTPS origin there, matching `_headers`. The API Worker still needs `APP_ORIGIN` set to the **UI's exact origin** — otherwise the next failure is CORS, not CSP. Set it in `worker/wrangler.local.toml`, in the dashboard (with `--keep-vars` on redeploy), or with `npx wrangler deploy --var APP_ORIGIN:<ui-url>`. Keep it out of `worker/wrangler.toml`.

### Step 9: Monitor and roll back

- **Monitor:** Worker logs and Pages deployment history, Neon Monitoring, `/api/health` (liveness), `/api/health/db` (DB reachability on demand). Watch for cross-site login failures and Turnstile failures during the first hour.
- **Roll back the Worker:** dashboard > Worker > **Deployments** > activate an earlier deployment, or revert the commit and `npx wrangler deploy` again.
- **Roll back Pages:** dashboard > Pages project > **Deployments** > promote an earlier deployment.
- **Keep the pair intact:** after either rollback, `VITE_API_BASE_URL` on Pages and `APP_ORIGIN` on the Worker must still point at each other's current URLs. A mismatch breaks login even though both services are up.
- **Data:** no schema rollback is performed; data lives in Neon. Use a Neon snapshot or per-survey JSON backups (section 5).

> CLI shortcuts exist (`npm run deploy:worker`, `npm run deploy:pages`, `npm run deploy:cf`), but the manual flow above is the supported path when deploying by hand.

---

## 1. Render + Neon (free tier)

This section deploys **manually** in the Render dashboard: one **free** Web Service plus a **free** Neon Postgres database via `DATABASE_URL`. No Blueprint is used. (`render.yaml` is kept in the repo only as an optional reference — leave it alone; choosing **New > Web Service** ignores it.)

Neon holds all data: Render's free Postgres expires after 30 days and has no backups, so no Render database is created.

Read **1.8 Free-tier limits** before using this for anything time-sensitive.

### 1.1 Push the code to Git

```bash
cd survey-app
git add .
git commit -m "Survey app v1.2.1"
git branch -M main
git remote add origin https://github.com/<you>/survey-app.git
git push -u origin main
```

Do not commit `.env` or `.env.local`. `.gitignore` excludes both, plus `.neon`.

### 1.2 Create the Neon database (Free plan)

1. Sign in at https://console.neon.tech and create a project on the **Free** plan.
2. Keep the default `production` branch. The app creates its own tables on start-up — no manual schema setup is needed.
3. Open **Connection Details**, choose your app role and database, and copy the **pooled** connection string. It looks like `postgresql://user:pass@ep-xxxx-pooler.<region>.aws.neon.tech/dbname?sslmode=require`.
4. Keep it private. You paste it into Render in step 1.5; never commit it.

The `neon.ts` file (Neon Auth + Functions) is optional platform wiring and is separate from the app's own login/users tables. You do **not** need to configure Neon Auth for this deployment. `/api/neon/status` (admin only) is just a diagnostic for that optional setup.

### 1.3 Create the Turnstile widget

1. Sign in at https://dash.cloudflare.com and open **Turnstile**.
2. Click **Add widget**, name it (for example `survey-app`).
3. Under **Hostnames**, add your Render hostname, for example `survey-app-xxxx.onrender.com`. Add your own domain later if you use one.
4. Choose **Managed** mode, save, and copy the **Site key** and **Secret key**.

### 1.4 Create the Web Service manually on Render

1. Sign in at https://render.com and click **New > Web Service**.
2. Connect your Git provider and select the `survey-app` repository. The repo's `render.yaml` is harmless — it is only used if you explicitly choose **New > Blueprint**.
3. Set:
   - **Name:** `survey-app` (this becomes `survey-app-xxxx.onrender.com`)
   - **Region:** any; `Oregon` is fine
   - **Branch:** `main`
   - **Runtime / Environment:** `Node`
   - **Plan:** `Free` (0.1 CPU / 512 MB)
   - **Build Command:** `npm ci && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
4. In the same form, add the environment variables from step 1.5. If you skip them, open the service's **Environment** tab and add them immediately after creation; Render redeploys on save.
5. Click **Create Web Service** and wait for the first build to finish.

If you need to change the build/start commands or health check path later, open **Settings** and edit them there; no Blueprint or YAML edit is involved.

### 1.5 Environment variables

Add these in the Render **Environment** tab (they stay in Render, never in git):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` — required; turns on secure cookies, the production CSP and static file serving |
| `NODE_VERSION` | `22` — `npm start` uses `--env-file-if-exists`, which needs Node 22.9+ |
| `DATABASE_URL` | Neon pooled connection string from step 1.2 (secret) |
| `PGSSL` | `true` — Neon requires TLS |
| `TRUST_PROXY` | `1` — so rate limits see real visitor IPs behind Render's proxy |
| `PUBLIC_URL` | `https://<your-app>.onrender.com`, no trailing slash |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | Keys from step 1.3 |
| `RESEND_API_KEY` | Optional — enables password reset email (see 1.9) |
| `MAIL_FROM` | e.g. `Surveys <no-reply@yourdomain.com>` |
| `ANTHROPIC_API_KEY` | Optional — enables AI theme grouping |
| `ALLOW_REGISTRATION` | `true` initially; set to `false` after the owner account exists |

`PORT` is supplied by Render automatically — do not set it. The build command creates `dist/` and `npm start` runs the same Node process that serves both the API and the built UI, so no separate static site or CORS setup is needed.

### 1.6 Confirm it works

1. Wait for the deploy to reach **Live** (first build takes a few minutes).
2. `GET /api/health` → `{"ok":true}`. This is the Render health check and never touches the DB.
3. `GET /api/health/db` → `{"ok":true}`. This proves Neon connectivity. The first call may pause while Neon wakes its compute.
4. `GET /api/config` → your Turnstile site key and `registrationOpen`.
5. Open the main URL, create the owner account, then set `ALLOW_REGISTRATION=false`.
6. Build a short test survey with a consent statement, publish it, submit one response from a private window. Check the Turnstile box appears and the response shows in the report. Download PDF and CSV.

### 1.7 Registration closes itself

The first account can always be created. Later sign-ups are blocked unless `ALLOW_REGISTRATION=true`. Setting it to `false` after creating the owner removes the "Create account" link entirely — recommended for a public deployment.

### 1.8 Free-tier limits (read this)

| Render Free | Neon Free |
|---|---|
| Spins down after 15 min idle; next request waits ~1 min to wake | Compute suspends after 5 min idle (cannot be disabled); first query wakes it |
| 750 instance hours/month; 0.1 CPU / 512 MB RAM | 100 CU-hours/project/month; autoscaling up to 2 CU |
| SMTP ports 25/465/587 **blocked** | 1 GB storage/project; 5 GB public egress/project/month |
| No SSH, no one-off jobs, no persistent disk | 1 manual snapshot; no scheduled backups; ~6 h point-in-time restore |
| Rollback only to the two most recent deploys | No uptime SLA; community support |

Consequences to plan for:

- A shared survey link may take about a minute to load after the service has been idle. Tell respondents to be patient, or upgrade the web service to a paid plan for always-on availability.
- Do not poll `/api/health/db` or `/api/config` from an external uptime checker — it would keep Neon awake and consume egress. `/api/health` is safe to poll.
- Watch Neon's usage page. Exceeding 5 GB egress in a month suspends compute and returns HTTP 402 until the next billing period; exceeding 100 CU-hours suspends compute too.
- If email delivery or CLI access matters, this free setup is not sufficient — see 1.9.

### 1.9 Password reset email on Render Free

Render Free blocks SMTP, so the `SMTP_*` variables will not work here. Use Resend's HTTPS API instead:

1. Create a Resend account and verify a sending domain (DNS records).
2. Set `RESEND_API_KEY` (secret) and `MAIL_FROM` (e.g. `Surveys <no-reply@yourdomain.com>`), plus `PUBLIC_URL`.
3. On the login screen, choose **Forgot password?** and check the inbox.

Without these, reset is disabled in production. The admin CLI (`node server/src/cli.js reset-password ...`) cannot be run on Render Free because there is no SSH; it still works on Docker/VPS.

### 1.10 Monitoring, rollout and rollback

There is no new user-facing feature in this deployment change, so no feature flag is needed: rolling back means selecting a previous deploy or reverting the config.

**Launch sequence**

1. Deploy from `main` with all secrets set.
2. Smoke test `/api/health`, `/api/health/db`, `/api/config`, login, one survey submission, PDF/CSV export.
3. Set `ALLOW_REGISTRATION=false`. Monitor Render Logs and Neon Monitoring for the first hour.
4. Only then share survey links.

**Monitor**

- Render: **Logs** — look for `Survey server listening` after each deploy and watch for `Unhandled error` lines.
- Neon: **Monitoring** — connection count, database size (Free retains 1 day of metrics).
- Probes: `/api/health` for liveness, `/api/health/db` on demand for DB reachability.

**Roll back**

- App: Render dashboard → **Deploys** → choose an earlier successful deploy → **Rollback** (Free keeps the two most recent). Or revert the commit and push to `main`.
- Config-only: change the setting back in Render's **Settings** or **Environment** tab (there is no Blueprint to sync). Settings changed in the dashboard are not overwritten by a git push; code changes do require a push and rebuild.
- Data: Neon console → **Branches** → restore from a manual snapshot or instant restore. On Free the history window is ~6 hours, so also keep per-survey JSON backups from the builder and periodic `pg_dump` exports (section 5).
- Roll back immediately on: repeated 5xx on `/api/config` or `/api/surveys`, `/api/health/db` failing, Neon HTTP 402, or unexpected new accounts.

---

## 2. Docker on a VPS

Use this if you prefer your own server. Any Linux server with Docker works. These steps assume Ubuntu 24.04.

### 2.1 Prepare the server

```bash
sudo apt update && sudo apt install -y ca-certificates curl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # log out and back in afterwards
```

Point a DNS record for your domain (for example `survey.example.com`) at the server's IP address, and open ports 80 and 443 in your firewall.

### 2.2 Copy the project and configure it

```bash
git clone https://github.com/<you>/survey-app.git
cd survey-app
cp .env.example .env
nano .env   # set POSTGRES_PASSWORD, TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY, ANTHROPIC_API_KEY (optional)
```

In `.env`, set `TRUST_PROXY=1` because a reverse proxy will sit in front of the app (step 2.4). Set `PGSSL=false`, since the database runs inside Docker.

Use a long random password for `POSTGRES_PASSWORD`, for example from `openssl rand -base64 32`.

### 2.3 Start the stack

```bash
docker compose up -d --build
docker compose ps             # both services should show "healthy" or "running"
docker compose logs -f app    # look for "Survey server listening"
```

The app now listens on port 4000 on the server. It is not yet reachable from the internet over HTTPS, which the next step fixes.

### 2.4 Add HTTPS with Caddy

Caddy gets and renews certificates automatically. Add this service to `docker-compose.yml`:

```yaml
  caddy:
    image: caddy:2-alpine
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
    depends_on:
      - app
    restart: unless-stopped
```

Add `caddy_data:` under `volumes:` at the bottom of the same file. Then create a file named `Caddyfile` in the project folder:

```
survey.example.com {
    reverse_proxy app:4000
}
```

Replace `survey.example.com` with your domain, then run:

```bash
docker compose up -d
```

Open `https://survey.example.com`. Caddy obtains the certificate on the first visit.

Port 4000 does not need to be published to the internet. You can remove the `ports:` entry under `app` in `docker-compose.yml` so only Caddy is reachable.

### 2.5 Update the Turnstile hostname

Add your domain to the Turnstile widget's hostnames (section 1.2, step 4).

---

## 3. Local Docker test

Before deploying, you can test the production image on your own machine:

```bash
cp .env.example .env     # set POSTGRES_PASSWORD at least
docker compose up --build
```

Open http://localhost:4000. The Turnstile widget won't load on `localhost` unless you add `localhost` to the widget's hostnames, so for a local test leave `TURNSTILE_SECRET_KEY` blank. The app then skips verification and prints a warning in the logs.

---

## 4. Custom domain

### On Render

1. Open the `survey-app` service, then **Settings > Custom Domains**.
2. Add your domain (for example `surveys.example.com`).
3. Render shows a DNS record to add at your domain registrar. Usually this is a CNAME record pointing at your `onrender.com` address.
4. Wait for the certificate to be issued. Render handles HTTPS.
5. Add the new domain to your Turnstile widget's hostnames.
6. Update any survey links you have already shared, so respondents use the new address.

### Things to check after changing domains

- Turnstile: the new hostname is in the widget's list. Without it the verification box won't appear.
- Links: published surveys show their link in the builder. Copy the new link from there.

---

## 5. Backups and restore

Back up the database regularly. The uploaded files are not stored on the server, so the database contains everything.

### Render + Neon

Neon Free has **no scheduled backups**: one manual snapshot and about 6 hours of instant-restore history. Schedule a dump from a machine that has `pg_dump` (your laptop or a VPS), using the pooled connection string from Neon's **Connection Details**:

```bash
pg_dump "postgresql://...pooled-connection-string..." --format=custom --file=survey-backup.dump
```

Keep copies off the Neon project. Test a restore into a scratch Neon branch before you need it. Owners can also export each survey as JSON from the builder (**Backup and delete**) and restore it later; that covers a single survey but not the whole database.

`pg_dump` counts toward Neon's 5 GB/month public egress allowance.

### Docker on a VPS

Run a dump from the database container. For a daily backup, add a cron job:

```bash
# /etc/cron.d/survey-backup
0 3 * * * root cd /home/you/survey-app && docker compose exec -T db pg_dump -U survey -Fc survey > /var/backups/survey-$(date +\%F).dump
```

Keep copies off the server as well, for example in object storage or on another machine.

Owners can also download a per-survey backup from the builder (**Backup and delete** panel) or the report page. These are JSON files that can be restored with **Restore from a backup**. They are useful for moving or recovering one survey. They do not replace full database backups.

### Restore

```bash
docker compose exec -T db pg_restore -U survey -d survey --clean < /var/backups/survey-2026-12-01.dump
```

Test a restore on a separate copy before you need it.

---

## 6. Upgrading

1. Take a backup (section 5).
2. Pull the new code:
   ```bash
   git pull
   ```
3. Rebuild and restart:
   ```bash
   docker compose up -d --build     # VPS
   ```
   On Render, pushing to the connected branch triggers the deploy automatically.
4. Database changes are applied on start-up. The app creates any missing tables, and it doesn't drop existing data.
5. Check the logs and log in to confirm.

---

## 7. Operations checklist

- [ ] Turnstile widget created, with your hostnames listed
- [ ] `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` set, and the verification box appears on a test survey
- [ ] Owner account created, then `ALLOW_REGISTRATION=false`
- [ ] Neon project is on the Free plan; pooled `DATABASE_URL` set in Render with `PGSSL=true`
- [ ] `/api/health`, `/api/health/db` and `/api/config` all return OK after deploy
- [ ] HTTPS working on your domain
- [ ] Backups: periodic `pg_dump` or snapshot scheduled, and one restore tested (Neon Free has no scheduled backups)
- [ ] Neon usage (CU-hours, storage, egress) checked; not polling DB-dependent endpoints from an uptime checker
- [ ] Render Logs and Neon Monitoring reviewed for the first hour after launch
- [ ] `POSTGRES_PASSWORD`, Neon URL, Resend key and any API keys stored in a password manager, not in the repository
- [ ] `.env` and `.env.local` are not committed
- [ ] Rollback target identified (recent successful Render deploy or Neon snapshot)

---

## 8. Troubleshooting

| Symptom | Check |
|---|---|
| `npx wrangler deploy` fails with `ETARGET ... undici@...` | Bare `npx` is fetching the latest Wrangler. Use the pinned local one: from the repo root `./worker/node_modules/.bin/wrangler deploy --config wrangler.toml`, or `npm run deploy:cf`. |
| Deploy fails on the build step | Read the build log. Most failures are a missing file or a Node version problem. Render uses `runtime: node` with Node 22; the Docker path uses `node:22-alpine`. |
| Service starts, then restarts | Check the logs for database connection errors. On Render, confirm `DATABASE_URL` is set and is the pooled Neon URL. On a VPS, run `docker compose ps` and check that `db` is healthy. |
| Database connection requires TLS | Set `PGSSL=true` and redeploy. Neon requires TLS over public networks; the app then uses `rejectUnauthorized: false`. |
| Login screen loads but login fails for every user | The cookies require HTTPS. Confirm you open the `https://` address, not `http://`. |
| Verification box missing | The site key is missing, or the hostname isn't in the Turnstile widget. Check `/api/config` first. |
| "Verification failed" for every respondent | The secret key doesn't match the site key, or the hostname is not allowed. Create a new widget and update both keys if unsure. |
| Rate limits trigger for everyone | Set `TRUST_PROXY=1`. Without it, all visitors appear to share one address behind the proxy. |
| AI themes unavailable | Set `ANTHROPIC_API_KEY` and redeploy. Without it, the rest of the app works normally. |
| Password reset email not arriving | On Render Free, `SMTP_*` is blocked — use `RESEND_API_KEY` + `MAIL_FROM` and verify the sending domain. On Docker/VPS, check `SMTP_*` and the provider's rejected-message log. |
| Health check failing on Render | The health check path is `/api/health` (no DB). Confirm the service listens on the `PORT` Render provides. Use `/api/health/db` to check Neon separately. |
| Neon returns HTTP 402 or connections fail | Free plan allowance exhausted (100 CU-hours or 5 GB egress/month). Check Neon usage; upgrade or wait for the next billing period. |
| First request after idle is very slow | Render Free spins down after 15 min and Neon suspends after 5 min. Both wake on demand; upgrade the Render plan if links must load instantly. |
| Want to reset everything | Local: delete `data/`. Docker: `docker compose down -v` deletes the database volume. This cannot be undone, so take a backup first. |

---

## 9. Other hosts

- **Railway:** connect the repository, choose the Dockerfile, and add a PostgreSQL service. Set `DATABASE_URL` to the database's connection string. Set the same environment variables as in section 1.4, and set `TRUST_PROXY=1`.
- **Fly.io, Google Cloud Run, Azure Container Apps:** any host that runs a Docker image works. Provide `DATABASE_URL` from a managed PostgreSQL service, set `PORT` if the host requires it, and set `TRUST_PROXY=1`.

Whichever host you use, check the operations checklist in section 7.
