import 'express-async-errors'; // async route errors reach the error handler instead of crashing the process
import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import { validateResponse } from '../../shared/schema.js';
import { initDb, db, purgeExpiredResponses, withTransaction } from './db/index.js';
import { sendPasswordReset, mailConfigured } from './mail.js';
import {
  hashPassword, verifyPassword, createSession, setSessionCookie,
  clearSessionCookie, requireOwner, requireAdmin, destroySession,
} from './auth.js';
import { parseUpload } from './import.js';
import { buildReport, crossTab, responsesToRows } from '../../shared/report.js';
import helmet from 'helmet';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { groupThemes, ensureThemeTable } from './themes.js';
import { buildReportPdf } from './pdf.js';
import { turnstileEnabled, verifyTurnstile } from './turnstile.js';
import { checkNeonServices } from './neon.js';

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', 1); // set when behind a load balancer

// Liveness probe used by Render's health check. Deliberately does not touch the
// database: Neon Free suspends compute after 5 idle minutes, so a DB query here
// would wake it on every probe and could fail during the wake-up window.
app.get('/api/health', (_req, res) => res.json({ ok: true }));

// Readiness probe for manual checks/monitoring. Touches the DB on purpose.
app.get('/api/health/db', async (_req, res) => {
  try {
    await db().query('SELECT 1');
    res.json({ ok: true });
  } catch (err) {
    console.error('DB readiness check failed:', err.message);
    res.status(503).json({ ok: false });
  }
});
// Production CSP allows only what the app needs: its own scripts, plus the Turnstile widget from Cloudflare.
app.use(helmet({
  contentSecurityPolicy: process.env.NODE_ENV === 'production' ? {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://challenges.cloudflare.com'],
      frameSrc: ['https://challenges.cloudflare.com'],
      connectSrc: ["'self'", 'https://challenges.cloudflare.com'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
    },
  } : false,
}));
// Normal requests are capped at 1 MB. Restoring a backup can be larger, so it gets its own limit.
const jsonSmall = express.json({ limit: '1mb' });
const jsonBackup = express.json({ limit: '25mb' });
app.use('/api/restore', jsonBackup);
app.use((req, res, next) => (req.path.startsWith('/api/restore') ? next() : jsonSmall(req, res, next)));

// CSRF defense for cookie-authenticated API: block cross-site mutating browser requests.
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const secFetchSite = req.get('sec-fetch-site');
  if (secFetchSite) {
    if (!['same-origin', 'same-site', 'none'].includes(secFetchSite)) {
      return res.status(403).json({ error: 'Cross-site request blocked.' });
    }
    return next();
  }
  const origin = req.get('origin');
  if (origin) {
    const ownOrigin = `${req.protocol}://${req.get('host')}`;
    const allowed = String(process.env.APP_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (origin !== ownOrigin && !allowed.includes(origin)) {
      return res.status(403).json({ error: 'Cross-site request blocked.' });
    }
  }
  return next();
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: Number(process.env.AUTH_RATE_LIMIT || 10), standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many attempts. Try again in 15 minutes.' },
});
// AI calls, PDF generation and imports cost real CPU or money, so they get their own limit per owner.
const heavyLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req.ip),
  message: { error: 'Too many analysis or import requests. Try again later.' },
});
// Public submissions: generous for real respondents behind shared IPs, tight enough to slow bots.
const submitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Too many responses from this network. Please try again later.' },
});
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const PORT = process.env.PORT || 4000;
const newId = () => crypto.randomUUID();
// A real hash used only for timing-equal login failures for unknown emails.
const DUMMY_HASH = hashPassword('unused-placeholder-password');

// Load a survey if owned by the user, or any survey for admins.
async function accessibleSurvey(id, user) {
  const admin = user?.role === 'admin';
  const { rows } = await db().query(
    admin ? 'SELECT * FROM surveys WHERE id = $1' : 'SELECT * FROM surveys WHERE id = $1 AND owner_id = $2',
    admin ? [id] : [id, user.id]
  );
  return rows[0] || null;
}

const shape = (r) => ({
  id: r.id,
  title: r.title,
  status: r.status,
  version: r.version,
  questions: r.questions,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  publishedAt: r.published_at,
  consentText: r.consent_text || null,
  retentionDays: r.retention_days,
  ownerId: r.owner_id,
  ownerEmail: r.owner_email || undefined,
});

