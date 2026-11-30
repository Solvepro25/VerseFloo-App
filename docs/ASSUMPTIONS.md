# Assumptions and decisions

Each entry gives the decision, the reason, and where it shows up in the code. The rule for all of them was: take the option closest to the design source, and add as little as possible.

## Source and screen assignment

| # | Topic | Decision |
|---|---|---|
| A1 | Screen assignment | `scripts/audit.py` checks `scripts/assignment.json` against `design/screens.json`. All 90 screen names match the prompt's index list, so nothing needed reassigning. Screen 12 is named "Set up, first launch" in the source rather than "Set up, desktop"; it is the desktop variant (1280×797). |
| A2 | Extra source quirk | Besides `sc-camel-view-box`, the bundle wraps 28 selects in `<sc-raw-select>`. `scripts/extract.py` unwraps these into real `<select>` elements. |
| A3 | Fonts | Every screen embeds the same four Plus Jakarta Sans subsets (variable 400–700) under new UUIDs. Extraction dedupes them by content hash. The apps self-host the latin, latin-ext and vietnamese subset files themselves via `next/font/local` (`packages/tokens/src/font.ts`). They are stacked in `--font-sans` so Yoruba and Vietnamese glyphs resolve exactly as the source's `unicode-range` split does. `next/font/google` was dropped because it needs network access at build time. |
| A4 | Audience screen ratio | The prompt says 16:10, but the design's audience screens are 1280×720 (16:9). The design wins (`screens.json` wins on conflicts), so the projector view is a letterboxed 16:9 canvas scaled with container-query units. |
| A5 | Projector URL | The design's audience link reads `app.versefloo.com/present/K7F2-93QA`. That is the real projector route: `/present/[code]`. The prompt's `/audience/[mode]` also exists: it starts in the given mode (with design sample content in demo mode) and then follows the console. |
| A6 | Payment reference prefix | `WA-…` references (from WordAlive) are rebranded `VF-…`. |

## Layout and responsiveness

| # | Topic | Decision |
|---|---|---|
| L1 | Breakpoints | Phone < 700 px ≤ tablet < 1100 px ≤ desktop. Each source layout is reproduced at its own width (390 / 820 / 1280), with fluid behaviour in between. Admin uses 1000 px (sidebar or drawer) and 1240 px (side-by-side tables and detail panels). |
| L2 | App has no phone design | Below 700 px the tablet layout is kept, the 76 px rail becomes a bottom tab bar (five items with short labels), and page padding drops to 16 px. Wide tables scroll inside their card. |
| L3 | Admin has no tablet or phone design | Below 1000 px the navy sidebar becomes an off-canvas drawer under a 56 px navy top bar. Below 1240 px, two-column layouts stack. Tables scroll inside their own container. |
| L4 | Fixed heights | Mockup heights became `min-height` at each breakpoint, so pages match at the design width but grow when content does. |
| L5 | Hero visual | The overlapping scripture/lyric cards are positioned in percentages of each breakpoint's canvas (342×300, 700×380, 540×440). That way they scale instead of overflowing at 360 px. |
| L6 | Landing mobile menu | The design shows the menu button but not the open menu. The open menu is a dropdown panel under the header listing the same section links plus "Sign in", in the design's own styles. |
| L7 | Breakpoint-specific copy | Where desktop and tablet use different copy for the same element (e.g. "Enter a 6-digit code, once, on this device." vs "A 6-digit code, once.", "Clear screen" vs "Clear"), both are kept and switched by breakpoint. |

## Behaviour

