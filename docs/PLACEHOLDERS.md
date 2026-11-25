# Placeholders for the owner

The design contains bracketed placeholders. Each one is listed below with where it appears, how the build resolves it, and what to set. Values still unresolved are shown in the UI exactly as written (e.g. `[SUPPORT PHONE]`), so they are easy to spot before launch.

Brand values live in `packages/config/src/index.ts`. Values marked **env** can be set per deployment in each app's `.env`. Legal copy lives in `apps/landing/content/legal/*.md` and the FAQ in `apps/landing/content/faq.json`; these are content files, not JSX.

| Placeholder | Design screens | Resolved to | How to set it |
|---|---|---|---|
| `[SUPPORT EMAIL]` | landing 75–89 (footer, support, legal pages) | **support@versefloo.com** (`brand.supportEmail`) | Resolved. Change in `packages/config`. |
| `[COMPANY NAME]` | landing 75–89 (footer ©, privacy §1) | Still flagged | **env** `NEXT_PUBLIC_COMPANY_NAME` (landing) |
| `[SUPPORT PHONE]` | 75–77 (Support → "Call us") | Still flagged (shown without a link) | **env** `NEXT_PUBLIC_SUPPORT_PHONE` |
| `[HELP CENTRE LINK]` | 75–77 (Support, footer "Help centre") | Still flagged (no link until set) | **env** `NEXT_PUBLIC_HELP_CENTRE_URL` |
| `[YOUR PRICE]` | 4, 6, 9, 13, 29, 36, 56, 75–77 (Growth and Ministry prices, all annual prices) | Still flagged. Starter monthly is **$29.99** (from the design) | **env** `NEXT_PUBLIC_PRICE_{STARTER,GROWTH,MINISTRY}_{MONTHLY,ANNUAL}` on landing and app. In production the app reads prices from `GET /v1/plans`, edited in admin "Plans and pricing". |
| `[PRICE]` | 44, 55 (admin payment amounts for Growth/Ministry) | Same values as `[YOUR PRICE]` (from config) | As above; real amounts come from the API. |
| `[DATE]` | 78–86 ("Last updated [DATE]") | Still flagged | Edit `updated:` in each `apps/landing/content/legal/*.md`. |
| `[DAYS]` | 81–83 (terms §2 switch interval, §3 grace period) | Still flagged | Edit `content/legal/terms.md`. The design's admin values are 30 days between switches and a 7-day grace period (screen 56); confirm before copying. |
| `[NUMBER]` | 81–83 (terms §2 switches per year) | Still flagged | Edit `content/legal/terms.md` (admin design value: 6). |
| `[REFUND TERMS]` | 81–86 (terms §7, refund §3) | Still flagged | Edit `content/legal/terms.md` and `refund.md`. |
| `[PROVIDER LIST]` | 78–80 (privacy §4) | Still flagged | Edit `content/legal/privacy.md`. The admin AI providers screen (63) names Gemini 3.5 Transcribe Live, Deepgram Nova-3 and Anthropic Claude Sonnet; confirm with your DPAs. |
| `[MODEL ID]` | 63 (admin AI providers) | Demo value in the admin mock | Set in admin "AI providers" (stored by the API). |
| `[YOUR TAG]` | 67 (Search Console verification) | Demo value in the admin mock | Set in admin "Landing SEO". |
| `[YOUR ID]` | 67 (Analytics ID) | Demo value in the admin mock | Set in admin "Landing SEO". |
| `[ID FROM API.BIBLE]` | 71 (Bible source translation ID) | Demo value in the admin mock | Set in admin "Bible source". |
| `[COPYRIGHT NOTICE REQUIRED BY THE LICENCE]` | 71 (attribution text) | Demo value in the admin mock | Set in admin "Bible source", word for word from the licence. |

## Copy the design does not contain (flagged)

| Item | Where | Current value |
|---|---|---|
| FAQ answers 2–6 | `apps/landing/content/faq.json` | `[FAQ ANSWER: …]`. Only the first answer exists in the design. |

## Rebrand

`WordAlive → VerseFloo`, `wordalive.app → versefloo.com`, `app.wordalive.app → app.versefloo.com`, logo letter `W → V`, and sample team emails `@versefloo.com` are applied everywhere. Brand name, domain, support email, phone and help URL come only from `packages/config`. An ESLint rule (`packages/config/eslint.config.mjs`) fails the build if the old brand name appears in a string literal.
