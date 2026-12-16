# Handoff: Apple-style redesign (Light daylight + auto dark)

## 1. Goal
- Redesign the whole UI of My Music Universe in Apple's design language:
  - The user picked the **Light daylight** theme, plus a matching **dark** theme that follows the device's light/dark setting.
  - The look should be modern, simple and appealing, and not look AI-made.
- Logo: **on hold** until the user picks one. Concepts are on the design canvas https://claude.ai/artifact/VGCtCawb65NmyjoRfT1U55:
  - 1 Globe note, 2 Place note, 3 Planet note;
  - 4 Note orbit, 5 Moon note, 6 Beamed stars, 7 Rocket note, 8 Galaxy clef, 9 Sound planet.
- Every change is tested on the test site (https://preview.music-universe.pages.dev) before it reaches the live site, www.mymusicuniverse.com.

## 2. Current state
- **Branch:** `claude/eloquent-bell-ug4gzz` is 2 commits ahead of `main`:
  - `82bbde6`: blue accent, system font, frosted panels, sentence case;
  - `f018ef3`: Light daylight theme, automatic dark mode, light globe palette and shading.
- **Test site:** both commits are deployed to https://preview.music-universe.pages.dev. To redeploy, run Actions → "Deploy to Cloudflare Pages" → Run workflow on this branch.
- **Live site:** unchanged. No PR has been opened for the redesign.
- **Checks:**
  - build, `oxlint --deny-warnings`, 86 vitest unit tests and 8 Playwright e2e tests all pass;
  - light and dark were checked by screenshot on desktop (1440×900) and phone (390×844).
- **Earlier work, merged and live:**
  - #80 globe only; #81 profile menu; #82 phone hover fix; #83 SEO;
  - #84/#85 artist pages `/artist/<slug>` for 53,051 artists;
  - #86 the monthly sync updates the artist pages.

## 3. Active files
| File | Role |
|---|---|
| `web/src/index.css` | Theme tokens. Light in `:root`, dark in `@media (prefers-color-scheme: dark)`. |
| `web/src/App.css` | All UI styles. Colours use the tokens. |
| `web/src/lib/useColorScheme.ts` | `usePrefersLight()`: a `matchMedia` hook that follows device changes live. |
| `web/src/mapLayers.ts` | `LIGHT_PALETTE` and `DARK_PALETTE`, the `light` option on `createMapLayers`, genre colours ×0.82 in light mode. |
| `web/src/globe.ts` | `GlobeShading` has a new `surface-light` mode: a bright, even surface. |
| `web/src/App.tsx` | Calls `usePrefersLight()`, passes `light` to both `createMapLayers` calls, adds `prefersLight` to the layer memos and to the DeckGL `key`. |
| `web/src/*Panel.tsx` | Hard-coded all-caps labels rewritten in sentence case. |

**Tokens:**
- **Colour variables:**
  - `--bg`, `--surface`, `--text`, `--text-2`, `--text-3`;
  - `--accent` and `--accent-rgb`;
  - `--ink` (black in light, white in dark): lines and overlays, written `rgb(var(--ink) / a)`;
  - `--base` (white in light, `28 28 30` in dark): panels, written `rgb(var(--base) / a)`.
- **Shadows:** written `rgb(0 0 0 / calc(a * var(--shadow-k)))`.

## 4. Changes made
- **Colours:** the mint accent became Apple blue (light `#0071E3`, dark `#0A84FF`).
- **Font:** the system font (SF Pro on Apple devices, Inter on other devices); the Georgia serif headings are gone.
- **Labels:** no forced uppercase; wide letter spacing set to 0.
- **Panels:** the top bar, side panels, menus and phone sheets are frosted glass (`backdrop-filter: blur(24px) saturate(180%)`).
- **Background:** the ambient colour glows are hidden (`.ambient { display: none }`).
- **Colour conversion:** about 438 hard-coded colours in `App.css` were turned into tokens by a script that sorts each colour by lightness:
  - dark colours → `--base`/`--surface`;
  - light colours → `--ink`/`--text*`;
  - strongly coloured accents such as gold were left as they are.
- **Globe:**
  - light mode has a pale ocean `#DDE7F2`, dark labels with a white outline, white dot edges and a dark selection ring;
  - dark mode is neutral black/grey rather than teal.

## 5. What failed and why
- **The first pass only recoloured the buttons.** Swapping the accent colour doesn't re-theme the page. The user asked for the whole UI, which led to the token approach.
- **The first light build still had dark parts.**
  - The conversion script skipped dark rgba colours with a slight tint (e.g. `rgba(14,24,32,…)`). A second pass now converts all dark colours regardless of tint.
  - The globe shader (`GlobeShading` 'surface') darkens the night side, which turned the light globe grey. Fixed with the new `surface-light` mode.
- **TypeScript error** "Cannot find name 'P'": `tasteLayers()` didn't receive the palette. It now takes `P` as a parameter.
- **Playwright couldn't launch** its default headless browser (it isn't installed here). Launch with `executablePath: '/opt/pw-browsers/chromium'`, and run e2e with `PW_CHROMIUM=/opt/pw-browsers/chromium npm run e2e -- --trace off`.
- **Earlier in the session:**
  - CI e2e was flaky on slow runners; fixed with explicit waits and longer timeouts;
  - background merge waits timed out while CI installed Chromium; reran them with a longer timeout;
  - ExitPlanMode refused a plan file that mixed several plans.

## 6. Next steps
1. Get the user's feedback on https://preview.music-universe.pages.dev in both light and dark.
2. Tidy the leftover old accents, e.g. `#c7f5e1` and `#9ce8cf` in `App.css`, and the faint "Explore on MusicBrainz" button in light mode. Check text contrast (4.5:1) on the panels.
3. Retake the welcome tutorial screenshots in `web/src/assets/tutorial/`; they still show the old dark design.
4. Once the user picks a logo, replace `.brand-mark` (top bar), the favicon and the social preview images.
5. Open a PR and **merge only with the user's explicit OK**. After merging:
   - reset the branch to `main` and force-push;
   - watch the "Deploy to Cloudflare Pages" run.
6. Still open from before:
   - the user's choice of colour families for the dots;
   - the parked topic "city information in database".

**Working rules:**
- Small PRs; every merge needs the user's OK.
- Never commit secrets.
- Only run SELECTs on Supabase unless the user approves otherwise.
