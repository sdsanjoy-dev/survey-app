// Admin commands, run on the server (or in the container):
//   node server/src/cli.js reset-password you@example.com NewPassword123
// Requires the same DATABASE_URL as the running app.
import { initDb, db } from './db/index.js';
import { hashPassword } from './auth.js';

const [command, email, password] = process.argv.slice(2);

if (command !== 'reset-password' || !email || !password) {
  console.error('Usage: node server/src/cli.js reset-password <email> <new-password>');
  process.exit(1);
}
if (password.length < 8 || password.length > 200) {
  console.error('Password must be 8 to 200 characters.');
  process.exit(1);
}

await initDb();
const { rows } = await db().query('SELECT id FROM users WHERE email = $1', [email.trim().toLowerCase()]);
if (rows.length === 0) {
  console.error('No account with that email.');
  process.exit(1);
}
await db().query('UPDATE users SET password_hash = $2 WHERE id = $1', [rows[0].id, hashPassword(password)]);
await db().query('DELETE FROM sessions WHERE user_id = $1', [rows[0].id]);
console.log(`Password reset for ${email}. All existing sessions were signed out.`);
process.exit(0);
