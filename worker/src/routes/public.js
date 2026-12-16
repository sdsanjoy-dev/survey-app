import { Hono } from 'hono';
import crypto from 'node:crypto';
import { validateResponse } from '../../../shared/schema.js';
import { rateLimit } from '../lib/ratelimit.js';
import { readJson } from '../lib/body.js';

const pub = new Hono();
const newId = () => crypto.randomUUID();

pub.get('/api/config', async (c) => {
  const { rows } = await c.get('db').query('SELECT COUNT(*)::int AS n FROM users');
  return c.json({ turnstileSiteKey: c.env.TURNSTILE_SITE_KEY || null, registrationOpen: rows[0].n === 0 || c.env.ALLOW_REGISTRATION === 'true', mailConfigured: !!(c.env.RESEND_API_KEY && c.env.MAIL_FROM) });
});

pub.get('/api/public/surveys/:id', async (c) => {
  const { rows } = await c.get('db').query("SELECT id, title, questions, consent_text FROM surveys WHERE id = $1 AND status = 'published'", [c.req.param('id')]);
  if (!rows.length) return c.json({ error: 'This survey is not available.' }, 404);
  return c.json({ id: rows[0].id, title: rows[0].title, questions: rows[0].questions, consentText: rows[0].consent_text || null });
});

async function verifyTurnstile(env, token, ip) {
  if (!env.TURNSTILE_SECRET_KEY) return true;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: env.TURNSTILE_SECRET_KEY, response: String(token || ''), remoteip: ip || '' }),
    });
    const data = await res.json();
    return !!data.success;
  } catch { return false; }
}

pub.post('/api/public/surveys/:id/responses', async (c) => {
  const rl = await rateLimit(c, { name:'submit', limit:60, windowSec:3600, key:c.req.header('CF-Connecting-IP') }); if (rl) return rl;
  const db = c.get('db');
  const body = (await readJson(c)) || {};
  if (body?.website) return c.json({ ok: true }, 201);
  const started = Number(body?.startedAt);
  if (!started || Date.now() - started < 3000) return c.json({ ok: true }, 201);
  if (c.env.TURNSTILE_SECRET_KEY && !(await verifyTurnstile(c.env, body?.turnstileToken, c.req.header('CF-Connecting-IP') || ''))) {
    return c.json({ error: 'Verification failed. Please try again.' }, 422);
  }

  const { rows } = await db.query("SELECT id, questions, version, consent_text FROM surveys WHERE id = $1 AND status = 'published'", [c.req.param('id')]);
  if (!rows.length) return c.json({ error: 'This survey is not available.' }, 404);
  const survey = rows[0];
  const raw = body?.answers;
  if (raw !== undefined && (typeof raw !== 'object' || raw === null || Array.isArray(raw))) return c.json({ error: 'Answers must be an object.' }, 422);
  const answers = Object.fromEntries(survey.questions.filter((q) => raw && q.id in raw).map((q) => [q.id, raw[q.id]]));
  const errors = validateResponse(survey.questions, answers);
  if (Object.keys(errors).length > 0) return c.json({ errors }, 422);
  const consented = survey.consent_text ? body?.consent === true : null;
  if (survey.consent_text && !consented) return c.json({ error: 'Please confirm the consent statement before submitting.' }, 422);
  await db.query('INSERT INTO responses (id, survey_id, survey_version, answers, consented_at) VALUES ($1,$2,$3,$4,$5)', [newId(), survey.id, survey.version, JSON.stringify(answers), consented ? new Date().toISOString() : null]);
  return c.json({ ok: true }, 201);
});

export default pub;

