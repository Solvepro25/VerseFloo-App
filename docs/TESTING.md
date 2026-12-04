# Testing

Everything runs against **production builds** in mock mode (`NEXT_PUBLIC_USE_MOCKS=true`).

```bash
pnpm install
pnpm typecheck && pnpm lint
NEXT_PUBLIC_USE_MOCKS=true pnpm build          # Windows: from a C:\ (upper-case) cwd, see below
pnpm test:reference                             # renders design/screens/*.html → tests/reference/*.png
pnpm test                                       # starts (or reuses) the three servers and runs Playwright
node tests/scripts/report.mjs                   # writes docs/REPORT.md from the run
```

Playwright (1.48.2, Chromium) has one **project per app** (`landing`, `app`, `admin`), each with its own base URL. `playwright.config.ts` starts `next start` on 3000, 3001 and 3002, or reuses servers already running there.

## Suites

| Spec | What it checks | Requirement |
|---|---|---|
| `common.routes.spec.ts` | Visits every route of each app (the 90 screens' routes plus extra routes such as `/offline` and `/present/[code]`). Fails on console errors, hydration warnings, uncaught errors and failed or 4xx/5xx requests. The not-found route must return 404. | 1 |
| `landing.interactions.spec.ts` | Section links scroll; sticky header; mobile menu (open, navigate, Escape); env-driven CTA URLs; footer legal links; Monthly/Annual toggle (click and arrow keys); plan CTAs; FAQ accordion; contact form invalid and valid (shows "Not connected"); legal TOC scroll-spy and mobile select; placeholder and rebrand checks; 404; metadata, sitemap, robots, OG image; no service worker. | 2, 3 |
| `app.interactions.spec.ts` | Sign-in validation; code boxes (advance, paste, invalid code, verification never faked); set up validation and consent; plan selection updates the summary; payment never faked; payment-result states; trial states; console (Show/Dismiss, previous/next verse, version picker, Auto/Manual, clear, stanza select, microphone with a granted permission, waveform and timer); audience sync to a second page and connected status; audience link copy and reset dialog; song search, filter and add; song submit validation; show on screen; Bible version toggle and default; service history; settings save; data deletion (code, checkbox, dialog, never faked); terms acceptance; device switch and emergency switch; billing cancel dialog; bottom tab bar. | 2, 3 |
| `admin.interactions.spec.ts` | Login and TOTP validation, never faked; authenticator QR and recovery codes; recovery validation; role-aware sidebar (Super vs Support) and the no-access page; drawer below 1000px; users search, filter, pagination, detail, CSV download (content checked); every row action behind a confirmation dialog; suspend requires a reason; payments filter; override requires a reason and the Paystack check; audit log filters; song review and takedown dialogs; coverage switches and locked versions; provider test and thresholds; SEO length validation and preview; legal draft, preview and publish rules; team invite validation; support inbox tabs; noindex and no service worker. | 2, 3 |
| `pwa.spec.ts` (app) | Manifest fields and every icon (PNG, any + maskable); iOS standalone meta; service worker registers; cache only holds `vf-*` shell entries (never `/v1`, `/present`, payment routes); offline navigation shows the offline page; a waiting worker shows "A new version is available." and Refresh reloads; `/sw.js` is `no-store` and versioned. | 6 |
| `common.overflow.spec.ts` | Every route at 360, 375, 390, 430, 768, 820, 1024, 1280, 1440 and 1920 px: `documentElement.scrollWidth` must not exceed the viewport. Tables scroll inside their card. | 5 |
| `common.a11y.spec.ts` | axe-core (WCAG 2.0/2.1 A + AA tags) on every route; fails on any **serious** or **critical** violation. | axe |
| `common.visual.spec.ts` | Each of the 90 screens is screenshotted at its native width (1280 / 820 / 390, full page for landing) and compared with the render of the extracted original (`tests/reference`) using pixelmatch. Fails above 5%, or a higher tolerance where a justified deviation applies (listed in the spec and ASSUMPTIONS.md). Writes `tests/report/visual/<screen>.json`. With `CAPTURE_WIDTHS=1` it also captures every route at all 10 widths as attachments for review. | 4 |

The offline test aborts the navigation with `context.route()` in addition to `setOffline()`, because Playwright's offline emulation does not reach requests made by a service worker. `playwright.config.ts` enables `PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS` so routes see those requests.

The microphone test runs with Chromium's fake media device (`--use-fake-device-for-media-stream`), so the live console's start/stop, waveform and session timer are exercised headless.

Side-by-side review images: `node tests/scripts/compare.mjs <baseUrl> <route> <screen> …` writes `tests/compare/<screen>-{actual,diff,side}.png`.

## Mock mode

The suites prove that mocks never fake irreversible results. Every payment, verification, deletion, override and admin write is expected to show "Not connected to backend". The contact form success state and real payment confirmation require `NEXT_PUBLIC_API_URL`. Point it at a staging API, or at a stub that implements BACKEND.md, to exercise them.

## Lighthouse

Run Lighthouse against the production servers:

```bash
npx lighthouse@12 http://localhost:3000/ --only-categories=seo,performance,accessibility --chrome-flags="--headless" --output=html --output-path=tests/report/lighthouse-landing.html
npx lighthouse@12 http://localhost:3001/console --only-categories=pwa,best-practices --chrome-flags="--headless" --output=html --output-path=tests/report/lighthouse-app.html
```

**Last measured** (Lighthouse 12.2.1, default mobile profile with 4× CPU throttling, local production server on the development machine), landing `/`: **Performance 78 · Accessibility 100 · Best practices 100 · SEO 100**. LCP 2.6 s, TBT 760 ms, CLS 0. The homepage ships 141 kB of first-load JS; most of the blocking time is the shared React/Next runtime. Further gains would come from deferring hydration of the contact form, which is below the fold.

Lighthouse 12 removed the PWA category. The PWA checks it used to make (manifest, icons, service worker, offline response, theme colour, iOS meta) are covered by `pwa.spec.ts`.

## Windows note

Build from a working directory whose drive letter is upper case (`C:\…`). With a lower-case `c:\…` cwd, webpack resolves Next's client modules under two paths and every page fails with "invariant expected layout router to be mounted". `common.routes.spec.ts` catches this, because the error is logged to the console. In Git Bash, `cd /c/...` gives an upper-case drive.

## OBS plugin

Commands and requirements are in `versefloo-obs-plugin/README.md`; results are in `VERIFICATION.md`.

| Suite | What it covers | Where |
|---|---|---|
| Unit (Catch2, CTest) | Ordering rules, parsing, queues, subscriptions, audio conversion, WebSocket framing, reconnect timing; network, sign-in, songs and the update check against `tests/mock_server.py`; the dock, its controller and text drawing with real Qt widgets. Run normally and with AddressSanitizer (`scripts\test-windows.cmd asan`); CI adds Linux with AddressSanitizer and UBSan | `versefloo-obs-plugin/tests/test_*.cpp` |
| Load test | OBS starts and closes cleanly with the plugin, adds no leaks, and saves only the audio source choice; compared against a run without the plugin | `scripts/smoke_test_obs.py` |
| Plugin and real API | Sign-in, joining, commands both ways, token renewal, restart, revocation, with no tokens in logs | `tests/e2e_api.mjs` |
| Inside OBS (Windows, portable OBS, real API) | Dock (`e2e_obs.mjs`), the three sources and their pictures (`e2e_sources.mjs`), listening from an OBS audio source (`e2e_audio.mjs`), and the addendum's sync scenarios with the web console (`e2e_sync.mjs`). They use Windows UI Automation and a Lua script inside OBS, never the mouse or keyboard | `versefloo-obs-plugin/tests/e2e_*.mjs` |
| API | Device authorization, tokens, the seven sync scenarios with a scripted OBS client, publisher rules, entitlement, usage, admin roles | `versefloo-api/tests/**/obs-*.test.ts` |
| Browser | `/integrations/obs` in the customer app, the admin OBS section and the public OBS page | `tests/specs/*.obs.spec.ts` |

New tests are checked by breaking the code on purpose, one change at a time, and confirming a test fails (see `VERIFICATION.md` for counts).

The end-to-end tests need a test database prepared with `npx prisma migrate deploy`, `npx tsx prisma/seed.ts` and `npx tsx tests/e2e-seed.ts` (KJV and WEB test verses and an approved public-domain hymn). Point the API's own Vitest run at a different database, so it does not change what the end-to-end tests expect.
