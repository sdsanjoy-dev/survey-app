import { Hono } from 'hono';
import crypto from 'node:crypto';
import { requireUser } from '../lib/auth.js';
import { validateResponse } from '../../../shared/schema.js';
import { buildReport, crossTab, responsesToRows } from '../../../shared/report.js';
import { buildReportPdf } from '../../../shared/pdf.js';
import { rateLimit } from '../lib/ratelimit.js';
import { readJson } from '../lib/body.js';

const surveys = new Hono();
surveys.use('/api/surveys/*', requireUser());
surveys.use('/api/restore', requireUser());

const newId = () => crypto.randomUUID();
const RETENTION = [30, 90, 180, 365, 730];

function shape(r) {
  return {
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
  };
}

function parsePrivacy(body, current = {}) {
  const consentText = body?.consentText !== undefined ? (String(body.consentText || '').trim() || null) : (current.consent_text ?? null);
  if (consentText && consentText.length > 1000) return { error: 'The consent statement must be 1,000 characters or fewer.' };
  const retentionDays = body?.retentionDays !== undefined ? Number(body.retentionDays) : (current.retention_days ?? 365);
  if (!RETENTION.includes(retentionDays)) return { error: 'Retention must be 30, 90, 180, 365, or 730 days.' };
  return { consentText, retentionDays };
}

async function accessibleSurvey(db, id, user) {
  const admin = user?.role === 'admin';
  const { rows } = await db.query(admin ? 'SELECT * FROM surveys WHERE id = $1' : 'SELECT * FROM surveys WHERE id = $1 AND owner_id = $2', admin ? [id] : [id, user.id]);
  return rows[0] || null;
}

async function loadForReport(db, user, id, query) {
  const s = await accessibleSurvey(db, id, user);
  if (!s) return { error: { status: 404, message: 'Survey not found.' } };
  const filters = { version: query.version ? Number(query.version) : undefined, from: query.from || undefined, to: query.to || undefined, attrs: {} };
  for (const [key, value] of Object.entries(query)) {
    if (key.startsWith('attr_') && typeof value === 'string') filters.attrs[key.slice(5)] = value;
  }
  let questions = s.questions;
  if (filters.version !== undefined && filters.version !== s.version) {
    const { rows } = await db.query('SELECT questions FROM survey_versions WHERE survey_id = $1 AND version = $2', [s.id, filters.version]);
    if (!rows.length) return { error: { status: 404, message: 'That version does not exist.' } };
    questions = rows[0].questions;
  }
  const { rows: responses } = await db.query('SELECT id, survey_version, answers, submitted_at FROM responses WHERE survey_id = $1 ORDER BY submitted_at', [s.id]);
  return { survey: { id: s.id, title: s.title, questions }, responses, filters, currentVersion: s.version, raw: s };
}

surveys.get('/api/surveys', async (c) => {
  const db = c.get('db'); const user = c.get('user'); const admin = user.role === 'admin';
  const { rows } = await db.query(
    admin
      ? `SELECT s.*, u.email AS owner_email, COUNT(r.id)::int AS response_count FROM surveys s JOIN users u ON u.id=s.owner_id LEFT JOIN responses r ON r.survey_id=s.id GROUP BY s.id,u.email ORDER BY s.created_at DESC`
      : `SELECT s.*, u.email AS owner_email, COUNT(r.id)::int AS response_count FROM surveys s JOIN users u ON u.id=s.owner_id LEFT JOIN responses r ON r.survey_id=s.id WHERE s.owner_id=$1 GROUP BY s.id,u.email ORDER BY s.created_at DESC`,
    admin ? [] : [user.id]
  );
  return c.json(rows.map((r) => ({ ...shape(r), ownerEmail: r.owner_email, ownerId: r.owner_id, responseCount: r.response_count })));
});