// Consent text (optional) and retention period (days). Existing values are kept when a field is omitted.
const RETENTION_OPTIONS = [30, 90, 180, 365, 730];
function parsePrivacy(body, current) {
  const consentText = body?.consentText !== undefined
    ? (String(body.consentText || '').trim() || null)
    : (current.consent_text ?? null);
  if (consentText && consentText.length > 1000) return { error: 'The consent statement must be 1,000 characters or fewer.' };
  const retentionDays = body?.retentionDays !== undefined ? Number(body.retentionDays) : (current.retention_days ?? 365);
  if (!RETENTION_OPTIONS.includes(retentionDays)) return { error: 'Retention must be 30, 90, 180, 365, or 730 days.' };
  return { consentText, retentionDays };
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}
function validPassword(password) {
  return typeof password === 'string' && password.length >= 8 && password.length <= 200;
}
function userShape(u) {
  return { id: u.id, email: u.email, role: u.role, disabledAt: u.disabled_at || null, createdAt: u.created_at };
}

// ---------- Auth ----------
app.post('/api/auth/register', authLimiter, async (req, res) => {
  // The first account can self-register and becomes admin. Later accounts need ALLOW_REGISTRATION=true and are plain users.
  const { rows: countRows } = await db().query('SELECT COUNT(*)::int AS n FROM users');
  const firstAccount = countRows[0].n === 0;
  if (!firstAccount && process.env.ALLOW_REGISTRATION !== 'true') {
    return res.status(403).json({ error: 'Registration is closed. Ask an administrator to create your account.' });
  }
  const { email, password } = req.body || {};
  const emailText = String(email || '').trim().toLowerCase();
  if (!validEmail(emailText)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (!validPassword(password)) return res.status(400).json({ error: 'Password must be 8 to 200 characters.' });
  const role = firstAccount ? 'admin' : 'user';
  try {
    const id = newId();
    await db().query(
      'INSERT INTO users (id, email, password_hash, role) VALUES ($1, $2, $3, $4)',
      [id, emailText, hashPassword(password), role]
    );
    const { token, expires } = await createSession(id);
    setSessionCookie(res, token, expires);
    res.status(201).json({ id, email: emailText, role });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'That email is already registered.' });
    throw err;
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  const { rows } = await db().query(
    'SELECT * FROM users WHERE email = $1', [String(email || '').trim().toLowerCase()]
  );
  // Always run one password check, so response time doesn't reveal whether the email exists.
  const valid = rows.length
    ? verifyPassword(String(password || ''), rows[0].password_hash)
    : (verifyPassword(String(password || ''), DUMMY_HASH), false);
  if (!valid) return res.status(401).json({ error: 'Incorrect email or password.' });
  if (rows[0].disabled_at) return res.status(403).json({ error: 'This account has been disabled.' });
  const { token, expires } = await createSession(rows[0].id);
  setSessionCookie(res, token, expires);
  res.json({ id: rows[0].id, email: rows[0].email, role: rows[0].role });
});

app.post('/api/auth/logout', async (req, res) => {
  await destroySession(req);
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireOwner, (req, res) => res.json(req.user));

app.post('/api/auth/change-password', requireOwner, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!validPassword(newPassword)) return res.status(400).json({ error: 'New password must be 8 to 200 characters.' });
  const { rows } = await db().query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  if (!rows.length || !verifyPassword(String(currentPassword || ''), rows[0].password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect.' });
  }
  await db().query('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(newPassword), req.user.id]);
  await db().query('DELETE FROM sessions WHERE user_id = $1', [req.user.id]);
  const { token, expires } = await createSession(req.user.id);
  setSessionCookie(res, token, expires);
  res.json({ ok: true });
});

// ---------- Admin user management ----------
app.get('/api/admin/users', requireAdmin, async (req, res) => {
  const { rows } = await db().query(
    `SELECT u.id, u.email, u.role, u.disabled_at, u.created_at, COUNT(s.id)::int AS survey_count
     FROM users u LEFT JOIN surveys s ON s.owner_id = u.id
     GROUP BY u.id ORDER BY u.created_at ASC`
  );
  res.json(rows.map((u) => ({ ...userShape(u), surveyCount: u.survey_count })));
});

app.post('/api/admin/users', requireAdmin, async (req, res) => {
  const { email, password, role = 'user' } = req.body || {};
  const emailText = String(email || '').trim().toLowerCase();
  if (!validEmail(emailText)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (!validPassword(password)) return res.status(400).json({ error: 'Password must be 8 to 200 characters.' });
  if (!['admin', 'user'].includes(role)) return res.status(400).json({ error: 'Role must be admin or user.' });
  try {
    const id = newId();
    await db().query(
      'INSERT INTO users (id, email, password_hash, role) VALUES ($1, $2, $3, $4)',
      [id, emailText, hashPassword(password), role]
    );
    const { rows } = await db().query(
      `SELECT u.id, u.email, u.role, u.disabled_at, u.created_at, 0::int AS survey_count
       FROM users u WHERE u.id = $1`, [id]
    );
    res.status(201).json({ ...userShape(rows[0]), surveyCount: 0 });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'That email is already registered.' });
    throw err;
  }
});

