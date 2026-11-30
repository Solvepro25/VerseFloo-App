/** Write the OpenAPI 3.1 document to openapi.json (used to generate the frontends' typed client). */
import { writeFile } from 'node:fs/promises';
import { buildApp } from '../app.js';
import { closeDb } from '../lib/db.js';
import { closeRedis } from '../lib/redis.js';

const app = await buildApp();
await app.ready();
const doc = app.swagger();
const out = process.argv[2] ?? 'openapi.json';
await writeFile(out, JSON.stringify(doc, null, 2));
const paths = Object.keys((doc as { paths?: Record<string, unknown> }).paths ?? {});
console.log(`Wrote ${out}: ${paths.length} paths`);
await app.close();
await closeDb();
await closeRedis();