surveys.post('/api/surveys', async (c) => {
  const db = c.get('db'); const user = c.get('user'); const body = (await readJson(c)) || {};
  const { title, questions = [] } = body;
  if (!title || typeof title !== 'string' || title.length > 200) return c.json({ error: 'A title of up to 200 characters is required.' }, 400);
  if (!Array.isArray(questions)) return c.json({ error: 'Questions must be a list.' }, 400);
  const qs = questions.map((q) => ({ id: q.id || newId(), ...q }));
  const privacy = parsePrivacy(body, {});
  if (privacy.error) return c.json({ error: privacy.error }, 400);
  const { rows } = await db.query('INSERT INTO surveys (id, owner_id, title, questions, consent_text, retention_days) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [newId(), user.id, title, JSON.stringify(qs), privacy.consentText, privacy.retentionDays]);
  return c.json(shape(rows[0]), 201);
});

surveys.get('/api/surveys/:id', async (c) => {
  const s = await accessibleSurvey(c.get('db'), c.req.param('id'), c.get('user'));
  if (!s) return c.json({ error: 'Survey not found.' }, 404);
  return c.json(shape(s));
});

surveys.put('/api/surveys/:id', async (c) => {
  const db = c.get('db'); const user = c.get('user'); const body = (await readJson(c)) || {};
  const s = await accessibleSurvey(db, c.req.param('id'), user);
  if (!s) return c.json({ error: 'Survey not found.' }, 404);
  const { title, questions } = body;
  if (questions !== undefined && !Array.isArray(questions)) return c.json({ error: 'Questions must be a list.' }, 400);
  const privacy = parsePrivacy(body, s);
  if (privacy.error) return c.json({ error: privacy.error }, 400);
  let version = s.version; let qs = s.questions;
  if (questions !== undefined) {
    const next = questions.map((q) => ({ id: q.id || newId(), ...q }));
    if (JSON.stringify(next) !== JSON.stringify(s.questions)) {
      const { rows: countRows } = await db.query('SELECT COUNT(*)::int AS n FROM responses WHERE survey_id = $1', [s.id]);
      if (countRows[0].n > 0) {
        await db.query('INSERT INTO survey_versions (survey_id, version, questions) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [s.id, version, JSON.stringify(s.questions)]);
        version += 1;
      }
      qs = next;
    }
  }
  const { rows } = await db.query(`UPDATE surveys SET title=$2, questions=$3, version=$4, consent_text=$5, retention_days=$6, updated_at=now() WHERE id=$1 RETURNING *`, [s.id, title ?? s.title, JSON.stringify(qs), version, privacy.consentText, privacy.retentionDays]);
  return c.json(shape(rows[0]));
});

surveys.post('/api/surveys/:id/publish', async (c) => {
  const db = c.get('db'); const s = await accessibleSurvey(db, c.req.param('id'), c.get('user'));
  if (!s) return c.json({ error: 'Survey not found.' }, 404);
  const { rows } = await db.query("UPDATE surveys SET status='published', published_at=now(), updated_at=now() WHERE id=$1 RETURNING *", [s.id]);
  return c.json(shape(rows[0]));
});

surveys.get('/api/surveys/:id/responses', async (c) => {
  const db = c.get('db'); const s = await accessibleSurvey(db, c.req.param('id'), c.get('user'));
  if (!s) return c.json({ error: 'Survey not found.' }, 404);
  const { rows } = await db.query('SELECT id, survey_version, answers, submitted_at FROM responses WHERE survey_id = $1 ORDER BY submitted_at', [s.id]);
  return c.json(rows);
});

surveys.delete('/api/surveys/:id', async (c) => {
  const db = c.get('db'); const s = await accessibleSurvey(db, c.req.param('id'), c.get('user'));
  if (!s) return c.json({ error: 'Survey not found.' }, 404);
  await db.query('DELETE FROM surveys WHERE id = $1', [s.id]);
  return c.json({ ok: true });
});

surveys.delete('/api/surveys/:id/responses/:rid', async (c) => {
  const db = c.get('db'); const s = await accessibleSurvey(db, c.req.param('id'), c.get('user'));
  if (!s) return c.json({ error: 'Survey not found.' }, 404);
  const { rowCount } = await db.query('DELETE FROM responses WHERE id = $1 AND survey_id = $2', [c.req.param('rid'), s.id]);
  if (!rowCount) return c.json({ error: 'Response not found.' }, 404);
  return c.json({ ok: true });
});

surveys.get('/api/surveys/:id/backup', async (c) => {
  const db = c.get('db'); const s = await accessibleSurvey(db, c.req.param('id'), c.get('user'));
  if (!s) return c.json({ error: 'Survey not found.' }, 404);
  const { rows: versions } = await db.query('SELECT version, questions FROM survey_versions WHERE survey_id = $1 ORDER BY version', [s.id]);
  const { rows: responses } = await db.query('SELECT id, survey_version, answers, submitted_at, consented_at FROM responses WHERE survey_id = $1 ORDER BY submitted_at', [s.id]);
  const backup = { format: 'survey-app-backup', formatVersion: 1, exportedAt: new Date().toISOString(), survey: { title: s.title, status: s.status, version: s.version, questions: s.questions, consentText: s.consent_text || null, retentionDays: s.retention_days }, versions, responses };
  const name = s.title.replace(/[^a-z0-9]+/gi, '_');
  return new Response(JSON.stringify(backup), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}_backup.json"` } });
});

surveys.post('/api/restore', async (c) => {
  const db = c.get('db'); const user = c.get('user'); const b = await readJson(c);
  if (!b || b.format !== 'survey-app-backup' || b.formatVersion !== 1 || !b.survey || !Array.isArray(b.survey.questions)) return c.json({ error: 'This file is not a valid survey backup.' }, 400);
  if (b.survey.questions.length > 500) return c.json({ error: 'This backup contains too many questions.' }, 400);
  const responses = Array.isArray(b.responses) ? b.responses : [];
  const versions = Array.isArray(b.versions) ? b.versions : [];
  if (responses.length > 50000 || versions.length > 500) return c.json({ error: 'This backup is too large to restore here.' }, 413);
  const title = String(b.survey.title || 'Restored survey').slice(0, 200);
  const retentionDays = RETENTION.includes(b.survey.retentionDays) ? b.survey.retentionDays : 365;
  const consentText = b.survey.consentText ? String(b.survey.consentText).slice(0, 1000) : null;
  const questions = b.survey.questions.map((q) => ({ ...q, id: q.id || newId() }));
  const id = newId();
  await db.transaction(async (tx) => {
    await tx.query(`INSERT INTO surveys (id, owner_id, title, questions, version, consent_text, retention_days) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, user.id, title, JSON.stringify(questions), Number(b.survey.version) || 1, consentText, retentionDays]);
    for (const v of versions) await tx.query('INSERT INTO survey_versions (survey_id, version, questions) VALUES ($1,$2,$3)', [id, Number(v.version), JSON.stringify(v.questions)]);
    for (const r of responses) await tx.query('INSERT INTO responses (id, survey_id, survey_version, answers, submitted_at, consented_at) VALUES ($1,$2,$3,$4,$5,$6)', [newId(), id, Number(r.survey_version), JSON.stringify(r.answers || {}), r.submitted_at || new Date().toISOString(), r.consented_at || null]);
  });
  const { rows } = await db.query('SELECT * FROM surveys WHERE id = $1', [id]);
  return c.json({ ...shape(rows[0]), restoredResponses: responses.length }, 201);
});

surveys.get('/api/surveys/:id/report', async (c) => {
  const ctx = await loadForReport(c.get('db'), c.get('user'), c.req.param('id'), c.req.query());
  if (ctx.error) return c.json({ error: ctx.error.message }, ctx.error.status);
  return c.json({ ...buildReport(ctx.survey, ctx.responses, ctx.filters), currentVersion: ctx.currentVersion });
});

surveys.get('/api/surveys/:id/crosstab', async (c) => {
  const ctx = await loadForReport(c.get('db'), c.get('user'), c.req.param('id'), c.req.query());
  if (ctx.error) return c.json({ error: ctx.error.message }, ctx.error.status);
  try { return c.json(crossTab(ctx.survey, ctx.responses, c.req.query('row'), c.req.query('col'), ctx.filters)); }
  catch (err) { return c.json({ error: err.message }, 400); }
});

surveys.get('/api/surveys/:id/export.csv', async (c) => {
  const ctx = await loadForReport(c.get('db'), c.get('user'), c.req.param('id'), c.req.query());
  if (ctx.error) return c.json({ error: ctx.error.message }, ctx.error.status);
  const { header, rows } = responsesToRows(ctx.survey, ctx.responses, ctx.filters);
  const esc = (v) => { const str = String(v ?? ''); const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str; return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
  const csv = [header, ...rows].map((line) => line.map(esc).join(',')).join('\n');
  return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${ctx.survey.title.replace(/[^a-z0-9]+/gi, '_')}.csv"` } });
});

surveys.get('/api/surveys/:id/report.pdf', async (c) => {
  const ctx = await loadForReport(c.get('db'), c.get('user'), c.req.param('id'), c.req.query());
  if (ctx.error) return c.json({ error: ctx.error.message }, ctx.error.status);
  const report = buildReport(ctx.survey, ctx.responses, ctx.filters);
  // include cached AI themes when available
  const themesByQuestion = {};
  try {
    for (const q of (ctx.survey.questions || [])) {
      if (q.type !== 'text') continue;
      const { rows } = await c.get('db').query('SELECT result FROM theme_runs WHERE survey_id=$1 AND question_id=$2 ORDER BY created_at DESC LIMIT 1', [ctx.survey.id, q.id]);
      if (rows[0]?.result) themesByQuestion[q.id] = rows[0].result;
    }
  } catch {}
  const pdf = await buildReportPdf(report, themesByQuestion);
  return new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${ctx.survey.title.replace(/[^a-z0-9]+/gi, '_')}_report.pdf"` } });
});

export default surveys;
