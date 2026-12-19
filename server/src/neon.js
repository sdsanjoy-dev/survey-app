export function neonConfig() {
  return {
    branch: process.env.NEON_BRANCH || null,
    branchId: process.env.NEON_BRANCH_ID || null,
    authBaseUrl: process.env.NEON_AUTH_BASE_URL || null,
    authJwksUrl: process.env.NEON_AUTH_JWKS_URL || null,
    functionHostSuffix: process.env.NEON_FUNCTION_HOST_SUFFIX || null,
    databaseConfigured: !!process.env.DATABASE_URL,
  };
}

export function helloFunctionUrl() {
  const branchId = process.env.NEON_BRANCH_ID;
  const suffix = process.env.NEON_FUNCTION_HOST_SUFFIX;
  if (!branchId || !suffix) return null;
  return `https://${branchId}-hello${suffix}/`;
}

export async function checkNeonServices() {
  const cfg = neonConfig();
  const checks = { postgres: { ok: false }, auth: { ok: false }, functions: { ok: false } };

  // Postgres: real query through the app's DB.
  try {
    const { db } = await import('./db/index.js');
    const { rows } = await db().query('SELECT 1 AS ok');
    checks.postgres = { ok: rows[0]?.ok === 1, databaseConfigured: cfg.databaseConfigured };
  } catch (err) {
    checks.postgres = { ok: false, error: err.message, databaseUrlConfigured: cfg.databaseConfigured };
  }

  // Neon Auth: JWKS endpoint reachable.
  if (cfg.authJwksUrl) {
    try {
      const res = await fetch(cfg.authJwksUrl);
      const body = await res.json().catch(() => null);
      checks.auth = { ok: res.ok && Array.isArray(body?.keys), baseUrl: cfg.authBaseUrl, jwksUrl: cfg.authJwksUrl, keyCount: body?.keys?.length ?? 0 };
    } catch (err) {
      checks.auth = { ok: false, error: err.message, baseUrl: cfg.authBaseUrl, jwksUrl: cfg.authJwksUrl };
    }
  } else {
    checks.auth = { ok: false, error: 'NEON_AUTH_JWKS_URL not configured' };
  }

  // Neon Function: call deployed hello function.
  const fnUrl = helloFunctionUrl();
  if (fnUrl) {
    try {
      const res = await fetch(fnUrl);
      const text = await res.text();
      checks.functions = { ok: res.ok, url: fnUrl, status: res.status, body: text.slice(0, 200) };
    } catch (err) {
      checks.functions = { ok: false, url: fnUrl, error: err.message };
    }
  } else {
    checks.functions = { ok: false, error: 'NEON_FUNCTION_HOST_SUFFIX/NEON_BRANCH_ID not configured' };
  }

  return { configured: cfg, checks };
}
