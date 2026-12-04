import crypto from 'node:crypto';
import { db } from './db/index.js';

const SESSION_DAYS = 14;
const COOKIE = 'sid';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(candidate, Buffer.from(hash, 'hex'));
}

export async function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  // Housekeeping: drop expired sessions whenever someone logs in.
  await db().query('DELETE FROM sessions WHERE expires_at < now()');
  await db().query(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [sha256(token), userId, expires]
  );
  return { token, expires };
}

export function setSessionCookie(res, token, expires) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Expires=${expires.toUTCString()}${secure}`
  );
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

function readCookie(req, name) {
  const header = req.headers.cookie || '';
  const match = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`));
  return match ? match.slice(name.length + 1) : null;
}

function readToken(req) {
  return readCookie(req, COOKIE);
}

// Middleware: attaches req.user for a valid, active session.
export async function requireUser(req, res, next) {
  const token = readToken(req);
  if (!token) return res.status(401).json({ error: 'Please log in.' });
  const { rows } = await db().query(
    `SELECT u.id, u.email, u.role, u.disabled_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)]
  );
  if (rows.length === 0) return res.status(401).json({ error: 'Session expired. Please log in.' });
  if (rows[0].disabled_at) {
    await db().query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
    clearSessionCookie(res);
    return res.status(403).json({ error: 'This account has been disabled.' });
  }
  req.user = { id: rows[0].id, email: rows[0].email, role: rows[0].role };
  next();
}

// Backward-compatible alias used by existing routes.
export const requireOwner = requireUser;

export function requireAdmin(req, res, next) {
  return requireUser(req, res, (err) => {
    if (err) return next(err);
    if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin access required.' });
    next();
  });
}

export async function destroySession(req) {
  const token = readCookie(req, COOKIE);
  if (token) await db().query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
}
