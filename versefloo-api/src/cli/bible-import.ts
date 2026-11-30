/**
 * Controlled Bible import (never runs on startup):
 *   npm run bible:import -- --code KJV --file ./kjv.json [--queue]
 * The file is the JSON export of github.com/jadenzaleski/bible-translations (`bt` CLI, non-flat).
 * Steps: inspect → validate format/metadata/books/chapters/verses → duplicate and versification
 * checks → record attribution and rights → import → report. The translation then waits for admin
 * approval (admin → Bible translations → turn on). Only rights-verified codes are accepted.
 */
import { readFile } from 'node:fs/promises';
import { KNOWN_RIGHTS } from '../domain/bible/import-validation.js';
import { objectKey, storage } from '../integrations/storage/index.js';
import { closeDb, db } from '../lib/db.js';
import { closeRedis } from '../lib/redis.js';
import { enqueue, processorFor } from '../jobs/queue.js';
import '../jobs/processors.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}

async function main() {
  const code = arg('code')?.toUpperCase();
  const file = arg('file');
  if (!code || !file) throw new Error('Usage: npm run bible:import -- --code KJV --file ./kjv.json [--queue]');
  const rights = KNOWN_RIGHTS[code];
  if (!rights) throw new Error(`${code} has no verified rights record; it stays LICENCE_MISSING and cannot be imported.`);
  const buf = await readFile(file);
  const key = objectKey('bible-imports', code, 'json');
  await storage().put(key, buf, 'application/json');
  await db().bibleVersion.upsert({
    where: { code },
    create: { code, name: rights.name, language: 'English', source: 'LOCAL', status: 'IMPORTING', rightsStatus: rights.rights, licenceType: rights.licenceType, licenceDetails: rights.notes, attribution: rights.attribution },
    update: { status: 'IMPORTING' },
  });
  if (process.argv.includes('--queue')) {
    await enqueue('bible-import', { code, storageKey: key }, { jobId: `bible-import-${code}-${Date.now()}` });
    console.log(`Queued import of ${code}. Watch the worker logs and the admin "Bible translations" page.`);
    return;
  }
  const report = await processorFor('bible-import')!({ code, storageKey: key });
  console.log(JSON.stringify(report, null, 2));
  const v = await db().bibleVersion.findUniqueOrThrow({ where: { code } });
  console.log(`\n${code}: status ${v.status}, ${v.verseCount} verses. Approve it in the admin console (Bible translations) to make it live.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
    await closeRedis();
  });
