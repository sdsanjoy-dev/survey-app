import { Hono } from 'hono';
import { corsHeaders, withCors } from './lib/cors.js';
import { json } from './lib/response.js';

const app = new Hono();

app.get('/api/health', (c) => c.json({ ok: true }));

app.options('/api/*', (c) => new Response(null, { status: 204, headers: corsHeaders(c.req.raw, c.env) }));

app.notFound((c) => {
  if (new URL(c.req.url).pathname.startsWith('/api')) return c.json({ error: 'Not found.' }, 404);
  return c.text('Not found', 404);
});

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'Something went wrong. Please try again.' }, err.status || 500);
});

export default {
  async fetch(request, env, ctx) {
    const res = await app.fetch(request, env, ctx);
    return withCors(res, request, env);
  },
};
