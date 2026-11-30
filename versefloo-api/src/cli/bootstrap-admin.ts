/**
 * Create the first Super Admin (only when none exists).
 *   ADMIN_BOOTSTRAP_EMAIL=you@versefloo.com ADMIN_BOOTSTRAP_NAME="Your Name" npm run admin:bootstrap
 * A strong one-time password is printed once (or set ADMIN_BOOTSTRAP_PASSWORD). The authenticator
 * app is enrolled on first sign-in.
 */
import { env } from '../config/env.js';
import { audit } from '../lib/audit.js';
import { randomToken } from '../lib/crypto.js';
import { closeDb, db } from '../lib/db.js';
import { hashPassword, passwordProblems } from '../lib/password.js';

async function main() {
  const e = env();
  const email = e.ADMIN_BOOTSTRAP_EMAIL.trim().toLowerCase();
  const name = e.ADMIN_BOOTSTRAP_NAME.trim() || 'Super Admin';
  if (!email) throw new Error('Set ADMIN_BOOTSTRAP_EMAIL');
  if (await db().adminUser.findFirst({ where: { role: 'SUPER' } })) {
    console.log('A Super Admin already exists. Invite further admins from the admin console.');
    return;
  }
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD || randomToken(18);
  const problems = passwordProblems(password);
  if (problems.length) throw new Error(problems.join(' '));
  const a = await db().adminUser.create({ data: { email, name, role: 'SUPER', passwordHash: await hashPassword(password) } });
  await audit({ actorType: 'SYSTEM', actorLabel: 'bootstrap CLI', action: 'admin.bootstrapped', targetType: 'AdminUser', targetId: a.id, after: { email, role: 'SUPER' } });
  console.log(`Super Admin created: ${email}`);
  if (!process.env.ADMIN_BOOTSTRAP_PASSWORD) console.log(`One-time password (shown once, change it by re-inviting if lost): ${password}`);
  console.log('Sign in at the admin console and set up your authenticator app.');
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
