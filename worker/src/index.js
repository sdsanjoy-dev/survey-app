import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { corsHeaders, withCors } from './lib/cors.js';
import { getDb, ensureMigrated, purgeExpiredResponses } from './lib/db.js';
import auth from './routes/auth.js';
import admin from './routes/admin.js';
import surveys from './routes/surveys.js';
import pub from './routes/public.js';
import misc from './routes/misc.js';
import themes from './routes/themes.js';
import imp from './routes/import.js';

const app = new Hono();

// Match the Node server's body limits: 1 MB normally, 25 MB for restore, 10 MB uploads (+ multipart overhead).
const tooLarge = (c) => c.json({ error: 'Request body is too large.' }, 413);
const smallLimit = bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge });
const restoreLimit = bodyLimit({ maxSize: 25 * 1024 * 1024, onError: tooLarge });
const importLimit = bodyLimit({ maxSize: 11 * 1024 * 1024, onError: tooLarge });
app.use('/api/*', async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (path === '/api/restore') return restoreLimit(c, next);
  if (path === '/api/import' && c.req.method === 'POST') return importLimit(c, next);
  return smallLimit(c, next);
});

app.use('/api/*', async (c, next) => {
  const db = getDb(c.env);
  await ensureMigrated(db);
  c.set('db', db);
  await next();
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

app.notFound((c) => {
  if (new URL(c.req.url).pathname.startsWith('/api')) return c.json({ error: 'Not found.' }, 404);
  return c.text('Not found', 404);
});

app.onError((err, c) => {
  console.error(err);
  const status = err.status || 500;
  const message = status >= 500 ? 'Something went wrong. Please try again.' : (err.message || 'Request failed.');
  return c.json({ error: message }, status);
});

export default {
  async fetch(request, env, ctx) {
    const res = await app.fetch(request, env, ctx);
    return withCors(res, request, env);
  },
  // Daily retention job, matching server/src/index.js.
  scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      const db = getDb(env);
      await ensureMigrated(db);
      const removed = await purgeExpiredResponses(db);
      if (removed) console.log(`Retention: removed ${removed} expired responses.`);
    })());
  },
};
