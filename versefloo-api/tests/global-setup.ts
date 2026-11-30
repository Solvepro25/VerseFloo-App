/**
 * Prepares the test database once per run (only when TEST_DATABASE_URL is set): applies migrations
 * (non-destructive) and runs the idempotent seed. Tests use unique accounts, so no wipe is needed.
 * Point TEST_DATABASE_URL at a dedicated, disposable database, never at production.
 */
import { execSync } from 'node:child_process';

export default function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return;
  if (!/test/i.test(url)) throw new Error('TEST_DATABASE_URL must point at a database whose name contains "test"');
  const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'test' };
  execSync('npx prisma migrate deploy', { env, stdio: 'pipe' });
  execSync('npx tsx prisma/seed.ts', { env, stdio: 'pipe' });
}
