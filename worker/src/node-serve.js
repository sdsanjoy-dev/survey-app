import { createServer } from 'node:http';
// Worker-safe parity smoke runner (Node HTTP). Used by e2e:worker.
import app from './index.js';
import pg from 'pg';

const port = Number(process.env.PORT || 4030);
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) throw new Error('DATABASE_URL is required');

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const env = {
  DATABASE_URL,
  APP_ORIGIN: process.env.APP_ORIGIN || 'http://127.0.0.1:5180',
  PUBLIC_URL: process.env.PUBLIC_URL || '',
  TURNSTILE_SECRET_KEY: process.env.TURNSTILE_SECRET_KEY || '',
  TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY || '',
  ALLOW_REGISTRATION: process.env.ALLOW_REGISTRATION || '',
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
  ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL || '',
  ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL || '',
  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  MAIL_FROM: process.env.MAIL_FROM || '',
  RATE_LIMIT: undefined,
};

// patch global fetch Request/Response compatibility via Node (v24 has them)
// provide env/db through worker fetch by setting global bindings expected by code
const server = createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host || `127.0.0.1:${port}`}${req.url}`;
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (Array.isArray(v)) v.forEach(x => headers.append(k, x)); else if (v !== undefined) headers.set(k, String(v));
    }
    const body = ['GET','HEAD'].includes(req.method) ? undefined : await new Promise((resolve) => {
      const chunks=[]; req.on('data',c=>chunks.push(c)); req.on('end',()=>resolve(Buffer.concat(chunks)));
    });
    const request = new Request(url, { method: req.method, headers, body, duplex: body ? 'half' : undefined });
    const response = await app.fetch(request, env, { waitUntil(){} });
    res.statusCode = response.status;
    response.headers.forEach((v,k)=> res.setHeader(k,v));
    const buf = Buffer.from(await response.arrayBuffer());
    res.end(buf);
  } catch (err) {
    console.error(err);
    res.statusCode = 500;
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({ error: 'Internal server error.' }));
  }
});

server.listen(port, '127.0.0.1', () => console.log(`worker-node listening on http://127.0.0.1:${port}`));
