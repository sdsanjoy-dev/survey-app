# Go-Live Checklist

Work through this in order. Each step links to the full instructions.

## Before deploying
- [ ] Read SECURITY_REVIEW.md. Note the items marked "Open, by design".
- [ ] Decide your host: Render (DEPLOYMENT.md section 1) or Docker on a VPS (section 2).
- [ ] Decide your public address. Render gives `*.onrender.com`. A custom domain is in section 4.
- [ ] Create a Cloudflare Turnstile widget and note its site key and secret key (section 1.2).
- [ ] Choose an email provider for password reset (section 1.6a), and verify a sending domain.
- [ ] Decide whether respondents' answers may be sent to Anthropic (AI theme grouping). If not, leave `ANTHROPIC_API_KEY` empty.

## Deploying
- [ ] Code is in a Git repository, with `.env` excluded.
- [ ] Set environment variables: `DATABASE_URL` (managed by Render, or set by you), `NODE_ENV=production`, `PUBLIC_URL`, `TRUST_PROXY=1`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, and the `SMTP_*` and `MAIL_FROM` values.
- [ ] Deployment succeeds, and `https://<your-address>/api/config` returns your Turnstile site key.
- [ ] Secrets are stored in the host's secret store, not in the repository.

## First run
- [ ] Create the owner account from the login screen. This is the only account that can be created without `ALLOW_REGISTRATION`.
- [ ] Confirm registration is closed: the login screen no longer offers "Create account".
- [ ] Test "Forgot password?" with your own address, and confirm the email arrives and the link works.
- [ ] Build a test survey with a consent statement, publish it, and submit one response from a private browser window. Check that the Turnstile box appears, the consent tick is required, and the response shows in the report.
- [ ] Download the report as PDF and CSV, and confirm both open correctly.
- [ ] Download a backup of the test survey, delete the test survey using the typed-title confirmation, then restore the backup and confirm the responses came back.
- [ ] Delete the test survey and its restored copy.

## Data protection
- [ ] Database backups are scheduled. For Render, enable them on the database. For a VPS, use the cron job in DEPLOYMENT.md section 5.
- [ ] One full database restore has been tested on a separate copy.
- [ ] Each public survey that collects personal data has a consent statement and a retention period you have chosen.
- [ ] You know how to delete a respondent's responses on request (report page, Responses section).

## Ongoing
- [ ] Run `npm audit --omit=dev` before each update.
- [ ] Review Render or Docker logs after each deployment.
- [ ] Rotate the database password, Turnstile secret, and SMTP password at least yearly, and immediately if they may have been exposed.
- [ ] Take a backup before any upgrade (DEPLOYMENT.md section 6).
