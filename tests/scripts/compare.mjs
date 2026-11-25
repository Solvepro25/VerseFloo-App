// Visual comparison: implementation vs extracted original at the screen's native width.
//   node scripts/compare.mjs <baseUrl> <route> <screenIndex> [<route> <screenIndex> ...]
// Writes tests/compare/<index>-{actual,diff,side}.png and prints the mismatch ratio.
import { chromium } from '@playwright/test';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const screens = JSON.parse(readFileSync(path.join(root, 'design/screens.json'), 'utf8'));
const [baseUrl, ...pairs] = process.argv.slice(2);
const out = path.join(root, 'tests/compare');
mkdirSync(out, { recursive: true });

function crop(png, w, h) {
  const o = new PNG({ width: w, height: h });
  PNG.bitblt(png, o, 0, 0, w, h, 0, 0);
  return o;
}

export async function compareOne(browser, route, index, opts = {}) {
  const s = screens[index];
  const name = `${String(index).padStart(2, '0')}-${s.slug}`;
  const ref = PNG.sync.read(readFileSync(path.join(root, 'tests/reference', `${name}.png`)));
  const ctx = await browser.newContext({ viewport: { width: s.width, height: Math.min(s.height, 1200) }, ...(opts.context ?? {}) });
  const page = await ctx.newPage();
  await page.goto(new URL(route, baseUrl).href, { waitUntil: 'load' });
  await page.waitForTimeout(opts.settleMs ?? 1200);
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}' });
  const fullPage = s.height > 1200 || opts.fullPage;
  const buf = await page.screenshot({ fullPage, clip: fullPage ? undefined : { x: 0, y: 0, width: s.width, height: s.height } });
  await ctx.close();
  const act = PNG.sync.read(buf);
  const w = Math.min(ref.width, act.width);
  const h = Math.min(ref.height, act.height);
  const a = crop(ref, w, h);
  const b = crop(act, w, h);
  const diff = new PNG({ width: w, height: h });
  const bad = pixelmatch(a.data, b.data, diff.data, w, h, { threshold: 0.2 });
  writeFileSync(path.join(out, `${name}-actual.png`), buf);
  writeFileSync(path.join(out, `${name}-diff.png`), PNG.sync.write(diff));
  // side by side (reference | actual), cropped to common height, for human review
  const side = new PNG({ width: w * 2 + 8, height: h });
  side.data.fill(255);
  PNG.bitblt(a, side, 0, 0, w, h, 0, 0);
  PNG.bitblt(b, side, 0, 0, w, h, w + 8, 0);
  writeFileSync(path.join(out, `${name}-side.png`), PNG.sync.write(side));
  return { index, name, route, ratio: bad / (w * h), refHeight: ref.height, actHeight: act.height };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const browser = await chromium.launch();
  for (let i = 0; i < pairs.length; i += 2) {
    const r = await compareOne(browser, pairs[i], Number(pairs[i + 1]));
    console.log(`${r.name.padEnd(48)} ${(r.ratio * 100).toFixed(2).padStart(6)}% differ  (height ref ${r.refHeight} / impl ${r.actHeight})`);
  }
  await browser.close();
}
