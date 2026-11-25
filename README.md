# VerseFloo

VerseFloo listens during a church service and puts Bible scriptures and worship lyrics on the church screen. This repository holds its three web frontends, built from the original design file:

| App | Path | Dev URL | Production | What it is |
|---|---|---|---|---|
| Landing site | `apps/landing` | http://localhost:3000 | versefloo.com | Marketing pages, pricing, FAQ, contact form, legal pages (SEO, no service worker) |
| Customer app | `apps/app` | http://localhost:3001 | app.versefloo.com | Sign-in, onboarding, live console, audience (projector) screen, library, account. Installable PWA. |
| Admin console | `apps/admin` | http://localhost:3002 | admin.versefloo.com | Staff console (never indexed, no PWA, not linked from the landing site) |

Shared packages:

- `packages/ui`: shared primitives and icons
- `packages/tokens`: design tokens, base CSS and self-hosted fonts
- `packages/config`: brand, support email, cross-app URLs, shared TS/ESLint config
- `packages/api-types`: Zod schemas and the typed API client shared with the backend

Stack: Next.js 15 (App Router), React 19, strict TypeScript, Tailwind CSS 4, React Hook Form + Zod, TanStack Query, Zustand (console state) and Playwright.

## Install

Requirements: Node 20.18+ (22 recommended, see `.nvmrc`), pnpm 10 (`npm i -g pnpm@10` or `corepack enable`) and Python 3.10+ (only for the design scripts).

```bash
pnpm install
cp apps/landing/.env.example apps/landing/.env.local
cp apps/app/.env.example     apps/app/.env.local
cp apps/admin/.env.example   apps/admin/.env.local
```

With `NEXT_PUBLIC_USE_MOCKS=true` (the default in `.env.example`), every app runs on demo data taken from the design. Anything irreversible (payments, code verification, deletion, overrides, every admin write) shows **"Not connected to backend"** instead of pretending to work. Set `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_USE_MOCKS=false` to use the real API (see [docs/BACKEND.md](docs/BACKEND.md)).

## Develop

```bash
pnpm dev               # all three apps
pnpm dev:landing       # or one at a time
pnpm dev:app
pnpm dev:admin
```

Demo switches (mock mode only):

- **App, subscription state:** add `?demo=trialing` (or `active`, `trial-ended`, `grace`, `expired`, `paused`) to any URL. It sticks for the tab.
- **State-showcase screens:** add `?states=all` to show every state side by side, exactly as on the design board (payment result, account states, microphone first run, switch unavailable, warnings).
- **Admin role:** add `?role=support` to preview the Support Admin view.

## Build and test

```bash
pnpm typecheck
pnpm lint
NEXT_PUBLIC_USE_MOCKS=true pnpm build
pnpm test:reference      # render the original design screens (needs design/source/design-bundle.html)
pnpm test                # Playwright: routes, interactions, overflow, a11y, PWA, visual comparison
```

Details: [docs/TESTING.md](docs/TESTING.md). Per-screen results: [docs/REPORT.md](docs/REPORT.md).

> **Windows:** build from a terminal whose working directory starts with an upper-case drive letter (`C:\…`). A lower-case `c:\…` cwd makes webpack load Next's router twice and every page fails to hydrate. See [docs/ASSUMPTIONS.md](docs/ASSUMPTIONS.md) T1.

## Deploy

Each app is an independent Next.js server (`next build && next start`). Deploy them to three hosts or projects, for example three Vercel projects with root directories `apps/landing`, `apps/app` and `apps/admin`, or three containers.

| App | Required env | Notes |
|---|---|---|
| landing | `NEXT_PUBLIC_SITE_URL=https://versefloo.com`, `NEXT_PUBLIC_APP_URL=https://app.versefloo.com`, `NEXT_PUBLIC_API_URL`, owner values from [PLACEHOLDERS.md](docs/PLACEHOLDERS.md) | Static except the contact form. Sitemap, robots and OG image are generated. |
| app | `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_REALTIME_URL`, `SESSION_COOKIE_NAME`, `NEXT_PUBLIC_BUILD_ID` (versions the service worker; defaults to the commit or build time) | Serve over HTTPS (microphone and service worker need a secure context). `/sw.js` is sent with `no-store`. |
| admin | `NEXT_PUBLIC_API_URL`, `ADMIN_SESSION_COOKIE_NAME` | Put behind an IP allow-list or SSO proxy if you can. `X-Robots-Tag: noindex` is always sent. |

The API must set its session cookies on `.versefloo.com` (httpOnly, Secure, SameSite=Lax) and allow the three origins with credentials.

## Design source

The original design (`WordAlive_app_desktop_and_tablet_UI__3_.html`, 16 MB) is not committed. Put it at `design/source/design-bundle.html` and run:

```bash
pnpm extract   # extract.py → design/screens + screens.json, icons.py → icon module, audit.py → docs/AUDIT.generated.md
python scripts/legal.py           # seed legal content (only writes missing files; --force to overwrite)
```

`design/screens/*.html` (one clean HTML file per screen), `design/screens.json` and `design/fonts/` are committed, so the reference renders and visual tests work without the bundle.

## Docs

- [AUDIT.md](docs/AUDIT.md): tokens, component map, interaction list; [AUDIT.generated.md](docs/AUDIT.generated.md): full inventory
- [ASSUMPTIONS.md](docs/ASSUMPTIONS.md): every decision and known deviation
- [PLACEHOLDERS.md](docs/PLACEHOLDERS.md): values the owner must supply
- [BACKEND.md](docs/BACKEND.md): every endpoint (method, path, request, response, errors, auth)
- [TESTING.md](docs/TESTING.md): how verification works
- [REPORT.md](docs/REPORT.md): all 90 screens with route, test status and deviations

## Licence

MIT (see `LICENSE`). Plus Jakarta Sans is under the SIL Open Font License 1.1 (`packages/tokens/fonts/OFL.txt`).
