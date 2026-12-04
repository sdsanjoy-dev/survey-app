import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolated temporary database for this file.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'survey-maint-'));
process.env.PGLITE_DIR = dir;
const { initDb, db, closeDb, purgeExpiredResponses } = await import('../server/src/db/index.js');
const { verifyPassword } = await import('../server/src/auth.js');

test('retention deletes only responses older than their survey period', async () => {
  await initDb();
  await db().query("INSERT INTO users (id, email, password_hash) VALUES ('u1', 'owner@example.com', 'x')");
  await db().query("INSERT INTO surveys (id, owner_id, title, questions, retention_days) VALUES ('s1', 'u1', 'T', '[]', 30)");
  await db().query(`INSERT INTO responses (id, survey_id, survey_version, answers, submitted_at) VALUES
    ('old', 's1', 1, '{}', now() - interval '40 days'),
    ('recent', 's1', 1, '{}', now() - interval '5 days')`);
  const removed = await purgeExpiredResponses();
  assert.equal(removed, 1);
  const { rows } = await db().query('SELECT id FROM responses');
  assert.deepEqual(rows.map((r) => r.id), ['recent']);
});

test('admin CLI resets a password and signs out sessions', async () => {
  await db().query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('t', 'u1', now() + interval '1 day')");
  await closeDb();
  const out = execFileSync(process.execPath, ['server/src/cli.js', 'reset-password', 'owner@example.com', 'NewPassword123'], {
    env: { ...process.env, PGLITE_DIR: dir }, encoding: 'utf8',
  });
  assert.match(out, /Password reset for owner@example.com/);
  await initDb();
  const { rows } = await db().query("SELECT password_hash FROM users WHERE email = 'owner@example.com'");
  assert.equal(verifyPassword('NewPassword123', rows[0].password_hash), true);
  const sessions = await db().query("SELECT COUNT(*)::int AS n FROM sessions WHERE user_id = 'u1'");
  assert.equal(sessions.rows[0].n, 0);
  await closeDb();
});

test('admin CLI rejects unknown accounts', () => {
  assert.throws(() => execFileSync(process.execPath, ['server/src/cli.js', 'reset-password', 'nobody@example.com', 'NewPassword123'], {
    env: { ...process.env, PGLITE_DIR: dir }, encoding: 'utf8', stdio: 'pipe',
  }), /No account with that email/);
});
