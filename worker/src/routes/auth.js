import { Hono } from 'hono';
import crypto from 'node:crypto';
import { hashPassword, verifyPassword, createSession, sessionCookie, clearSessionCookie, destroySession, requireUser } from '../lib/auth.js';
import { rateLimit } from '../lib/ratelimit.js';
import { readJson } from '../lib/body.js';

let DUMMY_HASH = null;
function getDummyHash() { if (!DUMMY_HASH) DUMMY_HASH = hashPassword('unused-placeholder-password'); return DUMMY_HASH; }
const auth = new Hono();

function validEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254; }
function validPassword(password) { return typeof password === 'string' && password.length >= 8 && password.length <= 200; }

auth.post('/api/auth/register', async (c) => {
  const rl = await rateLimit(c, { name:'auth', limit:10, windowSec:900, key:c.req.header('CF-Connecting-IP') }); if (rl) return rl;
  const db = c.get('db');
  const { rows: countRows } = await db.query('SELECT COUNT(*)::int AS n FROM users');
  const firstAccount = countRows[0].n === 0;
  if (!firstAccount && c.env.ALLOW_REGISTRATION !== 'true') return c.json({ error: 'Registration is closed. Ask an administrator to create your account.' }, 403);
  const body = (await readJson(c)) || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  if (!validEmail(email)) return c.json({ error: 'Enter a valid email address.' }, 400);
  if (!validPassword(password)) return c.json({ error: 'Password must be 8 to 200 characters.' }, 400);
  const role = firstAccount ? 'admin' : 'user';
  const id = crypto.randomUUID();
  try {
    await db.query('INSERT INTO users (id, email, password_hash, role) VALUES ($1,$2,$3,$4)', [id, email, hashPassword(password), role]);
  } catch (err) {
    if (err.code === '23505') return c.json({ error: 'That email is already registered.' }, 409);
    throw err;
  }
  const { token, expires } = await createSession(db, id);
  return new Response(JSON.stringify({ id, email, role }), { status: 201, headers: { 'Content-Type': 'application/json', 'Set-Cookie': sessionCookie(c.req.raw, token, expires) } });
});

auth.post('/api/auth/login', async (c) => {
  const rl = await rateLimit(c, { name:'auth', limit:10, windowSec:900, key:c.req.header('CF-Connecting-IP') }); if (rl) return rl;
  const db = c.get('db');
  const body = (await readJson(c)) || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const { rows } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
  const valid = rows.length ? verifyPassword(password, rows[0].password_hash) : (verifyPassword(password, getDummyHash()), false);
  if (!valid) return c.json({ error: 'Incorrect email or password.' }, 401);
  if (rows[0].disabled_at) return c.json({ error: 'This account has been disabled.' }, 403);
  const { token, expires } = await createSession(db, rows[0].id);
  return new Response(JSON.stringify({ id: rows[0].id, email: rows[0].email, role: rows[0].role }), { status: 200, headers: { 'Content-Type': 'application/json', 'Set-Cookie': sessionCookie(c.req.raw, token, expires) } });
});

auth.post('/api/auth/logout', async (c) => {
  await destroySession(c.get('db'), c.req.raw);
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json', 'Set-Cookie': clearSessionCookie(c.req.raw) } });
});

auth.get('/api/auth/me', requireUser(), (c) => c.json(c.get('user')));

auth.post('/api/auth/change-password', requireUser(), async (c) => {
  const rl = await rateLimit(c, { name: 'auth', limit: 10, windowSec: 900, key: c.get('user')?.id || c.req.header('CF-Connecting-IP') }); if (rl) return rl;
  const db = c.get('db');
  const user = c.get('user');
  const body = (await readJson(c)) || {};
  const currentPassword = String(body.currentPassword || '');
  const newPassword = String(body.newPassword || '');
  if (!validPassword(newPassword)) return c.json({ error: 'New password must be 8 to 200 characters.' }, 400);
  const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [user.id]);
  if (!rows.length || !verifyPassword(currentPassword, rows[0].password_hash)) return c.json({ error: 'Current password is incorrect.' }, 401);
  await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hashPassword(newPassword), user.id]);
  await db.query('DELETE FROM sessions WHERE user_id = $1', [user.id]);
  const { token, expires } = await createSession(db, user.id);
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json', 'Set-Cookie': sessionCookie(c.req.raw, token, expires) } });
});

auth.post('/api/auth/forgot', async (c) => {
  const rl = await rateLimit(c, { name:'auth', limit:10, windowSec:900, key:c.req.header('CF-Connecting-IP') }); if (rl) return rl;
  const db = c.get('db');
  const body = (await readJson(c)) || {};
  const email = String(body.email || '').trim().toLowerCase();
  const generic = { ok: true, message: 'If an account exists for that email, a reset link is on its way.' };
  if (!email) return c.json(generic);
  const mailConfigured = !!(c.env.RESEND_API_KEY && c.env.MAIL_FROM);
  if (!mailConfigured) {
    // Do not log reset tokens. Keep response generic to avoid account enumeration.
    return c.json({ error: 'Password reset email is not configured. Ask an administrator to reset your password.' }, 503);
  }
  const { rows } = await db.query('SELECT id, email FROM users WHERE email = $1', [email]);
  if (rows.length) {
    const token = crypto.randomBytes(32).toString('hex');
    const hash = crypto.createHash('sha256').update(token).digest('hex');
    await db.query("INSERT INTO password_resets (token_hash, user_id, expires_at) VALUES ($1, $2, now() + ($3 || ' minutes')::interval)", [hash, rows[0].id, String(60)]);
    const base = c.env.PUBLIC_URL || new URL(c.req.url).origin;
    const link = `${base}/reset?token=${token}`;
    const mailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${c.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: c.env.MAIL_FROM, to: rows[0].email, subject: 'Reset your password', text: `Reset your password: ${link}\nThis link expires in 60 minutes.` }),
    });
    if (!mailRes.ok) {
      console.error('Password reset email failed:', mailRes.status);
      return c.json({ error: 'Could not send the reset email. Please try again later.' }, 503);
    }
  }
  return c.json(generic);
});

auth.post('/api/auth/reset', async (c) => {
  const rl = await rateLimit(c, { name:'auth', limit:10, windowSec:900, key:c.req.header('CF-Connecting-IP') }); if (rl) return rl;
  const db = c.get('db');
  const body = (await readJson(c)) || {};
  const token = String(body.token || '');
  const password = String(body.password || '');
  if (!token || !validPassword(password)) return c.json({ error: 'Enter a valid reset link and a password of 8 to 200 characters.' }, 400);
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  const { rows } = await db.query(`UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id`, [hash]);
  if (!rows.length) return c.json({ error: 'This reset link has expired or was already used. Request a new one.' }, 400);
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [rows[0].user_id, hashPassword(password)]);
  await db.query('DELETE FROM sessions WHERE user_id = $1', [rows[0].user_id]);
  return c.json({ ok: true });
});

export default auth;
