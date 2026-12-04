export async function rateLimit(c, { name, limit, windowSec, key }) {
  const kv = c.env.RATE_LIMIT;
  if (!kv) return null; // no KV binding configured
  const id = key || c.req.header('CF-Connecting-IP') || 'unknown';
  const bucket = Math.floor(Date.now() / (windowSec * 1000));
  const k = `rl:${name}:${id}:${bucket}`;
  const current = Number(await kv.get(k) || '0');
  if (current >= limit) return c.json({ error: 'Too many requests. Please try again later.' }, 429);
  await kv.put(k, String(current + 1), { expirationTtl: windowSec + 60 });
  return null;
}
