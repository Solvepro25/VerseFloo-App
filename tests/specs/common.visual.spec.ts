import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { appOf, settle, test } from '../helpers';
import { screens, WIDTHS } from '../routes';

/**
 * Visual comparison against renders of the extracted original screens (tests/reference,
 * produced by `pnpm test:reference`). Each screen is compared at its native width
 * (1280 / 820 / 390); every route is also captured at all required widths for review.
 * Results go to report/visual/<screen>.json and feed docs/REPORT.md.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const meta = JSON.parse(readFileSync(path.join(root, 'design/screens.json'), 'utf8')) as Array<{ index: number; slug: string; width: number; height: number }>;
const out = path.join(here, '..', 'report', 'visual');
mkdirSync(out, { recursive: true });

/** Screens whose difference is explained in docs/ASSUMPTIONS.md ("Known visual deviations"). */
const TOLERANCE: Record<number, number> = {
  77: 0.12, // mobile hero: source content overflows its fixed 840px section
  0: 0.06, 1: 0.06, 48: 0.06, 59: 0.06, // console starts idle ("Tap to start") instead of mid-service
  14: 0.08, 15: 0.08, 50: 0.09, 60: 0.09, // source rights pills render their CSS as text (design bug)
  12: 0.06, 2: 0.08, // set up form starts empty (design shows filled demo values)
  4: 0.08, 36: 0.08, // no hardcoded prices ("Price not available yet") and no fake Google Pay button (DECISIONS D8, D10)
};
const DEFAULT_TOLERANCE = 0.05;

for (const s of screens) {
  const m = meta[s.screen]!;
  test(`visual ${String(s.screen).padStart(2, '0')} ${s.name}`, async ({ page }, info) => {
    test.skip(appOf(info) !== s.app, 'other app');
    const name = `${String(s.screen).padStart(2, '0')}-${m.slug}`;
    const refPath = path.join(root, 'tests/reference', `${name}.png`);
    test.skip(!existsSync(refPath), 'run `pnpm test:reference` first');
    await page.setViewportSize({ width: m.width, height: Math.min(m.height, 1200) });
    await page.goto(s.path);
    await settle(page, 1200);
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important} [role="note"]{display:none!important}' });
    const full = m.height > 1200;
    const buf = await page.screenshot({ fullPage: full, clip: full ? undefined : { x: 0, y: 0, width: m.width, height: m.height } });
    const ref = PNG.sync.read(readFileSync(refPath));
    const act = PNG.sync.read(buf);
    const w = Math.min(ref.width, act.width);
    const h = Math.min(ref.height, act.height);
    const crop = (p: PNG) => {
      const o = new PNG({ width: w, height: h });
      PNG.bitblt(p, o, 0, 0, w, h, 0, 0);
      return o;
    };
    const diff = new PNG({ width: w, height: h });
    const bad = pixelmatch(crop(ref).data, crop(act).data, diff.data, w, h, { threshold: 0.2 });
    const ratio = bad / (w * h);
    await info.attach(`${name}-actual.png`, { body: buf, contentType: 'image/png' });
    await info.attach(`${name}-diff.png`, { body: PNG.sync.write(diff), contentType: 'image/png' });
    const tol = TOLERANCE[s.screen] ?? DEFAULT_TOLERANCE;
    writeFileSync(path.join(out, `${s.screen}.json`), JSON.stringify({ screen: s.screen, name: s.name, app: s.app, path: s.path, width: m.width, ratio, tolerance: tol, refHeight: ref.height, actHeight: act.height }));
    test.expect(ratio, `${name}: ${(ratio * 100).toFixed(2)}% of pixels differ`).toBeLessThanOrEqual(tol);
  });
}

/** All required widths for each unique route (artifacts for manual review). */
const unique = [...new Map(screens.map((s) => [`${s.app}${s.path}`, s])).values()];
for (const s of unique) {
  test(`widths ${s.app}${s.path}`, async ({ page }, info) => {
    test.skip(appOf(info) !== s.app, 'other app');
    test.skip(!process.env.CAPTURE_WIDTHS, 'set CAPTURE_WIDTHS=1 to capture all widths');
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(s.path);
      await settle(page, 500);
      await info.attach(`${width}.png`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' });
    }
  });
}
