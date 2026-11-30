/**
 * Seed: plan STRUCTURES (no prices), platform settings, thresholds, Bible translation rights records,
 * languages, legal drafts and landing SEO. Idempotent. Never seeds a price: admins set prices in
 * "Plans and pricing" (SUPER only). Bible text is never seeded here; it is imported with
 * `npm run bible:import` from a rights-verified source.
 */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { KNOWN_RIGHTS } from '../src/domain/bible/import-validation.js';

const prisma = new PrismaClient();
const here = path.dirname(fileURLToPath(import.meta.url));

const PLANS = [
  { code: 'STARTER', name: 'Starter', sortOrder: 1, talkMinutes: 12 * 60, bibleVersionLimit: 5, popular: false, features: ['12 talk hours each month', '5 Bible versions', 'Unlimited songs from the shared library', 'One active device'] },
  { code: 'GROWTH', name: 'Growth', sortOrder: 2, talkMinutes: 30 * 60, bibleVersionLimit: 15, popular: true, features: ['30 talk hours each month', '15 Bible versions', 'Unlimited songs from the shared library', 'One active device'] },
  { code: 'MINISTRY', name: 'Ministry', sortOrder: 3, talkMinutes: 80 * 60, bibleVersionLimit: null, popular: false, features: ['80 talk hours each month (fair use)', 'All available Bible versions', 'Unlimited songs from the shared library', 'One active device'] },
];

const LANGUAGES = [
  { code: 'en', name: 'English', isDefault: true, enabled: true, geminiStatus: 'listed', deepgramStatus: 'listed' },
  { code: 'fr', name: 'French', isDefault: false, enabled: false, geminiStatus: 'unverified', deepgramStatus: 'unverified' },
  { code: 'es', name: 'Spanish', isDefault: false, enabled: false, geminiStatus: 'unverified', deepgramStatus: 'unverified' },
  { code: 'pt', name: 'Portuguese', isDefault: false, enabled: false, geminiStatus: 'unverified', deepgramStatus: 'unverified' },
  { code: 'yo', name: 'Yoruba', isDefault: false, enabled: false, geminiStatus: 'unverified', deepgramStatus: 'not-listed' },
  { code: 'ig', name: 'Igbo', isDefault: false, enabled: false, geminiStatus: 'unverified', deepgramStatus: 'not-listed' },
  { code: 'ha', name: 'Hausa', isDefault: false, enabled: false, geminiStatus: 'unverified', deepgramStatus: 'not-listed' },
  { code: 'sw', name: 'Swahili', isDefault: false, enabled: false, geminiStatus: 'unverified', deepgramStatus: 'not-listed' },
];

function legalBody(file: string): { title: string; body: string } {
  const raw = readFileSync(path.join(here, 'seed-content', 'legal', file), 'utf8');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const title = m?.[1]?.match(/title:\s*(.+)/)?.[1]?.trim() ?? file;
  return { title, body: (m?.[2] ?? raw).trim() };
}

async function main() {
  for (const p of PLANS) {
    // status ACTIVE (structure visible), but no PlanPrice rows: the plan shows "price not available" until a SUPER admin sets one
    await prisma.plan.upsert({ where: { code: p.code }, create: { ...p, status: 'ACTIVE' }, update: { name: p.name, sortOrder: p.sortOrder, features: p.features } });
  }
  await prisma.pricingSettings.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });
  await prisma.aiThresholds.upsert({ where: { id: 'default' }, create: { id: 'default' }, update: {} });

  let order = 0;
  for (const [code, r] of Object.entries(KNOWN_RIGHTS)) {
    await prisma.bibleVersion.upsert({
      where: { code },
      create: { code, name: r.name, language: 'English', source: 'LOCAL', rightsStatus: r.rights, licenceType: r.licenceType, licenceDetails: r.notes, attribution: r.attribution, status: 'DRAFT', sortOrder: order++ },
      update: { rightsStatus: r.rights, licenceType: r.licenceType, licenceDetails: r.notes, attribution: r.attribution },
    });
  }
  // default coverage: KJV on every plan; other public-domain versions on Growth and Ministry
  const plans = await prisma.plan.findMany();
  const versions = await prisma.bibleVersion.findMany({ where: { code: { in: Object.keys(KNOWN_RIGHTS) } } });
  if ((await prisma.planBibleVersion.count()) === 0) {
    const rows = versions.flatMap((v) => plans.filter((p) => v.code === 'KJV' || p.code !== 'STARTER').map((p) => ({ planId: p.id, bibleVersionId: v.id })));
    await prisma.planBibleVersion.createMany({ data: rows, skipDuplicates: true });
  }

  for (const l of LANGUAGES) {
    await prisma.languageSupport.upsert({ where: { code: l.code }, create: { ...l, testStatus: 'not-run' }, update: {} });
  }

  // legal pages start as DRAFTS: they contain owner placeholders ([DATE], [DAYS]…) and must be reviewed and published by a Super Admin
  for (const [type, file] of [
    ['PRIVACY', 'privacy.md'],
    ['TERMS', 'terms.md'],
    ['REFUND', 'refund.md'],
  ] as const) {
    const { title, body } = legalBody(file);
    const doc = await prisma.legalDocument.upsert({ where: { type }, create: { type, title }, update: {} });
    if ((await prisma.legalVersion.count({ where: { documentId: doc.id } })) === 0) {
      await prisma.legalVersion.create({ data: { documentId: doc.id, version: 1, body, state: 'DRAFT', effectiveDate: new Date(), askToAccept: type === 'TERMS' } });
    }
  }

  await prisma.landingSeo.upsert({
    where: { id: 'default' },
    create: { id: 'default', title: 'VerseFloo: Bible verses and worship lyrics on your church screen', description: 'VerseFloo listens during your service and puts Bible scriptures and worship lyrics on the screen automatically.', canonical: 'https://versefloo.com' },
    update: {},
  });

  console.log('Seed complete: 3 plans (no prices), settings, thresholds, 6 Bible rights records (not imported), 8 languages, 3 legal drafts, landing SEO.');
  if (process.env.SEED_DEMO === 'true') console.log('SEED_DEMO=true: no demo data is created by design. Use the test suites or the app itself to create accounts.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
