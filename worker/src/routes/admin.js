import { Hono } from 'hono';
import crypto from 'node:crypto';
import { requireAdmin, hashPassword } from '../lib/auth.js';
import { readJson } from '../lib/body.js';

const admin = new Hono();
admin.use('/api/admin/*', requireAdmin());

const validEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
const validPassword = (password) => typeof password === 'string' && password.length >= 8 && password.length <= 200;
const shape = (u) => ({ id: u.id, email: u.email, role: u.role, disabledAt: u.disabled_at || null, createdAt: u.created_at, surveyCount: u.survey_count ?? 0 });

admin.get('/api/admin/users', async (c) => {
  const { rows } = await c.get('db').query(`
    SELECT u.id, u.email, u.role, u.disabled_at, u.created_at, COUNT(s.id)::int AS survey_count
    FROM users u LEFT JOIN surveys s ON s.owner_id = u.id
    GROUP BY u.id ORDER BY u.created_at ASC`);
  return c.json(rows.map(shape));
});

admin.post('/api/admin/users', async (c) => {
  const db = c.get('db');
  const body = (await readJson(c)) || {};
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const role = body.role === 'admin' ? 'admin' : 'user';
  if (!validEmail(email)) return c.json({ error: 'Enter a valid email address.' }, 400);
  if (!validPassword(password)) return c.json({ error: 'Password must be 8 to 200 characters.' }, 400);
  const id = crypto.randomUUID();
  try {
    await db.query('INSERT INTO users (id, email, password_hash, role) VALUES ($1,$2,$3,$4)', [id, email, hashPassword(password), role]);
  } catch (err) {
    if (err.code === '23505') return c.json({ error: 'That email is already registered.' }, 409);
    throw err;
  }
  return c.json({ id, email, role, disabledAt: null, surveyCount: 0 }, 201);
});

admin.patch('/api/admin/users/:id', async (c) => {
  const db = c.get('db');
  const id = c.req.param('id');
  const body = (await readJson(c)) || {};
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [id]);
  if (!rows.length) return c.json({ error: 'User not found.' }, 404);
  const target = rows[0];
  const actor = c.get('user');

  if (body.role !== undefined) {
    if (!['admin', 'user'].includes(body.role)) return c.json({ error: 'Role must be admin or user.' }, 400);
    if (target.id === actor.id && body.role !== 'admin') return c.json({ error: 'You cannot remove your own admin role.' }, 400);
    if (target.role === 'admin' && body.role !== 'admin') {
      const { rows: admins } = await db.query("SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL");
      if (admins[0].n <= 1) return c.json({ error: 'At least one active admin is required.' }, 400);
    }
    await db.query('UPDATE users SET role = $2 WHERE id = $1', [target.id, body.role]);
    target.role = body.role;
  }
  if (body.disabled !== undefined) {
    const nextDisabled = !!body.disabled;
    if (target.id === actor.id && nextDisabled) return c.json({ error: 'You cannot disable your own account.' }, 400);
    if (target.role === 'admin' && nextDisabled) {
      const { rows: admins } = await db.query("SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin' AND disabled_at IS NULL AND id <> $1", [target.id]);
      if (admins[0].n < 1) return c.json({ error: 'At least one active admin is required.' }, 400);
    }
    await db.query('UPDATE users SET disabled_at = $2 WHERE id = $1', [target.id, nextDisabled ? new Date().toISOString() : null]);
    target.disabled_at = nextDisabled ? new Date().toISOString() : null;
    if (nextDisabled) await db.query('DELETE FROM sessions WHERE user_id = $1', [target.id]);
  }
  if (body.password !== undefined) {
    if (!validPassword(body.password)) return c.json({ error: 'Password must be 8 to 200 characters.' }, 400);
    await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [target.id, hashPassword(body.password)]);
    await db.query('DELETE FROM sessions WHERE user_id = $1', [target.id]);
  }
  const { rows: out } = await db.query(`SELECT u.id, u.email, u.role, u.disabled_at, u.created_at, COUNT(s.id)::int AS survey_count FROM users u LEFT JOIN surveys s ON s.owner_id = u.id WHERE u.id = $1 GROUP BY u.id`, [target.id]);
  return c.json(shape(out[0]));
});

export default admin;
