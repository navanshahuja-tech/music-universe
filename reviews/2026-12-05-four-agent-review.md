# My Music Universe: four-agent review

_5 December 2026 · reviewed at `main` 6cd6998 (after PR #27)_

**Panel**
- **Product Director:** users and the PRD.
- **Senior QA Lead:** bugs and risks.
- **Senior Development Manager:** code and engineering practice.
- **Owner stand-in:** your priorities and constraints, with the final say.

**Method**
- **Round 1:** each panellist reviewed on their own. The site ran as a local production build in Chromium (desktop 1440×900, phone 390×844, plus a 320 px phone and landscape). All outside services were mocked, and the code was read directly.
- **Round 2:** each panellist read the other three reviews, confirmed or refuted their claims, and re-ranked. The owner stand-in ruled last.
- **Final check:** I rechecked every High item against the code myself.

**Limits**
- The cloud sandbox can't reach the live site, Supabase, Wikipedia, iTunes or setlist.fm, so all data was mocked.
- WebKit (Safari) isn't available, so iPhone-specific items are marked **unconfirmed (WebKit)** and need a check on your iPhone.

---

## 1. Summary

**Verdict:** the core loop works and looks polished: search, then the artist panel (bio, previews, similar artists, Live), then the next artist. The Live tab is the strongest feature. Every Live state, retry, deep links, back/forward, the filters accordion, blocked storage and the phone peek after PR #26 passed testing.

What lets the site down:
1. **Two audio and search race bugs**, both confirmed.
2. **Leftover "control room" clutter and a test artist on the map.** These are the first things a friend or portfolio viewer sees.
3. **Analytics that can't yet measure the PRD's success metrics.**
4. **No automated tests or PR checks.**

**Top 5 (agreed by the panel):**
1. **Stop runaway audio:** a Live ▶ preview keeps playing after the panel closes, with no way to stop it, or plays for the wrong artist. Also fix the search Enter race.
2. **Declutter the artist panel and remove the test artist from the map**, so the site is fit for a portfolio.
3. **Add a safety net:** a CI check on PRs plus unit tests for the data logic, and fix the Live data edge cases.
4. **Protect favourites:** today a map rebuild silently deletes users' favourites.
5. **Fix measurement before Release 3:** count returning visitors, stop reloads from counting as shared-link opens, and add the missing events.

---

## 2. Issues found (bugs), ranked

| # | Issue | Severity | Status | Evidence | Fix |
|---|---|---|---|---|---|
| 1 | **A Live-tab ▶ preview starts after the panel is closed** (no control left to stop it), **or after switching artist** (an Opeth song plays labelled as the new artist) | **High** | Confirmed (QA repro and code) | `web/src/LivePanel.tsx:157-168`: `playSong` awaits the iTunes lookup, then calls `togglePlay` without checking the panel is still open | An `AbortController` aborted on unmount; pass its signal to `fetchSongPreview` (it already takes one); play only if not aborted |
| 2 | **Pressing Enter in search opens the previous query's artist.** With "Opeth" showing, typing "Metallica" and pressing Enter at once opened Opeth | Medium | Confirmed (QA repro and code) | `App.tsx:1851-1856` uses `displayedResults[0]`, which is not tied to its query | Store `{query, results}` and use them only when the query matches; otherwise fall back to the local index |
| 3 | **A map rebuild deletes users' favourites silently** | **High** (data loss) | Confirmed (code) | `favourites.band_id … ON DELETE CASCADE` (`supabase/migrations/20261204000000_create_favourites.sql:5`), and `upload_to_supabase.py:61` deletes stale bands by default | Skip bands that appear in `favourites` when deleting stale rows, or change the FK to `RESTRICT` and report it. Must land before the test-artist clean-up (item 1 in section 3) |
| 4 | **Long artist names squeeze out the track title in the music bar.** At 320 px "King Gizzard…" leaves the title as "K…"; very long names run off the panel. 506 artists have names over 30 characters | Medium | Confirmed | `App.css:1975`: `.music-bar-title span { flex: none }` | `flex: 0 1 auto; min-width: 0; max-width: 45%; text-overflow: ellipsis` |
| 5 | **Landscape phones (≥768 px wide) get the desktop layout.** At 844×390 the panel's scrolling area is 47 px tall | Medium | Confirmed (Chromium) | `web/src/lib/useIsMobile.ts:4`, `(max-width: 767px)` | Also treat `(max-height: 500px) and (pointer: coarse)` as mobile. The owner deferred this to Release 4 |
| 6 | **The first ▶ tap on iPhone may do nothing,** because `play()` runs after a network wait and iOS drops the gesture | Medium | Unconfirmed (WebKit) | `usePreviewPlayer.ts:90-95`, `LivePanel.tsx:167` | Unlock the shared `<audio>` on the tap itself, then swap the source. Check on a real iPhone |
| 7 | **Live data edge cases in the Pages Function** | Low | Confirmed (node test on copies) | `web/functions/api/live/[mbid].ts:59-67`, `_lib/setlists.ts:68,78` | Three cases, fixes below |
| 8 | **Upcoming (future) shows appear under "Recent concerts"** with "setlist not yet added" | Low | Confirmed in code | `setlists.ts:108` | Split into an **"Upcoming shows"** section. The owner accepted this as a feature |
| 9 | **A metadata error shows raw Supabase text** ("Cannot coerce the result…"), loses the bio and offers no Retry | Low | Confirmed | `App.tsx:2477` | A friendly line plus Retry; log the raw error only |
| 10 | **An unknown, invalid or uppercase `?artist=` is dropped silently,** and a first-time visitor also skips the welcome guide | Low | Confirmed | `App.tsx:598`, `applyUrl` at `App.tsx:1569` | Lower-case the id; if it's unknown, show "That artist isn't on the map" and the guide |
| 11 | **The Live tab briefly shows "unavailable" while it is actually reloading** (after a previous error) | Low | Confirmed | `web/src/lib/useLiveData.ts:96` | Clear `failed` when a new load starts |
| 12 | **A long unbroken word in a bio is clipped sideways** | Low | Confirmed (synthetic data) | `.artist-bio-text`, `App.css:2809` | `overflow-wrap: anywhere` |
| 13 | **Accessibility gaps** | Low | Confirmed | `AboutPanel.tsx`, `web/index.html:7` | Details below |
| 14 | **The privacy page date is in the future** ("Last updated 6 December 2026") | Low | Confirmed | `web/public/privacy.html:86` | Fix the date |
| 15 | **The About panel still explains the hidden "Fame height" switch** | Low | Confirmed | `AboutPanel.tsx:109` | Remove the sentence |

Item 7, the Live data edge cases:
- If setlist.fm rate-limits page 2, the smaller one-page result is cached as fresh for 24 hours.
- A malformed song name turns the whole response into a 503.
- A date like `00-00-2026` shows as "Invalid Date".
- Fix: shorter freshness for partial results, plus type and range guards.

Item 13, the accessibility gaps:
- the About and Welcome dialogs don't keep keyboard focus inside them or return it on close;
- Esc doesn't close the artist panel;
- the closed phone filter sheet can still be reached with Tab;
- `maximum-scale=1.0` blocks pinch-zoom on Android;
- some 7–9 px text has low contrast.

Fix: `inert` on the closed sheet, a focus trap, an Esc handler, and removing `maximum-scale`.

**Checked and refuted in round 2:**
- **Retry getting a browser-cached 503:** Chromium re-fetched. Sending `no-store` on errors is still worth doing.
- **The music bar covering the Filters button on phones:** the bar is hidden on purpose while an artist is open.

---

## 3. UX and product changes

| # | Change | Why | Raised by | Owner's ruling |
|---|---|---|---|---|
| 1 | **Remove the "MusicBrainz Test Artist" dot** (genre "special purpose artist"), plus labels, "Various Artists" and similar, in the pipeline | It's a labelled dot on the default map; a portfolio viewer spots it in seconds. Confirmed in `web/public/map_points.json` | Owner, Product | **Accepted**, after the favourites fix |
| 2 | **Declutter the artist panel.** Remove "CURRENTLY TUNED TO" (`App.tsx:2334`), the headphones icon, the tag count, "ITUNES · 30S" (`MusicPlayer.tsx:32`), "BY SOUND TAGS" (`App.tsx:2511`), the bare "1.5K / 60" numbers on similar artists and in search, and "POSITION IN THE ATLAS" coordinates (`App.tsx:2556`). Show the fame word ("Cult", "Underground") instead of bare numbers | Same kind of clutter as what you already removed. On phones the expanded header takes ~40% of the sheet | Owner, Product | **Accepted** (top UX item) |
| 3 | **Small fixes** | Each makes the site look careless or repeat itself | Owner, QA | **Accepted** (bundled with #2) |
| 4 | **Explain sign-in before the star redirects to Google.** Today a signed-out tap jumps straight to a Google screen naming `…supabase.co`. Also, `favourite_added` fires before sign-in finishes (`App.tsx:432`) | Release 3a is built on signed-in favourites, so every taste-centre user would hit this | Product, Owner | **Accepted as High.** No paid auth domain |
| 5 | **Welcome people who arrive by shared link.** On a first visit through `?artist=`, the guide is skipped and there's no heading, so a friend doesn't know what the site is. On phones they only see the peek | It serves the PRD's Sharer job; PR #15 removed the only visible explanation | Product | **Accepted, small:** a dismissible one-liner, and phones open the expanded sheet |
| 6 | **Link preview tags** (`og:title`, `og:description`, `og:image`) | Shared links show a blank card in WhatsApp and iMessage | Product | **Accepted (site-wide, static).** Per-artist cards deferred |
| 7 | **"Upcoming shows" in the Live tab** | Concert-goers want it; the data is already fetched | Product, QA | **Accepted** |
| 8 | **Map labels overlap** ("Ludwig van Beethoven" over "Bob Dylan"), worst on phones | Looks broken rather than dense | Owner, QA | **Deferred to Release 4** |
| 9 | Recently viewed (a PRD Must) and Surprise me | Cheap ways to raise artists per visit and return visits | Product | **Deferred to Release 4** |
| 10 | A phone-peek teaser ("Bio · Live · Similar ▲") so users know there's more below | The bio and Live tab are one hidden swipe away | Product | Not ruled on; can fold into #2 if it stays simple |
| 11 | Raise Wikipedia bio coverage (53% against the PRD's 90%) | A PRD metric | Product | **Deferred.** A wrong-article bio is worse than the honest fallback |
| 12 | Desktop filter column open on load (~280 px) | Calmer first view | Owner | Test first, then decide |

Item 3, the small fixes:
- the About panel's "Fame height" text;
- the privacy date;
- clearing the search box when the panel closes;
- the Live show count shown twice (badge and heading).

### Measurement (PRD success metrics)

| PRD metric | Measurable today? |
|---|---|
| Artists opened per visit | Roughly only, with no baseline |
| **Returning visitors within 7 days** | **No.** Cloudflare Web Analytics doesn't report returning visitors, and `events` has no visit id |
| Live tab opened ≥25% | Yes (`live_tab_opened`) |
| Taste centre created ≥10% | Not built; the event isn't allowed by the database yet |
| **Share links opened** | **Inflated.** `deep_link_opened` fires on every reload or bookmark of a `?artist=` URL (confirmed, `App.tsx:1580`) |
| Map first-load guardrail | **No** |

Fix, in one small PR:
- a `visit_started {returning, days_since_last}` event, with no id stored;
- `&ref=share` on links made by the Share button, so a true share landing is recorded;
- `search_used`, `preview_played`, `similar_clicked` and `map_ready {ms}` events;
- recording `favourite_added` only after the save;
- one privacy-page line.

The owner accepted this as a must before Release 3a, because otherwise 3a can't be judged.

---

## 4. Code-quality improvements

**What's done well:**
- careful comments;
- 0 lint warnings and clean TypeScript;
- least-privilege RLS and grants;
- the setlist.fm key kept on the server, with a stale-cache fallback;
- race guards in most async code;
- content-hashed data files.

| # | Finding | Severity | Principle | Suggested fix |
|---|---|---|---|---|
| D1 | **`App.tsx` is a "god component":** 2,180 lines in `App()`, with 44 `useState`, 16 `useEffect`, 20 `useMemo` and 16 `useCallback`; the artist panel alone is ~290 lines of JSX | High → **Medium** after discussion | Single responsibility, testability | Extract one piece per PR when a feature touches it. Start with `<ArtistPanel>` inside Release 3a. No rewrite (owner ruling) |
| D2 | **No tests and no PR checks.** CI only builds and deploys on `main`; lint never runs in CI | High | Testability | `ci.yml` on pull requests (lint and build), and Vitest for `setlists.ts`, bio trimming and search matching |
| D5 | **Anyone can insert into `events` with no limit.** The anon key is public, and filling the 500 MB free tier would make the database read-only and break favourites | Medium | Security, least privilege | Owner **deferred** it (hobby scale). Check the table size monthly; if needed, a throttle that skips rather than errors |
| D6 | **The setlist.fm daily quota (1,440) can be burned** by a script sending random artist ids | Medium | Resilience | **Owner action:** add Cloudflare's free rate-limit rule on `/api/live/*`. Send `no-store` on error responses |
| D8 | **TypeScript strictness is implicit and the Supabase client is untyped,** so `data` is `any` and unchecked casts slip through | Medium | Type safety | Set `"strict": true` explicitly; generate Supabase types later |
| D3 | **Hovering re-renders the whole app and rebuilds the map layers on every pointer move;** a playing preview re-renders ~4×/s | Medium | Separation of concerns | **Profile first** (owner rejected optimising blind). Fixed naturally by extracting the hover box and music-bar progress |
| D9–D11 | Duplicated types and name-normalising logic (3 copies); camera moves driven by effects; `App.css` is 3,329 lines in chronological order, with 186 literal colours; Tailwind installed but unused | Low | DRY, KISS | Clean up only when the code is touched anyway |
| D12 | `map_points.json` is 11.2 MB (3.9 MB gzipped) and cached for only 1 day although its URL changes per version; no security headers | Low | Performance | `immutable` long caching for hashed files; a basic CSP and Referrer-Policy |
| D13 | `.env.example` is git-ignored, so the README setup step fails on a fresh clone; legacy scripts (`fetch_data.py`, `process_map.py`) still in the repo | Low | Hygiene | Track `.env.example`; remove dead files |

---

## 5. Where the panel disagreed, and how the owner ruled

| Topic | Positions | Owner's ruling |
|---|---|---|
| What comes before Release 3a | Product: measurement first, plus Recently viewed and Surprise me before 3a. Owner (round 1): clean-up, then 3a | **Measurement first** (accepted); **Recently viewed and Surprise me to Release 4**, so 3a stays small |
| Safety net before Release 3 | Dev: CI, Vitest and a Playwright smoke test first. Owner: no clean-up sprint | **Accepted, trimmed:** CI on PRs plus Vitest for the data logic (~1 day); the smoke test ships with 3a |
| Refactoring `App.tsx` | Dev: 12 extraction PRs. QA and Product: Medium, not urgent | **Only `<ArtistPanel>`, inside 3a.** No standalone refactor or rewrite |
| Throttling `events` | Dev: trigger plus retention now. Product: skip, don't error | **Deferred;** monthly size check |
| Sign-in notice | Owner: Low. Product and QA: High, because 3a depends on it | **Raised to High** |
| Landscape phones | QA: Medium. Dev: changes every landscape layout | **Deferred to Release 4** |
| Map label overlap | Owner (round 1): top 5 | **Owner conceded:** Release 4 |
| Bio coverage | Product: a PRD metric | **Deferred:** accuracy over coverage |
| Performance (D3) | Dev: Medium, unmeasured | **Rejected until profiled** |

**Rejected outright by the owner:**
- an `App.tsx` rewrite or clean-up sprint before 3a;
- broad UI test coverage;
- anything paid (Supabase Pro, a custom auth domain), ads or donations;
- an `events` cap that raises errors.

---

## 6. Suggested next steps (small PRs, in order)

| # | PR | Covers | Size | Database migration | Check on your iPhone |
|---|---|---|---|---|---|
| 1 | Stop runaway audio and the stale search Enter | Bugs #1, #2, #6 | S | No | **Yes** (first ▶ tap) |
| 2 | Declutter the artist panel and quick fixes | UX #2, #3; bugs #4, #12, #14, #15 | S | No | **Yes** (with the PR #26 music bar) |
| 3 | Safety net and Live data fixes | D2 (CI and Vitest), bugs #7, #8 (Upcoming shows), `no-store` on errors | S–M | No | No |
| 4 | Keep favourites when the map is rebuilt | Bug #3 | S | **Yes** | No |
| 5 | Drop test and special-purpose artists from the map | UX #1 (after PR 4) | S–M; data re-upload from your Mac | No | No |
| 6 | Measurement baseline | Section 3, Measurement | S | **Yes** (events list) | No |
| 7 | Sign-in notice, shared-link welcome, link previews | UX #4, #5, #6 | S | No | **Yes** (WhatsApp preview) |
| 8 | Release 3a: taste centre | The agreed plan, `<ArtistPanel>` extraction, one Playwright smoke test | L | **Yes** | **Yes** |

**For you, outside the PRs:**
- add the free Cloudflare rate-limit rule for `/api/live/*`;
- test PRs 1, 2 and 7 on your iPhone.

**Release 4 afterwards:**
- Recently viewed, Surprise me;
- label overlap, landscape phones;
- per-artist share cards;
- accessibility (bug #13);
- bio coverage.

---

_Working files (scripts, screenshots, and each panellist's round 1 and round 2 write-ups) are in `/tmp/claude-0/s/906296064110/scratchpad/review/`. The Opeth tour data in screenshots was mocked._
