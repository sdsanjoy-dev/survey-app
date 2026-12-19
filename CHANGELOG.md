# Changelog

## Unreleased

Free-tier deployment preparation for Render + Neon:

- Deployment docs now use a manual Render Web Service (no Blueprint); `render.yaml` is kept only as an optional reference.
- Added a DB-independent `/api/health` liveness probe and a `/api/health/db` readiness probe; the Render health check uses `/api/health` so a suspended Neon compute cannot fail liveness.
- Password reset can use the Resend HTTPS API, which works on Render Free (SMTP ports are blocked there).
- Fixed the start-up admin-role migration that ordered by a non-existent `rowid` column on Postgres.
- Moved the Neon CLI config packages to dev dependencies; production dependency audit now reports no high or critical advisories.
- Deployment docs now cover Neon free-tier limits, monitoring, backups and rollback.
- Added a manual Cloudflare Pages + Worker split-origin deployment guide with cross-origin verification and paired rollback steps.
- Fixed CSP blocking cross-origin API calls when the UI is served from a Worker: `connect-src` now allows HTTPS origins, matching the Pages `_headers` policy.
- Documented deploying with the pinned local Wrangler to avoid `ETARGET undici@…` from bare `npx` fetching a newer version.
- Removed deployment-specific `APP_ORIGIN` and KV namespace id from `worker/wrangler.toml`; these belong in the Worker dashboard or `--var`, not git.

## 1.2.1

Deployment-readiness fixes found by the final test pass.

- Fixed PDF report export on the Node server, which returned JSON instead of a PDF.
- Fixed `ALLOW_REGISTRATION=true`, which the docs and deploy configs promised but both servers ignored. Additional sign-ups are created as non-admin users.
- Cloudflare Worker parity: import template downloads work, malformed JSON returns 400, request body limits match the Node server (1 MB normal, 25 MB restore, 10 MB upload), and a daily Cron Trigger enforces response retention.
- `npm test` now includes the retention/admin CLI tests, and integration checks cover template downloads.

## 1.2.0

- Dark mode: a light/dark switch in the header and on public pages. The choice is remembered per browser and follows the system setting by default. Applied without a flash on load.
- Brand: name, mark, and colours are set in one file, `client/src/brand.js`.
- Phone layout: the 0 to 10 rating scale now fits on one row. Radio buttons stay in the page for keyboard and screen-reader users.
- Colours throughout the app now come from design tokens, so both themes stay consistent.
- Two browser tests added for the theme switch and the phone scale layout.

## 1.1.0

Interface redesign.

- New design system (`client/src/styles.css`): colour, type, spacing, and radius tokens; consistent buttons, forms, cards, banners, and badges; focus states; responsive layout.
- Owner area: sticky header, clear sections (details, privacy, import, questions, restore, backup and delete), question cards with type, required, and filter controls, and a sticky publish bar.
- Respondent form: centred card, pill-shaped choices with large tap targets, clear required markers, a consent panel, and clear thank-you and unavailable states.
- Report: headline statistics, a filter bar, one card per question with readable bars, cross-tab table, themes, and response list with labels.
- Password reset and login pages share one layout.
- Behaviour is unchanged. All 8 end-to-end flows and all 63 integration checks still pass.

## 1.0.1

Found by the end-to-end browser suite (`npm run e2e`).

- Fixed: the report's response list showed stored option codes (for example `option_2`) instead of the option labels.
- Fixed: builder status messages (import, save, publish, delete, restore) appeared at the bottom of a long page. They now appear under the title.
- Added: end-to-end suite covering owner setup, import, publishing, consent, both respondent devices, report and filters, backup, delete, restore, password reset, and closed registration, with screenshots in `e2e/screenshots`.
- Known polish item: the 0 to 10 rating buttons are small on phones.

## 1.0.0

First production release.

**Survey building**
- Seven question types: single choice, multiple choice, Likert, rating, open text, number, date.
- Required questions, configurable scale ranges, reordering, option editing.
- Import from Excel, CSV, Word, plain text, and JSON, with a preview before saving.
- Save as draft or publish to a shareable link.

**Responses**
- Anonymous public submissions with Cloudflare Turnstile, honeypot, and timing checks.
- Optional consent statement that respondents must tick.
- Per-survey retention period (30 days to 2 years), enforced by a daily job.
- Editing a live survey keeps old answers tied to the version they were given.

**Reports**
- Per-question summaries, cross-tabs, filters (version, date range, attribute questions).
- CSV and PDF export; print view.
- AI-based theme grouping for open-text answers (optional, cached).
- Response list with per-response deletion.

**Owners and administration**
- Email and password login with hashed passwords and server-side sessions.
- Registration closes after the first owner account (opt back in with `ALLOW_REGISTRATION=true`).
- Password reset by emailed link, or by the admin command `server/src/cli.js reset-password`.
- Survey backup (JSON), restore as a new draft, and delete with typed-title confirmation.

**Operations and security**
- PostgreSQL in production; production refuses to start without `DATABASE_URL`.
- Rate limits on login, reset, public submissions, and heavy owner actions.
- Security headers and a production content policy.
- Dockerfile, docker-compose.yml, and render.yaml for deployment.
- Unit and integration test suites (`npm test`, `tests/integration.sh`).
- Dependency audit: no known vulnerabilities (`npm audit --omit=dev`).