app.patch('/api/admin/users/:id', requireAdmin, async (req, res) => {
  const { rows } = await db().query('SELECT * FROM users WHERE id = $1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'User not found.' });
  const target = rows[0];
  const { role, disabled, password } = req.body || {};

  if (role !== undefined) {
    if (!['admin', 'user'].includes(role)) return res.status(400).json({ error: 'Role must be admin or user.' });
    if (target.id === req.user.id && role !== 'admin') return res.status(400).json({ error: 'You cannot remove your own admin role.' });
    if (target.role === 'admin' && role !== 'admin') {
      const { rows: admins } = await db().query("SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL");
      if (admins[0].n <= 1) return res.status(400).json({ error: 'At least one active admin is required.' });
    }
    await db().query('UPDATE users SET role = $2 WHERE id = $1', [target.id, role]);
    target.role = role;
  }

  if (disabled !== undefined) {
    const nextDisabled = !!disabled;
    if (target.id === req.user.id && nextDisabled) return res.status(400).json({ error: 'You cannot disable your own account.' });
    if (target.role === 'admin' && nextDisabled) {
      const { rows: admins } = await db().query("SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL AND id <> $1", [target.id]);
      if (admins[0].n < 1) return res.status(400).json({ error: 'At least one active admin is required.' });
    }
    await db().query('UPDATE users SET disabled_at = $2 WHERE id = $1', [target.id, nextDisabled ? new Date() : null]);
    target.disabled_at = nextDisabled ? new Date() : null;
    if (nextDisabled) await db().query('DELETE FROM sessions WHERE user_id = $1', [target.id]);
  }

  if (password !== undefined) {
    if (!validPassword(password)) return res.status(400).json({ error: 'Password must be 8 to 200 characters.' });
    await db().query('UPDATE users SET password_hash = $2 WHERE id = $1', [target.id, hashPassword(password)]);
    await db().query('DELETE FROM sessions WHERE user_id = $1', [target.id]);
  }

  const { rows: out } = await db().query(
    `SELECT u.id, u.email, u.role, u.disabled_at, u.created_at, COUNT(s.id)::int AS survey_count
     FROM users u LEFT JOIN surveys s ON s.owner_id = u.id WHERE u.id = $1 GROUP BY u.id`, [target.id]
  );
  res.json({ ...userShape(out[0]), surveyCount: out[0].survey_count });
});

// Password reset. Always answers the same way, so it can't reveal which emails have accounts.
const RESET_MINUTES = 60;
app.post('/api/auth/forgot', authLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const generic = { ok: true, message: 'If an account exists for that email, a reset link is on its way.' };
  if (!email) return res.json(generic);
  const { rows } = await db().query('SELECT id, email FROM users WHERE email = $1', [email]);
  if (rows.length) {
    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    await db().query(
      "INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' minutes')::interval)",
      [hash, rows[0].id, String(RESET_MINUTES)]
    );
    const base = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    await sendPasswordReset(rows[0].email, `${base}/reset?token=${token}`);
  }
  res.json(generic);
});

