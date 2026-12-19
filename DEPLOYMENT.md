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

## Cloudflare (recommended for this repo)

This repo includes a ready Worker API (`worker/src/index.js`, Hono) and a root `wrangler.toml` configured to serve the built Vite UI as static assets from the same Worker.

### Option A: Unified Worker + static assets (recommended)

One deployment, one origin (no CORS / no cross-site cookies).

1. **Prerequisites**
   - Node.js 22+
   - A Cloudflare account and Wrangler auth (`npx wrangler login`, or `CLOUDFLARE_API_TOKEN`)
   - An external Postgres database (Neon recommended). The Worker uses `DATABASE_URL`.

2. **Install dependencies**
   ```bash
   npm install
   npm --prefix worker install
   ```

3. **Configure secrets/vars** (set as Worker secrets/vars, not in git)
   ```bash
   cd worker
   npx wrangler secret put DATABASE_URL --config ../wrangler.toml
   npx wrangler secret put TURNSTILE_SECRET_KEY --config ../wrangler.toml   # optional but recommended
   npx wrangler secret put RESEND_API_KEY --config ../wrangler.toml         # optional (password reset email)
   npx wrangler secret put ANTHROPIC_API_KEY --config ../wrangler.toml      # optional (AI themes)
   ```
   For non-secret vars, edit `wrangler.toml` `[vars]` or set in the Cloudflare dashboard:
   - `PUBLIC_URL` = your deployed origin (e.g. `https://survey-app.<your-subdomain>.workers.dev`) for password-reset links
   - `TURNSTILE_SITE_KEY` (public site key)
   - `MAIL_FROM` (e.g. `Surveys <no-reply@example.com>`) when using Resend
   - `ALLOW_REGISTRATION=false` (default; first account can still self-register)

   Local dev vars: copy `worker/.dev.vars.example` to `worker/.dev.vars`.

4. **Build and deploy**
   ```bash
   npm run deploy:cf
   ```
   This builds the Vite client (`dist/`) and deploys the Worker with static assets using the root `wrangler.toml`.

5. **Verify**
   - Open the deployed Worker URL.
   - Check `https://<your-url>/api/config` returns JSON.
   - Check `https://<your-url>/api/health/db` returns `{"ok":true}` (after `DATABASE_URL` is set).
   - Create the first owner account, publish a test survey, submit one response.

6. **Turnstile**
   - In Cloudflare Turnstile, add your deployed hostname (e.g. `survey-app.<subdomain>.workers.dev` or your custom domain).
   - Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`.

7. **Rate limiting (recommended)**
   - The Worker uses per-isolate in-memory rate limits by default (best effort).
   - For distributed/global limits, create and bind a KV namespace:
     ```bash
     cd worker
     npx wrangler kv namespace create RATE_LIMIT --config ../wrangler.toml
     ```
   - Paste the returned `id` into the `[[kv_namespaces]]` block in `wrangler.toml`, then redeploy.

> Notes: the unified deploy uses same-origin `/api` calls, so no `VITE_API_BASE_URL` is needed. The Worker already includes a daily cron trigger for response retention (`wrangler.toml` `[triggers]`). Set secrets with `wrangler secret put` (never commit them). Add the deployed hostname to Turnstile.

### Option B: Separate Cloudflare Pages (UI) + Worker (API)

Use this if you want the UI on Pages and the API on a separate Worker.

1. **Deploy the API Worker** (from `worker/`):
   ```bash
   npm install && npm --prefix worker install
   cd worker
   npx wrangler secret put DATABASE_URL
   # optional: TURNSTILE_SECRET_KEY, RESEND_API_KEY, ANTHROPIC_API_KEY
   npx wrangler deploy
   ```
   Set Worker vars/secrets as needed (`PUBLIC_URL`, `TURNSTILE_SITE_KEY`, `MAIL_FROM`, `ALLOW_REGISTRATION`). Set `APP_ORIGIN` to your Pages URL (e.g. `https://<project>.pages.dev`, comma-separated if multiple) so CORS/origin checks allow the browser.