| # | Topic | Decision |
|---|---|---|
| B1 | State-showcase screens | Payment result (7/10), account states (19/33), microphone first run (39/54), switch not available (22/26) and warnings (46/58) each show mutually exclusive states side by side. In the product only the live state is shown. `?states=all` renders every state exactly as the design board does; tests and visual comparison use it. |
| B2 | Trial variants | "Live console during the trial" (48/59) and "Bible versions during the trial" (50/60) are the same routes as 0/1 and 14/15, driven by `subscription.status`. In demo mode, `?demo=trialing` (also `active`, `trial-ended`, `grace`, `expired`, `paused`) switches the mock subscription for the tab session. |
| B3 | Console starts idle | The design shows the console mid-service ("Listening", 00:42:18). The live console starts idle ("Tap to start" / "Not listening"), because the microphone may only open after a user gesture and the privacy copy promises "listens only after you tap Speak now". This is the main visual difference on screens 0/1/48/59. |
| B4 | Audience connected pill | The pill reflects real presence: each projector view sends a `presence` message every 3 s. With no projector open it reads "Audience screen not open" / "Audience not open" (neutral pill). |
| B5 | Trial flow | Landing "Start free trial" goes to `/setup` (design 12: "Step 1 of 2"), then `/confirm-email` ("Step 2 of 2"). "Sign in" goes to `/sign-in`. Plan CTAs pass `?plan=`. |
| B6 | Delete-data code | Screen 30 says "Enter the code we sent to …", so the deletion code is emailed once when `/settings/data` opens. A confirmation dialog follows the code and checkbox. |
| B7 | Consent checkboxes | The mockups show consent pre-ticked (set up, terms update, delete data). Consent is never pre-ticked in the build; users must tick it themselves. |
| B8 | Navigation the design does not show | History, billing and My songs had no link in any screen. Minimal text links were added: "My songs" in the library header, and "Billing and receipts" / "Service history" under the usage plans. Sidebar highlight follows the design (history and terms-update highlight "Live console", billing highlights "Usage and plan"). |
| B9 | Annual prices | The design shows only monthly prices. The Annual toggle shows the annual price from config (flagged `[YOUR PRICE]` until set) with "per year". |
| B10 | Contact form in demo mode | Sending a message is never faked. Without an API it shows "Not connected to backend". The success state appears only with a real API. |
| B11 | Verse text in demo mode | Previous/next verse needs verse text. The mock holds a few public-domain KJV verses (John 3:15–17, Psalm 23:1–2, Romans 8:28–29). Other versions show the KJV wording and are labelled "Demo text: not verified". |
| B12 | Admin "All songs" tab | The design has the tab but no screen for it. It shows a short note pointing to the review queue and takedown requests. |
| B13 | Admin role matrix | Permissions follow the matrix on screen 66. Support Admins also see System health. Where a role lacks a permission, nav items are hidden, actions are disabled, and direct URLs show a no-access card. The API must enforce the same rules (see BACKEND.md). |
| B14 | Admin demo role | In demo mode the admin runs as a Super Admin. `?role=support` (sticky for the tab) or `NEXT_PUBLIC_DEMO_ROLE=support` previews the Support Admin view. |
| B15 | Admin date-range buttons | "Last 30 days" and "All statuses" are styled buttons in the design. They are implemented as selects with the same look. |
| B16 | QR codes | The design has a "QR code" placeholder box. Real QR codes are drawn with the `qrcode` package (audience link, authenticator setup). |

## Known visual deviations (justified)

| Screen(s) | Difference | Why |
|---|---|---|
| 77 Homepage mobile | Implementation is ~57 px taller | In the source, the hero content (~864 px) overflows its fixed 840 px section, and the next section overlaps it. Our sections grow with content (L4). |
| 0/1/48/59 Live console | Idle state, live session clock, "Wednesday service" | B3, B4. |
| 14/15, 50/60 Bible versions (and during the trial) | Rights column shows real pills | The source swaps `style` and text on these pills (`<span class="p" style="Public domain">background:#DDF0E8…</span>`), so the mockup renders CSS as text. We render the intended green / blue pill. |
| 12/2 Set up, 18/24 Sign in, 43 Admin login | Empty form fields | The mockups show filled demo values. Real forms start empty. |
| 7/10, 19/33, 22/26, 39/54, 46/58 | Only in `?states=all` do they match the board exactly | B1. |
| 4/36 Plan and payment | "Price not available yet" instead of a price; "Continue to secure payment" instead of "Pay with Google Pay" | Master prompt §6 (no hardcoded price) and §11 (no fake Google Pay UI). See DECISIONS D8, D10. |
| All app pages in demo mode | Small "Demo data · not connected to backend" pill bottom-left | Hidden from visual comparison and on projector views. |

## Tooling (Windows)

| # | Topic | Decision |
|---|---|---|
| T1 | Drive-letter casing | Running `next build` from a shell whose cwd has a lower-case drive letter (`c:\…`, common in some editor terminals) makes webpack load Next's client modules twice. Every page then throws "invariant expected layout router to be mounted". Build from a cwd with an upper-case drive letter (`C:\…`, or `cd /c/...` in Git Bash). `next.config.ts` normalises `outputFileTracingRoot` too. See TESTING.md. |
