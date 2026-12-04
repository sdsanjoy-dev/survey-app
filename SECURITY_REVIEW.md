# Security Review

Scope: the application code in this repository, as deployed with the Dockerfile, docker-compose.yml, and render.yaml.
Method: code review of every route and the shared validation logic, a live test of malformed and hostile requests, automated regression tests (tests/integration.sh), and a dependency audit.

Not covered: penetration testing by a third party, dynamic scanning (for example OWASP ZAP), load testing, and live Cloudflare Turnstile verification (the integration tests use a mock).

## Findings and status

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Critical | A malformed request from a logged-in owner crashed the entire server. Express 4 does not catch errors thrown in async handlers. | Fixed. `express-async-errors` forwards these errors to a central handler. Regression test added. |
| 2 | High | In production, a missing `DATABASE_URL` silently used a temporary local database, so data would be lost on container restart. | Fixed. Production refuses to start without `DATABASE_URL`. |
| 3 | High | Dependency `xlsx` had a high-severity prototype pollution and ReDoS advisory with no fix. | Fixed. Replaced with `exceljs`. |
| 4 | Medium | Login response time revealed whether an email was registered. | Fixed. Unknown emails run the same password check. |
| 5 | Medium | Public submissions stored any extra fields sent in the request. | Fixed. Only fields that match the survey's questions are stored. |
| 6 | Medium | AI theme grouping, PDF generation, and imports had no rate limit, so one owner could drive up AI costs or CPU use. | Fixed. 60 per hour per owner. |
| 7 | Medium | Weak input limits: no maximum password length, minimal email validation, unbounded survey titles, and non-finite numbers accepted. | Fixed. Limits and validation added. |
| 8 | Low | Error responses could expose internal details, and unknown API paths returned HTML. | Fixed. Generic error messages and JSON 404s. `X-Powered-By` header removed. |
| 9 | Low | Owner registration was open by default, so anyone could create an owner account. | Fixed. Registration closes automatically after the first account. Opening it requires `ALLOW_REGISTRATION=true`. |
| 10 | Low | Registration responds "already registered" for existing emails, which lets an attacker check which emails have accounts. | Accepted. Rate limiting slows this down. Changing it hurts usability. |
| 11 | Low | There was no password reset. | Fixed. Emailed reset links (hashed, one hour, single use, sessions revoked on use) plus an admin command. Email requires an SMTP provider to be configured. |
| 12 | Low | Session cookies are SameSite=Lax, not a separate CSRF token. Cross-site form posts cannot send the cookie to state-changing routes, but this is a browser-enforced control. | Accepted for this app. |
| 13 | Low | Content Security Policy in production allows inline styles (`style-src 'unsafe-inline'`), which React needs for its inline style props. | Accepted. Scripts are restricted to the app and Turnstile. |
| 14 | Info | Respondent answers may contain personal data, and there was no consent or retention control. | Fixed. Per-survey consent statement (required tick box, time recorded) and a retention period from 30 days to 2 years, enforced by a daily job. Individual deletion remains available. Legal adequacy depends on your jurisdiction. |
| 15 | Info | Open-text answers are sent to Anthropic when AI theme grouping is used. | Documented in README and DEPLOYMENT. Leave the feature off if respondents shouldn't be shared with a third party. |
| 16 | Info | Two moderate advisories in `uuid`, a dependency of `exceljs`. | Fixed. `uuid` is pinned to 14.0.3 with an `overrides` entry. `npm audit --omit=dev` reports 0 vulnerabilities. Excel import tests pass. Downgrading `exceljs` was tested and rejected: it added a high-severity advisory. |
| 17 | Medium | Permanent survey deletion could be triggered by mistake. | Mitigated. Deletion needs the exact survey title typed, and a backup download is offered first. |
| 18 | Medium | Backups contain all respondent data, so an exposed backup file is a data leak. | Open, by design. Store backups as you would the database: encrypted, access-limited, and deleted when no longer needed. |

## Controls verified by tests

- Malformed JSON, malformed survey bodies, and unknown paths return 400 or 404 without crashing (integration.sh).
- Respondent URLs can't read unpublished surveys, and owners can't read each other's surveys or responses.
- Honeypot and timing checks drop bot submissions without telling the bot (integration.sh).
- Turnstile rejects missing and invalid tokens, and accepts valid ones (integration.sh, against a mock).
- Login and registration are rate limited (integration.sh).
- CSV export neutralises formula-prefixed cells (report unit tests).
- Session tokens are stored hashed, passwords are hashed with scrypt, and cookies are HttpOnly, SameSite=Lax, and Secure in production.

## Required before going live

1. Create the owner account first. Registration then closes by itself.
2. Set `NODE_ENV=production`, `DATABASE_URL`, `PUBLIC_URL`, and `TRUST_PROXY=1` (required for correct rate limiting behind a proxy). Configure SMTP so password reset emails work.
3. Serve over HTTPS only.
4. Configure Turnstile with your real hostnames, and set both keys.
5. Store secrets in the host's secret manager, never in the repository.
6. Schedule database backups and test a restore.
7. Set a consent statement and retention period on surveys that collect personal data. Review the legal basis for collecting it with someone qualified where your respondents live.
8. Run `npm audit --omit=dev` before each release.
9. Store backup files securely. They contain all respondent data.