app.post('/api/auth/reset', authLimiter, async (req, res) => {
  const { token, password } = req.body || {};
  if (typeof token !== 'string' || typeof password !== 'string' || password.length < 8 || password.length > 200) {
    return res.status(400).json({ error: 'Enter a valid reset link and a password of 8 to 200 characters.' });
  }
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  // Claim the token atomically so it can only be used once.
  const { rows } = await db().query(
    `UPDATE password_resets SET used_at = now()
     WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
     RETURNING user_id`, [hash]
  );
  if (rows.length === 0) return res.status(400).json({ error: 'This reset link has expired or was already used. Request a new one.' });
  await db().query('UPDATE users SET password_hash = $2 WHERE id = $1', [rows[0].user_id, hashPassword(password)]);
  // Sign out every session, so a stolen session can't outlive the reset.
  await db().query('DELETE FROM sessions WHERE user_id = $1', [rows[0].user_id]);
  res.json({ ok: true });
});

function templateRows() {
  return [
    { question: 'Which department are you in?', type: 'single_choice', options: 'Sales|Support|Billing|Operations', required: 'yes', min: '', max: '', filter: 'yes' },
    { question: 'How satisfied are you with our service?', type: 'likert', options: '', required: 'yes', min: '1', max: '5', filter: '' },
    { question: 'Which channels did you use? (Select all that apply)', type: 'multi_choice', options: 'Website|Phone|Email|In person', required: 'no', min: '', max: '', filter: '' },
    { question: 'How likely are you to recommend us?', type: 'rating', options: '', required: 'yes', min: '0', max: '10', filter: '' },
    { question: 'How many times did you contact us last month?', type: 'number', options: '', required: 'no', min: '0', max: '50', filter: '' },
    { question: 'When did you last contact us?', type: 'date', options: '', required: 'no', min: '', max: '', filter: '' },
    { question: 'What could we improve?', type: 'text', options: '', required: 'no', min: '', max: '', filter: '' },
  ];
}

