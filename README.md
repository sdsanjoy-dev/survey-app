# Survey App

Version 1.2.0. See [CHANGELOG.md](CHANGELOG.md) for release notes and [GO_LIVE.md](GO_LIVE.md) for the go-live checklist.

A self-hosted survey builder with an import feature, anonymous public responses, and a built-in report generator. Surveys are built once and can be reused for any purpose. Owners log in to build surveys and read reports. Respondents answer anonymously through a shareable link.

- **Builder:** seven question types, required questions, scale ranges, reordering, and import from Excel, CSV, Word, text, or JSON.
- **Respondents:** anonymous links, with Cloudflare Turnstile and spam checks. No respondent accounts.
- **Reports:** per-question summaries, cross-tabs, filters (version, date range, and attribute questions), CSV and PDF export, and AI theme grouping for open-text answers.
- **Safe editing:** editing a live survey never changes answers already received. Each response keeps the version it was answered against.

For deployment, see [DEPLOYMENT.md](DEPLOYMENT.md). For the security review and open items, see [SECURITY_REVIEW.md](SECURITY_REVIEW.md).

---

## Contents

1. [Quick start (local)](#quick-start-local)
2. [Usage guide for survey owners](#usage-guide-for-survey-owners)
3. [Usage guide for respondents](#usage-guide-for-respondents)
4. [Import file formats](#import-file-formats)
5. [Report guide](#report-guide)
6. [Configuration reference](#configuration-reference)
7. [Project structure](#project-structure)
8. [Testing](#testing)
9. [Security notes](#security-notes)
10. [Limitations](#limitations)
11. [Troubleshooting](#troubleshooting)

---

## Quick start (local)

Requirements: Node.js 22 or later. No database install is needed for local use, because the app uses an embedded PostgreSQL engine (PGlite) when `DATABASE_URL` is not set.

```bash
npm install
npm run dev
```

- Builder: http://localhost:5173
- API: http://localhost:4000 (proxied through 5173)

On first use, click **Create account** on the login screen. Local data is stored in `./data/`. Delete that folder to start fresh.

To run the production build locally:

```bash
npm run build
NODE_ENV=production npm start
```

Then open http://localhost:4000.

---

## Branding and appearance

- **Name, mark, and colours:** edit `client/src/brand.js`. `name` is shown in the header and browser tab, `mark` is the letter in the logo square, `accent` is the main colour, and `darkAccent` is the button colour used in dark mode. Rebuild with `npm run build`.
- **Look and feel:** all colours, spacing, and corners are design tokens at the top of `client/src/styles.css`. The dark theme is defined in the same file.
- **Light and dark:** visitors switch with the button in the header (and the floating button on public pages). The choice is remembered in their browser. Without a choice, the system setting is used.

---

## Usage guide for survey owners

### 1. Create an account and log in

Open the app and click **Create account** under the login form. Use an email address and a password of at least 8 characters. If your administrator has turned registration off, ask them to create the account for you.

### 2. Build a survey

1. Enter a **survey title**.
2. Type the **question text**, then choose a **type**:

| Type | Use it for | Notes |
|---|---|---|
| Single choice | Pick one option | Add options with **+ Add option**, delete with **Delete** |
| Multiple choice | Pick any number of options | Same options controls as single choice |
| Likert scale | Agreement or satisfaction | Set the range with **Scale from / to** (default 1 to 5) |
| Rating | Rating or score | Set the range the same way (for example 0 to 10) |
| Open text | Free-text comments | Up to 2,000 characters |
| Number | Counts, ages, quantities | Optional min and max |
| Date | Dates | Date picker for respondents |

3. Tick **Required** if respondents must answer.
4. Tick **Use as report filter** for questions such as department, location, or age group. These appear as filters on the report page, so you can compare groups.
5. Reorder questions with **↑ Move up** and **↓ Move down**, or remove them with **Remove question**.
6. Click **+ Add question** for more.

### 3. Set privacy options

Above the import box, the **Privacy** section controls two things:

- **Consent statement:** shown to respondents above the Submit button, with a checkbox they must tick. Describe what the answers are used for. Leave it blank if you don't need consent. Example: *"Your answers are anonymous and will be used to improve our service. We delete them after the retention period."*
- **Keep responses for:** 30 days, 90 days, 180 days, 1 year, or 2 years. The app deletes responses automatically once they are older than this. The check runs daily.

Set these before you publish. Changing them later applies to new responses and to the next daily cleanup.

### 4. Import a questionnaire instead

Click **Choose file** in the **Import a questionnaire** box. Supported formats are Excel (`.xlsx`), CSV (`.csv`), Word (`.docx`), plain text (`.txt`), and JSON (`.json`). See [Import file formats](#import-file-formats) and the templates in the `examples/` folder.

The questions load into the builder for review. Check the warnings listed below the import box, fix anything that looks wrong, and then save. Nothing is saved until you click **Save draft** or **Publish**.

### 5. Save or publish

- **Save draft:** keeps the survey private while you work on it.
- **Publish:** makes the survey available at a public link. The link appears below the buttons, in the form `https://your-site/surveys/<id>/respond`. Copy it and share it.

You can keep editing after publishing. If the survey already has responses and you change its questions, the app keeps the old version for those responses. The **version** appears on the report page, so you can tell them apart.

### 6. View the report

After saving, click **View report →**. The report page is described in the [Report guide](#report-guide).

### 7. Manage responses

On the report page, the **Responses** section lists individual answers. Click **Delete** to remove one, for example spam or a duplicate. Deleting cannot be undone.

### 8. Back up, restore, or delete a survey

On a saved survey, the builder shows a **Backup and delete** panel:

- **Download backup** saves a JSON file with the survey, its versions, and all responses. Keep it somewhere safe. The report page also has a **Backup** button.
- **Delete survey…** asks you to type the survey's title exactly. Only then does **Permanently delete** become active. Deletion removes the survey and every response to it, and cannot be undone. Download a backup first if you might need the data.

To bring a survey back, use **Restore from a backup** on the builder page and choose the JSON file. The restore always creates a new draft, so it never overwrites a survey that still exists. Restored responses keep their original dates and versions.

### 9. Forgot your password?

Use **Forgot password?** on the login screen. A reset link is emailed to you and expires after one hour. Requesting a link doesn't change your password or sign you out. Using the link sets the new password and signs out every session.

Only the first account can be created from the login screen. After that, registration is closed unless your administrator has opened it. Ask your administrator to add you.

### 10. Log out

Click **Log out** at the top right of the builder.

---

## Usage guide for respondents

1. Open the survey link you were sent.
2. Answer the questions. Questions marked with * are required.
3. If the survey has a consent statement, read it and tick the box.
4. If a verification box appears, complete it. This confirms you are a person, not an automated program.
5. Click **Submit**.
6. You will see "Thank you. Your response has been recorded."

Your answers are anonymous. The survey does not ask for your name or email. Unless the survey owner adds questions asking for those details, nothing identifies you. If a consent statement is shown, it explains how long answers are kept.

If you see "This survey is not available," the survey may have been unpublished or deleted. Contact the person who sent you the link.

---

## Import file formats

Every format produces the same questions. Use whichever is easiest for you.

### Excel (.xlsx) and CSV (.csv)

The first row is a header. Columns are matched by name, and capitalisation doesn't matter.

| Column | Required | Values |
|---|---|---|
| `question` | Yes | The question text |
| `type` | Yes | `single`, `multi`, `likert`, `rating`, `text`, `number`, or `date` (also accepts `single choice`, `multiple choice`, `scale`, `stars`, `open`, `numeric`) |
| `options` | For choice types | Separate options with `\|` or `;`, for example `Yes\|No\|Unsure` |
| `required` | No | `yes` or `no` (also `y`, `true`, `1`) |
| `min` / `max` | No | Range for likert, rating, and number |

Example (see `examples/import-template.csv`):

```csv
question,type,options,required,min,max
How satisfied are you with the service?,likert,,yes,1,5
Which channels did you use?,multi,Website|Phone|Email|In person,no,,
How likely are you to recommend us?,rating,,yes,0,10
```

### Word (.docx) and plain text (.txt)

- Start each question with a number and a full stop or bracket: `1.` or `1)`.
- Put options on the lines below, starting with a letter (`a)`, `b.`) or a dash (`-`).
- Add tags in square brackets on the question line:

| Tag | Meaning |
|---|---|
| `[required]` | Respondents must answer |
| `[multi]` or `[select all]` | Multiple choice |
| `[scale 1-5]` | Likert scale with that range |
| `[rating 0-10]` | Rating with that range |
| `[number]`, `[date]`, `[text]` | Those types |

- An optional line `Title: Your survey name` sets the survey title.

Example (see `examples/import-template.txt`):

```text
Title: Customer Feedback Survey
1. How satisfied are you with the service? [scale 1-5] [required]
2. Which channels did you use? [select all]
a) Website
b) Phone
c) Email
d) In person
3. How likely are you to recommend us? [rating 0-10] [required]
```

Word files are read as plain text, so tables may not come through reliably. Use numbered paragraphs instead.

### JSON (.json)

Either an object with a `title` and a `questions` list, or a plain list of questions:

```json
{
  "title": "Customer Feedback Survey",
  "questions": [
    { "text": "How satisfied are you?", "type": "likert", "min": 1, "max": 5, "required": true },
    { "text": "Which channels did you use?", "type": "multi_choice", "options": ["Website", "Phone"] }
  ]
}
```

Valid `type` values: `single_choice`, `multi_choice`, `likert`, `rating`, `text`, `number`, `date`.

### What the importer does with problems

- An unknown type falls back to single choice if the question has options, or to open text if it doesn't. A warning explains the change.
- A choice question with no options gets a placeholder option, and a warning tells you.
- Lines that don't fit the format are ignored, and a warning lists them.

Always check the warnings before you save.

---

## Report guide

Open a survey and click **View report →**. The page has these parts:

**Filters (top)**
- **Version:** show only responses to one version of the survey, or all of them.
- **From / To:** limit responses to a date range.
- **Attribute filters:** one dropdown for each question you marked as a filter.
- **Clear filters** resets everything.

**Question summaries**
- *Choice questions:* count and percentage for each option. Percentages use the number of people who answered that question.
- *Likert and rating:* mean, median, minimum, maximum, and how often each value was chosen.
- *Number:* mean, median, minimum, maximum, and a distribution.
- *Open text:* the most frequent words, and a collapsible list of every answer. Click **Group into themes with AI** to see AI-generated themes. Each theme shows a count and example answers. Check them before you rely on them.
- *Date:* responses per month.

**Cross-tabulation**
Choose a row question and a column question to see how answers to one split across the other, for example satisfaction by department. Only choice and scale questions can be cross-tabulated.

**Responses**
A list of individual responses with a **Delete** button on each.

**Exports**
- **CSV:** one row per response, with the current filters applied. Opens in Excel or Google Sheets.
- **PDF:** a formatted report with the current filters applied.
- **Print:** the browser print dialog. Controls are hidden in the printout.

### Notes on the numbers

- Scale questions and numbers are averaged over people who answered them. Skipped questions are not counted as zero.
- Keyword counts ignore common words such as "the" and "and". They show frequency, not meaning. Use AI theme grouping for meaning.
- AI theme grouping analyses up to 300 answers per question. The report says so when it truncates. Results are cached, so opening the report again doesn't repeat the analysis. Use **Re-run** to force a fresh analysis.

---

## Configuration reference

Set these as environment variables. For local development you can put them in a `.env` file. Never commit `.env`.

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `DATABASE_URL` | In production | (uses embedded PGlite) | PostgreSQL connection string (Neon: use the pooled URL with `?sslmode=require`) |
| `PGSSL` | No | `false` | Set `true` if your database requires TLS (required for Neon) |
| `NODE_ENV` | In production | unset | Set to `production` for deployment (turns on the secure cookie and the production CSP) |
| `PORT` | No | `4000` | Port the server listens on (hosts such as Render set this for you) |
| `TRUST_PROXY` | Behind a proxy | unset | Set to `1` when behind a load balancer or reverse proxy, so rate limits see real visitor addresses |
| `ALLOW_REGISTRATION` | No | unset | The first account can always be created. After that, registration is closed unless this is set to `true` |
| `AUTH_RATE_LIMIT` | No | `10` | Login, registration, and reset attempts allowed per IP every 15 minutes |
| `PUBLIC_URL` | Recommended | unset | Public address of the app, for example `https://survey.example.com`. Used in password reset links |
| `RESEND_API_KEY` | For email reset | unset | Resend HTTP API key. Preferred on Render Free, which blocks SMTP ports. Wins over `SMTP_*` when set |
| `MAIL_FROM` | For email reset | unset | Sender address, for example `Surveys <no-reply@example.com>` |
| `SMTP_HOST` | For email reset | unset | Mail server host (Docker/VPS; ignored when `RESEND_API_KEY` is set) |
| `SMTP_PORT` | No | `587` | Mail server port (`465` uses TLS directly) |
| `SMTP_USER` / `SMTP_PASS` | Usually | unset | Mail server credentials |
| `TURNSTILE_SITE_KEY` | Recommended | unset | Cloudflare Turnstile site key (shown to respondents) |
| `TURNSTILE_SECRET_KEY` | Recommended | unset | Cloudflare Turnstile secret key (server only) |
| `ANTHROPIC_API_KEY` | For AI themes | unset | Enables AI theme grouping |
| `ANTHROPIC_MODEL` | No | `claude-haiku-5-5` | Model used for theme grouping |
| `ANTHROPIC_BASE_URL` | No | `https://api.anthropic.com` | Override the API endpoint (testing only) |
| `PGLITE_DIR` | No | `./data/pglite` | Data folder for the embedded database when `DATABASE_URL` is not set |

---

## Administration

**Reset a password from the command line** (use this if email isn't set up, or an owner can't receive reset emails). Run it on the server, or inside the container, with the same `DATABASE_URL` the app uses:

```bash
node server/src/cli.js reset-password owner@example.com NewPassword123
```

This also signs the account out everywhere. Change the password again at the first chance, and avoid leaving the command in shell history on a shared machine.

> **Render Free:** there is no SSH or one-off job support, so this command cannot be run there. Set `RESEND_API_KEY` and `MAIL_FROM` and use **Forgot password?** instead; verify your sending domain in Resend first.

**Open registration temporarily** to add another owner: set `ALLOW_REGISTRATION=true`, have the person register, then set it back.

---

## Project structure

```
survey-app/
├── client/                  React front end (Vite)
│   └── src/components/
│       ├── Builder.jsx      Survey builder, login, import
│       ├── RespondentForm.jsx  Public survey form and Turnstile widget
│       └── Report.jsx       Report page, themes, responses
├── server/src/
│   ├── index.js             Express routes, security, rate limits
│   ├── auth.js              Owner login and sessions
│   ├── import.js            Excel, CSV, Word, text, JSON parsers
│   ├── themes.js            AI theme grouping (cached)
│   ├── pdf.js               PDF report generation
│   ├── turnstile.js         Cloudflare Turnstile verification
│   ├── mail.js              Password reset email (any SMTP provider)
│   ├── cli.js               Admin commands (password reset)
│   └── db/index.js          PostgreSQL schema and connection
├── shared/
│   ├── schema.js            Question types and answer validation
│   └── report.js            Report aggregation, cross-tabs, exports
├── examples/                Import templates in every supported format
├── tests/                   Unit and integration tests
├── Dockerfile               Production image
├── docker-compose.yml       App plus PostgreSQL, for a single server
├── render.yaml              Optional Render Blueprint reference (manual deploy is documented in DEPLOYMENT.md)
├── .env.example             Configuration template
└── DEPLOYMENT.md            Deployment guide
```

---

## Testing

```bash
npm test                    # unit tests (aggregation, import parsers, retention, admin command)
bash tests/integration.sh   # end-to-end API checks, using a mock AI and mock Turnstile
```

The integration script starts its own servers and mock services, runs about 27 checks, and cleans up. Run it on a machine where ports 4000 to 4002 and 4100 are free.

---

## Security notes

- **Owner accounts:** passwords are hashed with scrypt. Sessions are stored server-side as hashes, expire after 14 days, and are set as HTTP-only, SameSite cookies.
- **Access control:** every owner route checks that the survey belongs to the logged-in owner. Other owners get "not found", so they can't tell whether a survey exists.
- **Password reset:** reset links are random, stored only as hashes, valid for one hour, and usable once. Requests get the same answer whether or not the email has an account. Using a reset link signs out every session.
- **Rate limits:** 10 login, registration, or reset attempts per 15 minutes per visitor (configurable), 60 public submissions per hour per visitor, and 60 analysis, PDF, or import requests per hour per owner.
- **Spam:** Turnstile is required on public submissions when configured. The honeypot and timing checks run first.
- **Headers:** Helmet sets security headers. In production, a strict content policy allows only the app's scripts and the Turnstile widget.
- **CSV export:** cells starting with `=`, `+`, `-`, or `@` are escaped so they can't run as formulas in Excel.
- **AI input:** respondent text is treated as data. The prompt instructs the model to ignore instructions inside answers.
- **Dependencies:** `npm audit --omit=dev` reports no known vulnerabilities. The `uuid` package used internally by `exceljs` is pinned to 14.0.3 through an `overrides` entry in `package.json`, because the version `exceljs` requires has a known advisory. Re-run the audit after each update.

---

## Limitations

- **AI theme grouping** sends respondent answers to Anthropic. Tell respondents if that matters for your survey. Theme labels are model output, so review them.
- **Open-text analysis** is keyword counting plus optional AI grouping. It is not a substitute for reading the answers.
- **No respondent accounts.** You can't let a respondent edit or revisit a response.
- **Retention** is per survey and fixed to five options. A daily job deletes responses past their period, with no undo. Back up before relying on a retention setting.
- **No duplicate-response protection** beyond the spam checks. One person can submit more than once.
- **Report size:** reports load all responses into memory. This suits surveys with up to tens of thousands of responses. Larger surveys need database-side aggregation.
- **Cross-tabs** support choice and scale questions only.
- **Deleting a survey is permanent.** Use the backup download first if there is any chance you will need the data.
- **Browser support:** the builder requires a modern browser. Printing depends on the browser's print dialog.
- **Secure context:** the owner interface needs HTTPS in production (hosts like Render provide it).

---

## Troubleshooting

| Problem | Likely cause and fix |
|---|---|
| "Too many attempts" when logging in | Wait 15 minutes, or restart the server locally to clear the counter. |
| The verification box doesn't appear on the survey | `TURNSTILE_SITE_KEY` is missing, or your hostname isn't in the Turnstile widget's allowed list. |
| "Verification failed" on every submit | The secret key doesn't match the site key, or the hostname isn't allowed. |
| Import says "No questions found" | Excel or CSV: the header row must include a `question` column. Text: each question must start with a number. |
| AI themes say "not configured" | Set `ANTHROPIC_API_KEY` on the server and restart it. |
| Owner login works locally but not after deployment | Set `NODE_ENV=production` and serve the site over HTTPS. Secure cookies need HTTPS. |
| Builder fails with a `randomUUID` error | Open the site over HTTPS or `localhost`. |
| Local data looks wrong or you want a clean start | Stop the server and delete the `data/` folder. |
| Rate limits seem wrong behind a proxy | Set `TRUST_PROXY=1`. Without it, every visitor appears to come from the proxy's address. |
