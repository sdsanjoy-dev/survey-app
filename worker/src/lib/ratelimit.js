const memoryBuckets = new Map();

function memoryRateLimit(k, limit, windowSec) {
  const now = Date.now();
  const bucket = Math.floor(now / (windowSec * 1000));
  const id = `${k}:${bucket}`;
  const current = Number(memoryBuckets.get(id) || 0);
  if (current >= limit) return false;
  memoryBuckets.set(id, current + 1);
  // Best-effort cleanup to keep the isolate memory bounded.
  if (memoryBuckets.size > 5000) {
    for (const key of memoryBuckets.keys()) {
      if (!key.endsWith(`:${bucket}`) && !key.endsWith(`:${bucket - 1}`)) memoryBuckets.delete(key);
    }
    if (memoryBuckets.size > 5000) memoryBuckets.clear();
  }
  return true;
}

export async function rateLimit(c, { name, limit, windowSec, key }) {
  const id = key || c.req.header('CF-Connecting-IP') || 'unknown';
  const bucket = Math.floor(Date.now() / (windowSec * 1000));
  const k = `rl:${name}:${id}:${bucket}`;
  const kv = c.env.RATE_LIMIT;
  if (kv) {
    const current = Number(await kv.get(k) || '0');
    if (current >= limit) return c.json({ error: 'Too many requests. Please try again later.' }, 429);
    await kv.put(k, String(current + 1), { expirationTtl: windowSec + 60 });
    return null;
  }
  // Fallback when KV is not bound: per-isolate in-memory limit (best effort, not globally consistent).
  if (!memoryRateLimit(k, limit, windowSec)) return c.json({ error: 'Too many requests. Please try again later.' }, 429);
  return null;
}