2. **Deploy the UI to Cloudflare Pages**:
   - Build command: `npm run build`
   - Output directory: `dist`
   - Environment variable: `VITE_API_BASE_URL=https://<your-worker>.workers.dev` (must be set at build time)
   - SPA routing / security headers: `client/public/_headers` is included in the build (Pages will pick it up). For SPA fallback on Pages, configure the project as a single-page app in Pages settings; do **not** add a `public/_redirects` `/* /index.html 200` rule when using the unified Worker+Assets deploy (Option A) — `wrangler.toml` already sets `not_found_handling = "single-page-application"`, and Cloudflare rejects that redirect as an infinite loop for Worker Assets.

   CLI alternative (after setting `VITE_API_BASE_URL`):
   ```bash
   VITE_API_BASE_URL=https://<your-worker>.workers.dev npm run deploy:pages
   ```

3. **Cookie/CORS/CSRF note**: the Worker sets `SameSite=None; Secure` cookies on HTTPS and the client sends `credentials: include` when `VITE_API_BASE_URL` is set. The Worker also blocks cross-site mutating browser requests unless the `Origin` is allowed (`APP_ORIGIN`) / same-origin. Keep `APP_ORIGIN` exact. Prefer Option A to avoid cross-site cookie complexity.

---

## 1. Render (recommended)

The repository includes `render.yaml`, which describes the web service and the database.

### 1.1 Push the code to Git

```bash
cd survey-app
git init
git add .
git commit -m "Survey app v1.0"
git branch -M main
git remote add origin https://github.com/<you>/survey-app.git
git push -u origin main
```

Do not commit `.env`. The `.gitignore` already excludes it.

### 1.2 Create the Turnstile widget

1. Sign in at https://dash.cloudflare.com and open **Turnstile**.
2. Click **Add widget**.
3. Name it (for example `survey-app`).
4. Under **Hostnames**, add your Render hostname, for example `survey-app-xxxx.onrender.com`. Add your own domain later if you use one.
5. Choose **Managed** mode.
6. Save. Copy the **Site key** and the **Secret key**. You will paste them into Render in step 1.4.

### 1.3 Create the Blueprint on Render

1. Sign in at https://render.com.
2. Click **New > Blueprint**.
3. Connect your GitHub or GitLab account, and select the `survey-app` repository.
4. Render reads `render.yaml` and shows a web service named `survey-app` and a database named `survey-db`. Click **Apply**.
5. Render will ask for the variables marked `sync: false`. Fill them in as described in step 1.4.

### 1.4 Set the environment variables

In the `survey-app` service, open **Environment** and set:

| Variable | Value |
|---|---|
| `TURNSTILE_SITE_KEY` | Site key from step 1.2 |
| `TURNSTILE_SECRET_KEY` | Secret key from step 1.2 (keep this private) |
| `ANTHROPIC_API_KEY` | Optional. Leave blank to disable AI theme grouping |
| `PUBLIC_URL` | Your public address, for password reset links (step 1.6a) |

`DATABASE_URL` is filled in automatically from the database. `NODE_ENV`, `TRUST_PROXY` and `PORT` are set by the blueprint or by Render.

Save the changes. Render redeploys the service.

### 1.5 Confirm it works

1. Wait for the deploy to finish (the status shows **Live**). The first build takes a few minutes.
2. Open `https://survey-app-xxxx.onrender.com/api/config`. You should see `{"turnstileSiteKey":"..."}` with your site key.
3. Open the main URL. You should see the login screen.
4. Click **Create account** and register your owner account.
5. Build a short test survey, add a Turnstile-protected respondent link, and submit it once in a private browser window. The verification box should appear, and the response should show in the report.

### 1.6 Registration closes itself

The first account can always be created. After it exists, registration closes automatically, so nobody else can sign up on your deployment. Nothing needs changing. To add another owner later, see the README's Administration section.

### 1.6a Set up email for password reset (recommended)

Password reset emails need an SMTP service. Any provider works: Resend, Postmark, SendGrid, Mailgun, or Amazon SES all offer SMTP credentials. Use a sending domain you control, for example `no-reply@yourdomain.com`, and verify it with the provider's instructions (usually a DNS record).