app.get('/api/import/template.:format', requireOwner, (req, res) => {
  const format = String(req.params.format || '').toLowerCase();
  const rows = templateRows();
  if (format === 'csv') {
    const header = ['question', 'type', 'options', 'required', 'min', 'max', 'filter'];
    const esc = (v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [header, ...rows.map((r) => header.map((h) => esc(r[h])))].map((r) => r.join(',')).join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="survey-questionnaire-template.csv"');
    return res.send(csv);
  }
  if (format === 'json') {
    const body = {
      title: 'Customer Feedback Survey (Template)',
      questions: rows.map((r) => ({
        text: r.question,
        type: r.type === 'single_choice' ? 'single_choice' : r.type === 'multi_choice' ? 'multi_choice' : r.type,
        ...(r.options ? { options: r.options.split('|') } : {}),
        ...(r.required === 'yes' ? { required: true } : {}),
        ...(r.min !== '' ? { min: Number(r.min) } : {}),
        ...(r.max !== '' ? { max: Number(r.max) } : {}),
        ...(r.filter === 'yes' ? { isAttribute: true } : {}),
      })),
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="survey-questionnaire-template.json"');
    return res.send(JSON.stringify(body, null, 2));
  }
  if (format === 'txt') {
    const lines = ['Title: Customer Feedback Survey (Template)'];
    rows.forEach((r, i) => {
      const tags = [];
      if (r.required === 'yes') tags.push('[required]');
      if (r.filter === 'yes') tags.push('[filter]');
      if (r.type === 'multi_choice') tags.push('[select all]');
      if (r.type === 'likert') tags.push(`[scale ${r.min}-${r.max}]`);
      if (r.type === 'rating') tags.push(`[rating ${r.min}-${r.max}]`);
      if (r.type === 'number') tags.push('[number]');
      if (r.type === 'date') tags.push('[date]');
      if (r.type === 'text') tags.push('[text]');
      lines.push(`${i + 1}. ${r.question}${tags.length ? ' ' + tags.join(' ') : ''}`);
      if (r.options) r.options.split('|').forEach((o, j) => lines.push(`${String.fromCharCode(97 + j)}) ${o}`));
    });
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="survey-questionnaire-template.txt"');
    return res.send(lines.join('\n'));
  }
  return res.status(400).json({ error: 'Unsupported template format. Use csv, json, or txt.' });
});

// ---------- Import (preview only; nothing is saved here) ----------
app.post('/api/import', requireOwner, heavyLimiter, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
  try {
    res.json(await parseUpload(req.file.buffer, req.file.originalname));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------- Owner survey management ----------
app.get('/api/surveys', requireOwner, async (req, res) => {
  const admin = req.user.role === 'admin';
  const { rows } = await db().query(
    admin
      ? `SELECT s.*, u.email AS owner_email, COUNT(r.id)::int AS response_count
         FROM surveys s JOIN users u ON u.id = s.owner_id LEFT JOIN responses r ON r.survey_id = s.id
         GROUP BY s.id, u.email ORDER BY s.created_at DESC`
      : `SELECT s.*, u.email AS owner_email, COUNT(r.id)::int AS response_count
         FROM surveys s JOIN users u ON u.id = s.owner_id LEFT JOIN responses r ON r.survey_id = s.id
         WHERE s.owner_id = $1 GROUP BY s.id, u.email ORDER BY s.created_at DESC`,
    admin ? [] : [req.user.id]
  );
  res.json(rows.map((r) => ({ ...shape(r), ownerEmail: r.owner_email, ownerId: r.owner_id, responseCount: r.response_count })));
});

app.post('/api/surveys', requireOwner, async (req, res) => {
  const { title, questions = [] } = req.body || {};
  if (!title || typeof title !== 'string' || title.length > 200) {
    return res.status(400).json({ error: 'A title of up to 200 characters is required.' });
  }
  if (!Array.isArray(questions)) return res.status(400).json({ error: 'Questions must be a list.' });
  const qs = questions.map((q) => ({ id: q.id || newId(), ...q }));
  const privacy = parsePrivacy(req.body, {});
  if (privacy.error) return res.status(400).json({ error: privacy.error });
  const { rows } = await db().query(
    'INSERT INTO surveys (id, owner_id, title, questions, consent_text, retention_days) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *',
    [newId(), req.user.id, title, JSON.stringify(qs), privacy.consentText, privacy.retentionDays]
  );
  res.status(201).json(shape(rows[0]));
});

app.get('/api/surveys/:id', requireOwner, async (req, res) => {
  const s = await accessibleSurvey(req.params.id, req.user);
  if (!s) return res.status(404).json({ error: 'Survey not found.' });
  res.json(shape(s));
});

// Editing: if the survey already has responses and the questions change, the
// old questions are archived under the current version number and the version
// is bumped. Each response keeps the version it was answered against.
app.put('/api/surveys/:id', requireOwner, async (req, res) => {
  const s = await accessibleSurvey(req.params.id, req.user);
  if (!s) return res.status(404).json({ error: 'Survey not found.' });

  const { title, questions } = req.body || {};
  if (questions !== undefined && !Array.isArray(questions)) return res.status(400).json({ error: 'Questions must be a list.' });
  const privacy = parsePrivacy(req.body, s);
  if (privacy.error) return res.status(400).json({ error: privacy.error });
  let version = s.version;
  let qs = s.questions;

  if (questions !== undefined) {
    const next = questions.map((q) => ({ id: q.id || newId(), ...q }));
    if (JSON.stringify(next) !== JSON.stringify(s.questions)) {
      const { rows: countRows } = await db().query(
        'SELECT COUNT(*)::int AS n FROM responses WHERE survey_id = $1', [s.id]
      );
      if (countRows[0].n > 0) {
        await db().query(
          'INSERT INTO survey_versions (survey_id, version, questions) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
          [s.id, version, JSON.stringify(s.questions)]
        );
        version += 1;
      }
      qs = next;
    }
  }

  const { rows } = await db().query(
    `UPDATE surveys SET title = $2, questions = $3, version = $4, consent_text = $5, retention_days = $6, updated_at = now()
     WHERE id = $1 RETURNING *`,
    [s.id, title ?? s.title, JSON.stringify(qs), version, privacy.consentText, privacy.retentionDays]
  );
  res.json(shape(rows[0]));
});

app.post('/api/surveys/:id/publish', requireOwner, async (req, res) => {
  const s = await accessibleSurvey(req.params.id, req.user);
  if (!s) return res.status(404).json({ error: 'Survey not found.' });
  const { rows } = await db().query(
    "UPDATE surveys SET status = 'published', published_at = now(), updated_at = now() WHERE id = $1 RETURNING *",
    [s.id]
  );
  res.json(shape(rows[0]));
});

app.get('/api/surveys/:id/responses', requireOwner, async (req, res) => {
  const s = await accessibleSurvey(req.params.id, req.user);
  if (!s) return res.status(404).json({ error: 'Survey not found.' });
  const { rows } = await db().query(
    'SELECT id, survey_version, answers, submitted_at FROM responses WHERE survey_id = $1 ORDER BY submitted_at',
    [s.id]
  );
  res.json(rows);
});

// Delete a whole survey and its responses (owner only).
app.delete('/api/surveys/:id', requireOwner, async (req, res) => {
  const s = await accessibleSurvey(req.params.id, req.user);
  if (!s) return res.status(404).json({ error: 'Survey not found.' });
  await db().query('DELETE FROM surveys WHERE id = $1', [s.id]);
  res.json({ ok: true });
});

// Delete one response (owner only), e.g. for spam or a mistake.
app.delete('/api/surveys/:id/responses/:rid', requireOwner, async (req, res) => {
  const s = await accessibleSurvey(req.params.id, req.user);
  if (!s) return res.status(404).json({ error: 'Survey not found.' });
  const { rowCount } = await db().query(
    'DELETE FROM responses WHERE id = $1 AND survey_id = $2', [req.params.rid, s.id]
  );
  if (!rowCount) return res.status(404).json({ error: 'Response not found.' });
  res.json({ ok: true });
});

// Backup: a complete, portable copy of one survey (definition, versions, responses).
app.get('/api/surveys/:id/backup', requireOwner, async (req, res) => {
  const s = await accessibleSurvey(req.params.id, req.user);
  if (!s) return res.status(404).json({ error: 'Survey not found.' });
  const { rows: versions } = await db().query(
    'SELECT version, questions FROM survey_versions WHERE survey_id = $1 ORDER BY version', [s.id]
  );
  const { rows: responses } = await db().query(
    'SELECT id, survey_version, answers, submitted_at, consented_at FROM responses WHERE survey_id = $1 ORDER BY submitted_at', [s.id]
  );
  const backup = {
    format: 'survey-app-backup',
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    survey: {
      title: s.title, status: s.status, version: s.version, questions: s.questions,
      consentText: s.consent_text || null, retentionDays: s.retention_days,
    },
    versions,
    responses,
  };
  const name = s.title.replace(/[^a-z0-9]+/gi, '_');
  res.setHeader('Content-Disposition', `attachment; filename="${name}_backup.json"`);
  res.json(backup);
});

// Restore a backup as a NEW survey (never overwrites an existing one). Always starts as a draft.
app.post('/api/restore', requireOwner, async (req, res) => {
  const b = req.body;
  if (!b || b.format !== 'survey-app-backup' || b.formatVersion !== 1 || !b.survey || !Array.isArray(b.survey.questions)) {
    return res.status(400).json({ error: 'This file is not a valid survey backup.' });
  }
  const responses = Array.isArray(b.responses) ? b.responses : [];
  const versions = Array.isArray(b.versions) ? b.versions : [];
  if (responses.length > 500000 || versions.length > 1000) {
    return res.status(413).json({ error: 'This backup is too large to restore here.' });
  }
  const title = String(b.survey.title || 'Restored survey').slice(0, 200);
  const retentionDays = [30, 90, 180, 365, 730].includes(b.survey.retentionDays) ? b.survey.retentionDays : 365;
  const consentText = b.survey.consentText ? String(b.survey.consentText).slice(0, 1000) : null;
  const questions = b.survey.questions.map((q) => ({ ...q, id: q.id || newId() }));
  const id = newId();
  await withTransaction(async (tx) => {
    await tx.query(
      `INSERT INTO surveys (id, owner_id, title, questions, version, consent_text, retention_days)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [id, req.user.id, title, JSON.stringify(questions), Number(b.survey.version) || 1, consentText, retentionDays]
    );
    for (const v of versions) {
      await tx.query(
        'INSERT INTO survey_versions (survey_id, version, questions) VALUES ($1, $2, $3)',
        [id, Number(v.version), JSON.stringify(v.questions)]
      );
    }
    for (const r of responses) {
      await tx.query(
        'INSERT INTO responses (id, survey_id, survey_version, answers, submitted_at, consented_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [newId(), id, Number(r.survey_version), JSON.stringify(r.answers || {}), r.submitted_at || new Date(), r.consented_at || null]
      );
    }
  });
  const { rows } = await db().query('SELECT * FROM surveys WHERE id = $1', [id]);
  res.status(201).json({ ...shape(rows[0]), restoredResponses: responses.length });
});

// ---------- Reports (owner only) ----------
// Loads a survey plus all its responses. If a version is requested, the questions
// for that version are used (archived copy if it is not the current version).
async function loadForReport(req, res) {
  const s = await accessibleSurvey(req.params.id, req.user);
  if (!s) { res.status(404).json({ error: 'Survey not found.' }); return null; }

  const filters = {
    version: req.query.version ? Number(req.query.version) : undefined,
    from: req.query.from || undefined,
    to: req.query.to || undefined,
    attrs: {},
  };
  for (const [key, value] of Object.entries(req.query)) {
    if (key.startsWith('attr_') && typeof value === 'string') filters.attrs[key.slice(5)] = value;
  }
  let questions = s.questions;
  if (filters.version !== undefined && filters.version !== s.version) {
    const { rows } = await db().query(
      'SELECT questions FROM survey_versions WHERE survey_id = $1 AND version = $2', [s.id, filters.version]
    );
    if (rows.length === 0) { res.status(404).json({ error: 'That version does not exist.' }); return null; }
    questions = rows[0].questions;
  }
  const { rows: responses } = await db().query(
    'SELECT id, survey_version, answers, submitted_at FROM responses WHERE survey_id = $1 ORDER BY submitted_at',
    [s.id]
  );
  return { survey: { id: s.id, title: s.title, questions }, responses, filters, currentVersion: s.version };
}

app.get('/api/surveys/:id/report', requireOwner, async (req, res) => {
  const ctx = await loadForReport(req, res);
  if (!ctx) return;
  res.json({ ...buildReport(ctx.survey, ctx.responses, ctx.filters), currentVersion: ctx.currentVersion });
});

app.get('/api/surveys/:id/crosstab', requireOwner, async (req, res) => {
  const ctx = await loadForReport(req, res);
  if (!ctx) return;
  try {
    res.json(crossTab(ctx.survey, ctx.responses, req.query.row, req.query.col, ctx.filters));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/surveys/:id/export.csv', requireOwner, async (req, res) => {
  const ctx = await loadForReport(req, res);
  if (!ctx) return;
  const { header, rows } = responsesToRows(ctx.survey, ctx.responses, ctx.filters);
  const esc = (v) => {
    const str = String(v ?? '');
    // Prevent spreadsheet formula injection when opened in Excel.
    const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const csv = [header, ...rows].map((line) => line.map(esc).join(',')).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${ctx.survey.title.replace(/[^a-z0-9]+/gi, '_')}.csv"`);
  res.send(csv);
});

app.get('/api/surveys/:id/report.pdf', requireOwner, heavyLimiter, async (req, res) => {
  const ctx = await loadForReport(req, res);
  if (!ctx) return;
  const report = buildReport(ctx.survey, ctx.responses, ctx.filters);
  const themes = {};
  if (req.query.themes === '1') {
    for (const q of ctx.survey.questions.filter((x) => x.type === 'text')) {
      const texts = ctx.responses
        .map((r) => r.answers[q.id]).filter((v) => typeof v === 'string' && v.trim());
      if (texts.length) themes[q.id] = await groupThemes({ surveyId: ctx.survey.id, questionId: q.id, questionText: q.text, texts });
    }
  }
  const pdf = await buildReportPdf(report, themes);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${ctx.survey.title.replace(/[^a-z0-9]+/gi, '_')}_report.pdf"`);
  res.send(Buffer.from(pdf));
});

// AI theme grouping for one open-text question. Cached per set of answers unless refresh=1.
app.get('/api/surveys/:id/themes', requireOwner, heavyLimiter, async (req, res) => {
  const ctx = await loadForReport(req, res);
  if (!ctx) return;
  const q = ctx.survey.questions.find((x) => x.id === req.query.question);
  if (!q || q.type !== 'text') return res.status(400).json({ error: 'Choose an open-text question.' });
  const texts = ctx.responses
    .filter((r) => (ctx.filters.version === undefined || Number(r.survey_version) === ctx.filters.version))
    .map((r) => r.answers[q.id]).filter((v) => typeof v === 'string' && v.trim());
  try {
    const result = await groupThemes({
      surveyId: ctx.survey.id, questionId: q.id, questionText: q.text, texts,
      refresh: req.query.refresh === '1',
    });
    res.json(result);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// Public client config. The Turnstile site key is safe to expose; the secret never is.
app.get('/api/config', async (req, res) => {
  const { rows } = await db().query('SELECT COUNT(*)::int AS n FROM users');
  res.json({
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY || null,
    registrationOpen: rows[0].n === 0 || process.env.ALLOW_REGISTRATION === 'true',
    mailConfigured: mailConfigured(),
  });
});

// Neon integration status (admin only): proves Postgres/Auth/Functions wiring.
app.get('/api/neon/status', requireAdmin, async (_req, res) => {
  res.json(await checkNeonServices());
});

// ---------- Public respondent routes (no login) ----------
app.get('/api/public/surveys/:id', async (req, res) => {
  const { rows } = await db().query(
    "SELECT id, title, questions, consent_text FROM surveys WHERE id = $1 AND status = 'published'", [req.params.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'This survey is not available.' });
  res.json({ id: rows[0].id, title: rows[0].title, questions: rows[0].questions, consentText: rows[0].consent_text || null });
});

app.post('/api/public/surveys/:id/responses', submitLimiter, async (req, res) => {
  // Honeypot: real users never fill the hidden "website" field. Bots that do get a
  // success response, so they can't tell they were filtered.
  if (req.body?.website) return res.status(201).json({ ok: true });
  // Time check: a form submitted within 3 seconds of loading is almost certainly automated.
  const started = Number(req.body?.startedAt);
  if (!started || Date.now() - started < 3000) return res.status(201).json({ ok: true });
  // Turnstile: a real person has to pass Cloudflare's challenge before the answers are stored.
  if (turnstileEnabled() && !(await verifyTurnstile(req.body?.turnstileToken, req.ip))) {
    return res.status(422).json({ error: 'Verification failed. Please try again.' });
  }

  const { rows } = await db().query(
    "SELECT id, questions, version, consent_text FROM surveys WHERE id = $1 AND status = 'published'", [req.params.id]
  );
  if (rows.length === 0) return res.status(404).json({ error: 'This survey is not available.' });
  const survey = rows[0];
  const raw = req.body?.answers;
  if (raw !== undefined && (typeof raw !== 'object' || raw === null || Array.isArray(raw))) {
    return res.status(422).json({ error: 'Answers must be an object.' });
  }
  // Keep only fields that belong to this survey, so arbitrary extra data is never stored.
  const answers = Object.fromEntries(
    survey.questions.filter((q) => raw && q.id in raw).map((q) => [q.id, raw[q.id]])
  );
  const errors = validateResponse(survey.questions, answers);
  if (Object.keys(errors).length > 0) return res.status(422).json({ errors });
  // If the survey has a consent statement, the respondent must have confirmed it.
  const consented = survey.consent_text ? req.body?.consent === true : null;
  if (survey.consent_text && !consented) {
    return res.status(422).json({ error: 'Please confirm the consent statement before submitting.' });
  }

  await db().query(
    'INSERT INTO responses (id, survey_id, survey_version, answers, consented_at) VALUES ($1, $2, $3, $4, $5)',
    [newId(), survey.id, survey.version, JSON.stringify(answers), consented ? new Date() : null]
  );
  res.status(201).json({ ok: true });
});

// Unknown API paths return JSON, not the front-end page.
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// Final error handler: log the detail on the server, return a generic message to the client.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed request body.' });
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File is larger than 10 MB.' });
  console.error('Unhandled error:', err);
  res.status(err.status || 500).json({ error: 'Something went wrong. Please try again.' });
});

// Serve the built client in production.
if (process.env.NODE_ENV === 'production') {
  const path = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../dist');
  app.use(express.static(dist));
  app.get(/^\/(?!api).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

if (process.env.NODE_ENV === 'production' && !turnstileEnabled()) {
  console.warn('WARNING: TURNSTILE_SECRET_KEY is not set. Public surveys rely on the honeypot and timing checks only.');
}

if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
  console.error('FATAL: DATABASE_URL must be set in production. The local fallback database would lose data when the container restarts.');
  process.exit(1);
}

await initDb();
await ensureThemeTable();

// Retention: delete responses past their survey's retention period, once at start-up and then daily.
async function runRetention() {
  try {
    const removed = await purgeExpiredResponses();
    if (removed) console.log(`Retention: removed ${removed} expired responses.`);
  } catch (err) {
    console.error('Retention job failed:', err.message);
  }
}
await runRetention();
setInterval(runRetention, 24 * 60 * 60 * 1000).unref();
app.listen(PORT, () => {
  console.log(`Survey server listening on http://localhost:${PORT}`);
});
