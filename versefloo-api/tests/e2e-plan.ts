/**
 * E2E support (test databases only): puts a test church on an active paid plan, the way a completed
 * payment would, so end-to-end tests can use what that plan allows (for example more translations).
 *
 *   DATABASE_URL=<test database> npx tsx tests/e2e-plan.ts <church email> [PLAN CODE, default GROWTH]
 *
 * Refuses to run unless the database name contains "test".
 */
import { PrismaClient } from '@prisma/client';

const url = process.env.DATABASE_URL ?? '';
if (!/test/i.test(url)) throw new Error('e2e-plan only runs against a test database');
const [email, code = 'GROWTH'] = process.argv.slice(2);
if (!email) throw new Error('Usage: tsx tests/e2e-plan.ts <church email> [plan code]');

const db = new PrismaClient();
const user = await db.user.findUniqueOrThrow({ where: { email } });
const plan = await db.plan.findUniqueOrThrow({ where: { code } });
await db.subscription.update({
  where: { userId: user.id },
  data: { state: 'ACTIVE', planId: plan.id, currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000) },
});
console.log(`${email} is now on ${code}`);
await db.$disconnect();
