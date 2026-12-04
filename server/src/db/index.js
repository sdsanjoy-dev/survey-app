// Database layer. Uses PostgreSQL when DATABASE_URL is set (production).
// Otherwise uses PGlite, which is the real Postgres engine running in-process,
// so local development needs no server install. Both expose query(sql, params).

let client = null;

export async function initDb() {
  if (client) return client;

  if (process.env.NODE_ENV === 'production' && !process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required in production.');
  }
  if (process.env.DATABASE_URL) {
    const pg = (await import('pg')).default;
    // Managed databases often require TLS. Set PGSSL=true when your provider needs it.
    const ssl = process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : undefined;
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl });
    client = {
      query: (sql, params) => pool.query(sql, params),
      close: () => pool.end(),
      // Runs fn on one dedicated connection, so BEGIN/COMMIT and the statements share it.
      transaction: async (fn) => {
        const conn = await pool.connect();
        try {
          await conn.query('BEGIN');
          const result = await fn({ query: (sql, params) => conn.query(sql, params) });
          await conn.query('COMMIT');
          return result;
        } catch (err) {
          await conn.query('ROLLBACK');
          throw err;
        } finally {
          conn.release();
        }
      },
    };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const { mkdirSync } = await import('node:fs');
    const dataDir = process.env.PGLITE_DIR || './data/pglite';
    mkdirSync(dataDir, { recursive: true });
    const pglite = new PGlite(dataDir);
    client = {
      query: (sql, params) => pglite.query(sql, params),
      close: () => pglite.close(),
      transaction: (fn) => pglite.transaction((tx) => fn({ query: (sql, params) => tx.query(sql, params) })),
    };
  }

  await migrate(client);
  return client;
}

// Delete responses older than each survey's retention period.
export async function purgeExpiredResponses() {
  const { rowCount } = await db().query(`
    DELETE FROM responses r USING surveys s
    WHERE r.survey_id = s.id
      AND r.submitted_at < now() - (s.retention_days * INTERVAL '1 day')`);
  return rowCount;
}

// Used by command-line tools and tests, so the data directory can be reopened by another process.
export async function closeDb() {
  if (client?.close) await client.close();
  client = null;
}

export function withTransaction(fn) {
  if (!client) throw new Error('Database not initialised. Call initDb() first.');
  return client.transaction(fn);
}

export function db() {
  if (!client) throw new Error('Database not initialised. Call initDb() first.');
  return client;
}

const STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    disabled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS surveys (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    version INTEGER NOT NULL DEFAULT 1,
    questions JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    published_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS survey_versions (
    survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    questions JSONB NOT NULL,
    archived_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (survey_id, version)
  )`,
  `CREATE TABLE IF NOT EXISTS responses (
    id TEXT PRIMARY KEY,
    survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
    survey_version INTEGER NOT NULL,
    answers JSONB NOT NULL,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS responses_survey_idx ON responses(survey_id)`,
  // Privacy: per-survey consent text and retention period, and when consent was given.
  `ALTER TABLE surveys ADD COLUMN IF NOT EXISTS consent_text TEXT`,
  `ALTER TABLE surveys ADD COLUMN IF NOT EXISTS retention_days INTEGER NOT NULL DEFAULT 365`,
  `ALTER TABLE responses ADD COLUMN IF NOT EXISTS consented_at TIMESTAMPTZ`,
  // Password reset tokens, stored hashed, single use, short-lived.
  `CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
  )`,
];

async function migrate(c) {
  for (const sql of STATEMENTS) await c.query(sql);
  await c.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user'`);
  await c.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ`);
  await c.query(`
    UPDATE users SET role = 'admin'
    WHERE id = (SELECT id FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
  `).catch(async () => {
    // PGlite/Postgres both support ctid/rowid differently; fall back to created_at ordering.
    await c.query(`
      UPDATE users SET role = 'admin'
      WHERE id = (
        SELECT id FROM users ORDER BY created_at ASC LIMIT 1
      ) AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
    `);
  });
}
