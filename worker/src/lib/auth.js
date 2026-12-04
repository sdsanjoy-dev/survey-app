import crypto from 'node:crypto';

const SESSION_DAYS = 14;
const COOKIE = 'sid';

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  const candidate = crypto.scryptSync(String(password || ''), salt, 64);
  const expected = Buffer.from(hash, 'hex');
  if (candidate.length !== expected.length) return false;
  return crypto.timingSafeEqual(candidate, expected);
}

function readCookie(request, name) {
  const header = request.headers.get('Cookie') || '';
  const match = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

function cookieAttrs(request) {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:';
  const sameSite = secure ? 'None' : 'Lax';
  return `HttpOnly; SameSite=${sameSite}; Path=/` + (secure ? '; Secure' : '');
}

export async function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db.query('DELETE FROM sessions WHERE expires_at < now()');
  await db.query(
    'INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
    [sha256(token), userId, expires.toISOString()]
  );
  return { token, expires };
}

export function sessionCookie(request, token, expires) {
  return `${COOKIE}=${encodeURIComponent(token)}; ${cookieAttrs(request)}; Expires=${expires.toUTCString()}`;
}

export function clearSessionCookie(request) {
  return `${COOKIE}=; ${cookieAttrs(request)}; Max-Age=0`;
}

export async function getUserFromRequest(db, request) {
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.role, u.disabled_at FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)]
  );
  if (!rows.length) return null;
  if (rows[0].disabled_at) {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
    return { disabled: true, tokenHash: sha256(token) };
  }
  return { user: { id: rows[0].id, email: rows[0].email, role: rows[0].role } };
}

export async function destroySession(db, request) {
  const token = readCookie(request, COOKIE);
  if (token) await db.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
}

export function requireUser() {
  return async (c, next) => {
    const found = await getUserFromRequest(c.get('db'), c.req.raw);
    if (!found || found.disabled) return c.json({ error: found?.disabled ? 'This account has been disabled.' : 'Please log in.' }, found?.disabled ? 403 : 401);
    c.set('user', found.user);
    await next();
  };
}

export function requireAdmin() {
  return async (c, next) => {
    const found = await getUserFromRequest(c.get('db'), c.req.raw);
    if (!found || found.disabled) return c.json({ error: found?.disabled ? 'This account has been disabled.' : 'Please log in.' }, found?.disabled ? 403 : 401);
    if (found.user.role !== 'admin') return c.json({ error: 'Admin access required.' }, 403);
    c.set('user', found.user);
    await next();
  };
}
