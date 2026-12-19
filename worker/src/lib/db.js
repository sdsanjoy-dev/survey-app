import { Pool as NeonPool } from '@neondatabase/serverless';

async function makePool(url) {
  // Local/dev Postgres (docker/plain TCP) isn't Neon websocket; use pg when available.
  const isLocal = /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(url);
  if (isLocal) {
    try {
      const pg = await import('pg');
      const Pool = pg.Pool || pg.default?.Pool;
      if (Pool) return new Pool({ connectionString: url });
    } catch {}
  }
  return new NeonPool({ connectionString: url });
}

export async function createDb(env) {
  const url = env.DATABASE_URL;
  if (!url) throw Object.assign(new Error('Database is not configured (missing DATABASE_URL).'), { status: 503, expose: true });
  // Create a fresh pool per request. Neon serverless Pool/websocket connections
  // cannot be reused across Cloudflare Worker request contexts.
  const pool = await makePool(url);
  return {
    async query(text, params = []) {
      const res = await pool.query(text, params);
      return { rows: res.rows, rowCount: res.rowCount };
    },
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({ query: (text, params = []) => client.query(text, params).then((r) => ({ rows: r.rows, rowCount: r.rowCount })) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    end() {
      return pool.end?.().catch(() => {}) ?? Promise.resolve();
    },
  };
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
  `ALTER TABLE surveys ADD COLUMN IF NOT EXISTS consent_text TEXT`,
  `ALTER TABLE surveys ADD COLUMN IF NOT EXISTS retention_days INTEGER NOT NULL DEFAULT 365`,
  `ALTER TABLE responses ADD COLUMN IF NOT EXISTS consented_at TIMESTAMPTZ`,
  `CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
  )`,
  `CREATE TABLE IF NOT EXISTS theme_runs (
    survey_id TEXT NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
    question_id TEXT NOT NULL,
    input_hash TEXT NOT NULL,
    result JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (survey_id, question_id, input_hash)
  )`,
];

export async function purgeExpiredResponses(db) {
  const { rowCount } = await db.query(`
    DELETE FROM responses r USING surveys s
    WHERE r.survey_id = s.id
      AND r.submitted_at < now() - (s.retention_days * INTERVAL '1 day')`);
  return rowCount;
}

let migrated = false;
export async function ensureMigrated(db) {
  if (migrated) return;
  for (const sql of STATEMENTS) await db.query(sql);
  await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user'`);
  await db.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ`);
  await db.query(`
    UPDATE users SET role = 'admin'
    WHERE id = (SELECT id FROM users ORDER BY created_at ASC LIMIT 1)
      AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
  `);
  migrated = true;
}
