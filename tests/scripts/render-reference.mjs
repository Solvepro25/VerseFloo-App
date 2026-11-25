// Renders every extracted design screen (design/screens/*.html) at its native size into
// tests/reference/<index>-<slug>.png. These are the "originals" visual comparisons use.
import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = JSON.parse(readFileSync(path.join(root, 'design/screens.json'), 'utf8'));
const only = process.argv.slice(2).map(Number);
const out = path.join(root, 'tests/reference');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
for (const s of screens) {
  if (only.length && !only.includes(s.index)) continue;
  const page = await browser.newPage({ viewport: { width: s.width, height: Math.min(s.height, 1200) } });
  await page.goto(pathToFileURL(path.join(root, 'design', s.file)).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(out, `${String(s.index).padStart(2, '0')}-${s.slug}.png`), fullPage: true });
  await page.close();
  process.stdout.write('.');
}
await browser.close();
console.log(`\nrendered to ${out}`);
