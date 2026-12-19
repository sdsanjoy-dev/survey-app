import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { corsHeaders, withCors } from './lib/cors.js';
import { parseOrigins } from './lib/cors.js';
import { createDb, ensureMigrated, purgeExpiredResponses } from './lib/db.js';
import auth from './routes/auth.js';
import admin from './routes/admin.js';
import surveys from './routes/surveys.js';
import pub from './routes/public.js';
import misc from './routes/misc.js';
import themes from './routes/themes.js';
import imp from './routes/import.js';

const app = new Hono();

function securityHeaders(request, response) {
  const headers = new Headers(response.headers);
  const url = new URL(request.url);
  const isHttps = url.protocol === 'https:';
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  // CSP: allow self + Cloudflare Turnstile. Inline styles are used by the app's minimal style hooks.
  headers.set('Content-Security-Policy', [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self' https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com",
    // Split-origin setup: the UI may be served from one workers.dev/pages.dev
    // origin while the API lives on another. Match the Pages _headers policy.
    "connect-src 'self' https://challenges.cloudflare.com https:",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
  ].join('; '));
  if (isHttps) headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

// Match the Node server's body limits: 1 MB normally, 25 MB for restore, 10 MB uploads (+ multipart overhead).
const tooLarge = (c) => c.json({ error: 'Request body is too large.' }, 413);
const smallLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
const restoreLimit = bodyLimit({ maxSize: 25 * 1024 * 1024, onError: tooLarge });
const importLimit = bodyLimit({ maxSize: 11 * 1024 * 1024, onError: tooLarge });
function isAllowedOrigin(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return true; // non-browser / same-origin navigations without Origin
  const requestOrigin = new URL(request.url).origin;
  if (origin === requestOrigin) return true;
  return parseOrigins(env).includes(origin);
}

app.use('/api/*', async (c, next) => {
  // CSRF defense: for mutating browser requests, block cross-site origins.
  // Browsers send Sec-Fetch-Site/Origin; non-browser clients typically send neither.
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method)) {
    const secFetchSite = c.req.header('Sec-Fetch-Site');
    if (secFetchSite) {
      if (!['same-origin', 'same-site', 'none'].includes(secFetchSite)) {
        return c.json({ error: 'Cross-site request blocked.' }, 403);
      }
      return next();
    }
    const origin = c.req.header('Origin');
    if (origin && !isAllowedOrigin(c.req.raw, c.env)) {
      return c.json({ error: 'Cross-site request blocked.' }, 403);
    }
  }
  return next();
});

app.use('/api/*', async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (path === '/api/restore') return restoreLimit(c, next);
  if (path === '/api/import' && c.req.method === 'POST') return importLimit(c, next);
  return smallLimit(c, next);
});

app.use('/api/*', async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (path === '/api/health') return next();
  const db = await createDb(c.env);
  c.set('db', db);
  try {
    await ensureMigrated(db);
    await next();
  } finally {
    // Close per-request pool; Neon serverless connections cannot be reused across request contexts.
    c.executionCtx?.waitUntil?.(db.end());
  }
});

app.get('/api/health', (c) => c.json({ ok: true }));
app.get('/api/health/db', async (c) => {
  const { rows } = await c.get('db').query('SELECT 1 as ok');
  return c.json({ ok: rows[0]?.ok === 1 });
});

app.options('/api/*', (c) => new Response(null, { status: 204, headers: corsHeaders(c.req.raw, c.env) }));

app.route('/', auth);
app.route('/', admin);
app.route('/', surveys);
app.route('/', pub);
app.route('/', misc);
app.route('/', themes);
app.route('/', imp);

app.notFound(async (c) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith('/api')) return c.json({ error: 'Not found.' }, 404);
  // Unified Worker+Assets deploy: let the assets binding serve the SPA.
  if (c.env.ASSETS?.fetch) return c.env.ASSETS.fetch(c.req.raw);
  return c.text('Not found', 404);
});

app.onError((err, c) => {
  console.error(err);
  const status = Number(err?.status) || 500;
  // Avoid leaking internal error details; only explicitly safe messages are exposed.
  const message = (err?.expose && err?.message) || (status < 500 ? (err?.message || 'Request failed.') : 'Something went wrong. Please try again.');
  return c.json({ error: message }, status >= 400 && status < 600 ? status : 500);
});

export default {
  async fetch(request, env, ctx) {
    const res = await app.fetch(request, env, ctx);
    return securityHeaders(request, withCors(res, request, env));
  },
  // Daily retention job, matching server/src/index.js.
  scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      const db = await createDb(env);
      try {
        await ensureMigrated(db);
        const removed = await purgeExpiredResponses(db);
        if (removed) console.log(`Retention: removed ${removed} expired responses.`);
      } finally {
        await db.end();
      }
    })());
  },
};