In Render, set these variables on the `survey-app` service:

| Variable | Example |
|---|---|
| `PUBLIC_URL` | `https://survey-app-xxxx.onrender.com` (your public address, no trailing slash) |
| `SMTP_HOST` | `smtp.resend.com` (from your provider) |
| `SMTP_PORT` | `587` |
| `SMTP_USER` | from your provider |
| `SMTP_PASS` | from your provider (secret) |
| `MAIL_FROM` | `Surveys <no-reply@yourdomain.com>` |

Test it: on the login screen, choose **Forgot password?**, enter your email, and check your inbox. If the email doesn't arrive, check the provider's dashboard for rejected messages, and confirm the sending domain is verified.

Without email configured, production shows a clear message on the reset form, and owners can use the admin command instead (README, Administration).

### 1.7 Render notes

- **Plans:** the blueprint uses `starter` for the web service and `basic-256mb` for the database. Render's free PostgreSQL databases expire after 30 days, so use a paid plan for real surveys. Check the plan names in the dashboard, as they change.
- **Sleeping:** free web services sleep when idle. The paid starter plan does not.
- **Logs:** open the service and select **Logs** to see errors. Look for the line `Survey server listening` after each deploy.
- **Backups:** paid Render databases take daily backups and allow point-in-time restore. Check the database page under **Backups**.
- **Custom domain:** see section 4.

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

### Render

Use **Backups** on the database page for automatic backups. To download a copy, use the **Connect** panel to get the external connection string, then:

```bash
pg_dump "postgres://...external-connection-string..." --format=custom --file=survey-backup.dump
```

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
- [ ] Owner account created (registration closes itself after this)
- [ ] HTTPS working on your domain
- [ ] Database backups scheduled and one restore tested
- [ ] `POSTGRES_PASSWORD` and any API keys stored in a password manager, not in the repository
- [ ] `.env` is not committed
- [ ] You have checked `/api/config` and the login screen after each deployment

---

## 8. Troubleshooting

| Symptom | Check |
|---|---|
| Deploy fails on the build step | Read the build log. Most failures are a missing file or a Node version problem. The Dockerfile uses Node 22. |
| Service starts, then restarts | Check the logs for database connection errors. On Render, confirm `DATABASE_URL` is set. On a VPS, run `docker compose ps` and check that `db` is healthy. |
| Database connection requires TLS | Set `PGSSL=true` and redeploy. Some managed databases reject unencrypted connections over public networks. |
| Login screen loads but login fails for every user | The cookies require HTTPS. Confirm you open the `https://` address, not `http://`. |
| Verification box missing | The site key is missing, or the hostname isn't in the Turnstile widget. Check `/api/config` first. |
| "Verification failed" for every respondent | The secret key doesn't match the site key, or the hostname is not allowed. Create a new widget and update both keys if unsure. |
| Rate limits trigger for everyone | Set `TRUST_PROXY=1`. Without it, all visitors appear to share one address behind the proxy. |
| AI themes unavailable | Set `ANTHROPIC_API_KEY` and redeploy. Without it, the rest of the app works normally. |
| Password reset email not arriving | Check `SMTP_*` and `MAIL_FROM`, confirm the sending domain is verified, and look for rejected messages in the provider's dashboard. |
| Health check failing on Render | The health check path is `/api/config`. Confirm the service listens on the `PORT` Render provides, which the app reads automatically. |
| Want to reset everything | Local: delete `data/`. Docker: `docker compose down -v` deletes the database volume. This cannot be undone, so take a backup first. |

---

## 9. Other hosts

- **Railway:** connect the repository, choose the Dockerfile, and add a PostgreSQL service. Set `DATABASE_URL` to the database's connection string. Set the same environment variables as in section 1.4, and set `TRUST_PROXY=1`.
- **Fly.io, Google Cloud Run, Azure Container Apps:** any host that runs a Docker image works. Provide `DATABASE_URL` from a managed PostgreSQL service, set `PORT` if the host requires it, and set `TRUST_PROXY=1`.

Whichever host you use, check the operations checklist in section 7.
