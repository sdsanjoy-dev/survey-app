# Cloudflare Deploy (manual: Pages + Worker + Neon)

Architecture: React UI built to `dist/` on **Cloudflare Pages**, Hono API on a **Cloudflare Worker** using `worker/wrangler.toml`, Postgres on **Neon**. Two deployments, two origins. The unified single-Worker path (root `wrangler.toml` with `[assets]`) is not used here.

> **Use the pinned Wrangler.** A bare `npx wrangler deploy` at the repo root fetches the newest Wrangler from the registry; with a stale registry this fails with `ETARGET: No matching version found for undici@7.30.2`. The repo pins Wrangler 4.7.0 in `worker/node_modules`. From the root, deploy the unified UI+API Worker with `./worker/node_modules/.bin/wrangler deploy --config wrangler.toml`, or use `npm run deploy:cf` (which builds and runs Wrangler from `worker/`). Both were verified with `--dry-run`.

The full dashboard walkthrough is in `DEPLOYMENT.md` (Cloudflare section). This file is the command-level companion.

## Order of work

1. Create the Neon project; copy the **pooled** connection string with `?sslmode=require`.
2. Create the rate-limit KV namespace (recommended):
   ```bash
   cd worker
   npx wrangler kv namespace create RATE_LIMIT
   ```
   Keep the id out of git. Recommended: copy `worker/wrangler.toml` to gitignored `worker/wrangler.local.toml` and uncomment the `[[kv_namespaces]]` block there with the real id (all three lines: header, binding, id). Deploy with `--config wrangler.local.toml`. Alternative: dashboard binding (**Settings > Bindings > Add binding > KV Namespace**, variable name `RATE_LIMIT`). Without the binding, auth/import/submission limits fall back to best-effort per-isolate counting.
3. Set secrets from `worker/`:
   ```bash
   npx wrangler secret put DATABASE_URL
   npx wrangler secret put TURNSTILE_SECRET_KEY   # optional but recommended
   npx wrangler secret put RESEND_API_KEY         # optional: password reset
   npx wrangler secret put ANTHROPIC_API_KEY      # optional: AI themes
   ```
   Alternatively set these as secrets in the Worker dashboard (Settings > Variables).
4. Keep deployment values out of `worker/wrangler.toml`. Put them in the gitignored `worker/wrangler.local.toml`, or set them in the dashboard (**Settings > Variables**) / `--var KEY:value`:
   - `APP_ORIGIN = "https://<your-project>.pages.dev"` (exact Pages origin; comma-separated if several). This is required for CORS, CSRF origin checks and `SameSite=None` cookies.
   - `TURNSTILE_SITE_KEY`, `PUBLIC_URL` (Pages URL), `MAIL_FROM`, and optionally `ALLOW_REGISTRATION=true`.
   If vars are managed in the dashboard, pass **`--keep-vars`** on every `wrangler deploy` — otherwise Wrangler deletes dashboard vars missing from the config file. Secrets are never deleted. `--var` values can appear in shell history; prefer the local config or dashboard on shared machines.
5. Deploy the API Worker:
   ```bash
   cd worker
   npx wrangler deploy --config wrangler.local.toml          # recommended
   # or: npx wrangler deploy --config wrangler.toml --keep-vars  # dashboard-managed vars
   ```
   Record `https://survey-app.<subdomain>.workers.dev`. A dry run is available: `npx wrangler deploy --dry-run --config wrangler.toml`.
6. Create the Pages project in the dashboard from Git:
   - Build command: `npm ci && npm run build`
   - Output directory: `dist`
   - `NODE_VERSION=22`
   - Build-time env `VITE_API_BASE_URL=https://<worker>.workers.dev`
7. Since the Worker needs the Pages URL, set `APP_ORIGIN` to the real Pages URL in `wrangler.local.toml` (or the dashboard, with `--keep-vars`) and redeploy once Pages exists.
8. In Turnstile, add the **Pages** hostname (the widget renders there; the Worker verifies the token).

`npm run deploy:worker` and `npm run deploy:pages` are optional shortcuts; the commands above are the manual path. Keep the root `wrangler.toml` (unified Worker+Assets) untouched.

If the UI is served from a Worker rather than Pages, that Worker's CSP must allow the API origin; `worker/src/index.js` includes `https:` in `connect-src` for this. The API Worker's `APP_ORIGIN` must still be the UI's exact origin or credentialed calls fail CORS.

## Verification

- `GET <worker>/api/health` → `{"ok":true}`; `/api/health/db` → `{"ok":true}`; `/api/config` → site key.
- Log in **from the Pages origin** (exercises cross-site cookies), create the owner, publish a survey, submit one response, check the report CSV/PDF.
- Turnstile box must appear on the public survey link.
- Local parity checks: `npm test`, `npm run e2e`, and `DATABASE_URL=postgres://... npm run e2e:worker`.

## Monitoring and rollback

- Monitor Worker logs, Pages deployment history, Neon Monitoring, `/api/health` and `/api/health/db`. Watch the first hour for cross-origin login failures and Turnstile failures.
- Roll back the Worker: Worker dashboard > Deployments > activate an earlier deployment, or revert the commit and `npx wrangler deploy` again.
- Roll back Pages: Pages project > Deployments > promote an earlier deployment.
- After either rollback keep `VITE_API_BASE_URL` (Pages build var) and `APP_ORIGIN` (Worker var) pointing at each other's current URLs; a mismatch breaks login even when both services respond.
- Data lives in Neon: restore from a snapshot or a per-survey JSON backup; no schema rollback is needed.
