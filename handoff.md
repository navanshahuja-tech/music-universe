# Handoff — My Music Universe

_Last updated: 2026-12-04_

## 1. Goal

My Music Universe (renamed from "Music Universe" in PR #13) is an interactive map of artists. Every dot is an artist, and artists with a similar sound sit close together. The front end lives in `web/` (React 19, Vite 8, TypeScript, deck.gl 9, Tailwind, lucide-react). Data and sign-in run on **Supabase** (project `bgampwegdzazptfejnle`). The site is hosted on **Cloudflare Pages** (project `music-universe`).

- **Live at https://www.mymusicuniverse.com.** The bare `mymusicuniverse.com` 301-redirects to `www`. https://music-universe.pages.dev still works.

Rounds of work so far:
1. **First-time visitors** (PR #1): a welcome guide and a cleaner brand.
2. **Desktop hover feedback** (PR #3, simplified in PR #13): hovering a dot shows a ring and a small box with the artist's name, just above and right of the pointer.
3. **Auto-deploy** (PRs #2 and #5): every push to `main` that touches `web/` deploys to Cloudflare Pages.
4. **Google sign-in and favourites** (PR #8), with a **privacy policy** page (PR #9).
5. **Custom domain** `www.mymusicuniverse.com` (set up in the dashboards; documented in PR #10).
6. **PRD Release 1** (PR #12): Wikipedia bios in the artist panel, shareable `?artist=` links, and anonymous analytics. Built from the PRD "Live Concerts, Taste Centre and Artist Bios" (W1–W7, U1, U11).
7. **Rename and simpler hover** (PR #13): "My Music Universe" everywhere; hovering shows only the name box.
8. **Layout clean-up** (PR #15): search moved into the top bar; the map heading and stats box removed; the filter panels stacked on the left as an accordion with a separate "Clear all filters" button.
9. **Simpler artist panel** (PRs #16 and #17): the name, then the genre, then a line with the flag, the country and the formed/born year, then the Wikipedia bio. The "Artist signal" label, the CC BY-SA line, the Popularity Signal box and the Artist details section were removed.
10. **PRD Release 2: Live on stage** (PR #19): an Overview | Live tab in the artist panel with recent concerts and most-played songs from setlist.fm.
11. **Artist panel polish** (PRs #21–#23): the tabs sit above the Wikipedia text, Live song names link to Apple Music, and the panel header is frozen with only the tab content scrolling. This also fixed a sideways-scroll bug (Opeth).
12. **Fame height switch hidden** (PR #24): the 3D globe's "Fame height" button is hidden but kept in code.
13. **Phone music bar fix** (PR #26): on phones the play/pause button was cut off at the bottom of the bottom sheet and jumped up and down when paused or played. Fixed.

## Release 1 (Wikipedia bios, deep links, analytics)

**What it adds:**
- **Bio:** under the artist's name, the first two sentences of their English Wikipedia article, a thumbnail, "Read more on Wikipedia" and "Text from Wikipedia, CC BY-SA". A shimmer shows while it loads. Artists with no article, a disambiguation page or a failed fetch get a line built from MusicBrainz data ("Group from United Kingdom, active 1960–1970. Plays rock, alongside …"). Summaries are cached for the session.
- **Links:** `?artist=<MusicBrainz id>` (and `&view=3d`) follows the selection; back/forward step through artists; links skip the welcome guide. A link button next to the star copies the link (desktop) or opens the share sheet (phones).
- **Analytics:** anonymous rows in `public.events` (`panel_opened`, `bio_shown`, `deep_link_opened`, `link_shared`, `favourite_added`; insert-only, no user id). Page views from Cloudflare Web Analytics. The privacy page describes both and Wikipedia.

**Data:** `build_wiki_links.py` reads Wikidata ids from the MusicBrainz dump on the Mac and asks Wikidata for English titles; `--upload` writes `bands.wikidata_id` / `bands.wiki_title`.

**Coverage (uploaded 2026-12-04; 30,387 `bands` rows updated):** an English Wikipedia article for 98% of the top 100 artists, 93% of the top 1,000, 63% of the top 5,000, **53% of the top 10,000** and 33% of all 75,000. The PRD aimed for ≥90% of the top 10,000, but most of the remaining artists have no Wikidata item or no English article (MusicBrainz linked 58% of the top 10,000 to Wikidata; the query service added 553). They get the MusicBrainz fallback line. Raising coverage would need name-based Wikipedia search with careful matching, which is possible follow-up work. No disambiguation titles were found, and a random sample of 20 looked right.

**Rollout (done 2026-12-04):** migrations applied from the Mac, links uploaded with `build_wiki_links.py --from-csv --upload`, PR #12 merged and deployed, then Cloudflare Web Analytics enabled and live after the PR #13 deploy (the page now loads `cloudflareinsights.com/beacon.min.js`). Verified with the public key: inserting an event returns 201, reading events is denied, an unknown event name returns 400, and `bands` returns `wiki_title`. **For any future column the front end selects, apply the migration before merging**, or artist panels fail to load.

**Reading the data:** events in the Supabase SQL editor (`SELECT name, count(*) FROM public.events GROUP BY 1 ORDER BY 2 DESC;`), page views in Cloudflare → Workers & Pages → `music-universe` → Metrics.

**PRD vs site:** the PRD assumed no accounts and local-only favourites (U3); the site already has Google sign-in with favourites in Supabase, so U3 is done. Next PRD releases: 2 (live concerts), 3 (taste centre: should use starred favourites), 4.

## Release 2 (Live on stage, setlist.fm)

- **What:** an **Overview | Live** tab bar in the artist panel. Live shows the 10 latest concerts (greyed out when the setlist isn't added yet) and the 10 most-played songs over the last 40 shows with songs, each with a ▶ that looks up an iTunes preview on first tap. Footer: sample size and date range, a "Full statistics" link and "Concert data from setlist.fm". Empty and error (with Retry) states. Nothing is fetched until the tab opens. L7 ("on tour" badge) was left out because it would need a call on every panel open.
- **How:** `web/functions/api/live/[mbid].ts` is a Cloudflare Pages Function. It keeps `SETLISTFM_API_KEY` secret and edge-caches each artist (fresh 24 h; the stale copy, kept up to 7 days, is served when setlist.fm fails). The aggregation is in `web/functions/_lib/setlists.ts`. The front end is `web/src/lib/useLiveData.ts` and `web/src/LivePanel.tsx`, plus `fetchSongPreview()` in `web/src/lib/itunes.ts`.
- **Analytics:** `live_tab_opened` (`status`, `cached`, `ms`), allowed by migration `20261206000000_events_live.sql` (applied).
- **setlist.fm app:** "My Music Universe", registered on the owner's setlist.fm account (`navanshahuja`) as non-commercial, at https://www.setlist.fm/settings/apps. Limits: 2 requests/s and 1,440/day. The terms are non-commercial only: ask setlist.fm before adding ads, donations or a paid tier.
- **Key:** stored only as the encrypted Pages secret `SETLISTFM_API_KEY` (Production). It was moved by the browser bridge through a private temp file on the Mac, then deleted; it never went into chat or the repo. To rotate it: generate a new key at the setlist.fm apps page, replace the secret, and redeploy (the secret takes effect on the next deployment).
- **Rollout (done 2026-12-04):**
  - migration applied from the Mac;
  - key added;
  - PR #19 merged and deployed.
- **Verified live:**
  - `/api/live/<Beatles id>` returned `ok`, 1,496 shows, a 40-show sample, with the Rooftop concert first.
  - The Live tab on www.mymusicuniverse.com showed the 1,496 badge and the lists.
  - A `live_tab_opened` row was recorded (one test row from that check is in `events`).
- **Caching is per Cloudflare data centre:** the first request in each colo (e.g. MRS, DEL) fetches from setlist.fm; repeats there are `cached:true`.

## 2. Current state

Everything is merged and live. `main` includes PRs #1–#26 (PRs #18, #20 and #25 were handoff updates). Nothing is waiting for review.

**Sign-in and favourites work in production.** They were tested on 2026-12-04 with a real Google account on www.mymusicuniverse.com:
- Google sign-in signs you in.
- Starring an artist saved a row in Supabase, and the star was still there after a reload.
- The "★ Favourites" filter limited the map to that artist.
- Unstarring removed the row; the test data is cleaned up and the table is empty.

**How the feature works:**
- Sign in with Google through Supabase Auth. The first sign-in creates the account; there is no separate register form.
- A star to the right of the artist's name adds or removes a favourite.
  - Signed out, the star saves the artist in `localStorage['mu-pending-favourite']`, starts Google sign-in, and saves the favourite on return.
- Favourites are stored in `public.favourites (user_id, band_id, created_at)`. Row-level security lets each signed-in user read, add and delete only their own rows; signed-out visitors (`anon`) have no access.
- A signed-in user with at least one favourite sees a "★ Favourites" row under "All sounds" in the genre list (and the mobile Genres tab). It filters the map.
- The top bar shows "Sign in" when signed out. When signed in, it shows the user's avatar, which opens a menu with their email, the favourite count, "Sign out" and "Privacy policy".
- The privacy policy is at `/privacy` (`web/public/privacy.html`). It's linked from the About panel and the account menu.

**Configuration in the dashboards** (not in the repo; README "Sign-in and favourites" and "Custom domain" have the details):

| Where | What |
|---|---|
| Cloudflare Pages `music-universe` | Custom domains `www.mymusicuniverse.com` and `mymusicuniverse.com` (CNAMEs and certificates managed by Cloudflare). The domain is registered with Cloudflare Registrar. |
| Cloudflare zone `mymusicuniverse.com` | Redirect Rule "Redirect root to www": `https://mymusicuniverse.com/*` → `https://www.mymusicuniverse.com/${1}`, 301, query string kept |
| Supabase → Auth → URL Configuration | Site URL `https://www.mymusicuniverse.com`. Redirect URLs: `www.` and bare `mymusicuniverse.com/**`, `music-universe.pages.dev/**`, `*.music-universe.pages.dev/**`, `localhost:5173/**`, `localhost:4173/**` |
| Supabase → Auth → Providers → Google | Enabled, using the client below. The secret lives only in Supabase. |
| Supabase database | Migrations `20261204000000_create_favourites.sql`, `20261205000000_add_band_wiki.sql` and `20261205010000_create_events.sql`, `20261206000000_events_live.sql` applied (from the Mac via `SUPABASE_DB_URL` in `.env`); Wikipedia links uploaded |
| Cloudflare Pages `music-universe` → Settings → Variables and secrets | Secret `SETLISTFM_API_KEY` (Production) for the Live tab's Pages Function |
| setlist.fm → Settings → Apps | API app "My Music Universe" (non-commercial) on the owner's account |
| Cloudflare Pages `music-universe` → Metrics | Web Analytics **enabled** (Cloudflare injects the beacon on deploy; no code in the repo) |
| Google Cloud project `music-universe-516715` | Google Auth Platform: External, **In production**. OAuth client "Music Universe (Supabase)": origins `https://www.mymusicuniverse.com` and `https://music-universe.pages.dev`; redirect URI `https://bgampwegdzazptfejnle.supabase.co/auth/v1/callback`. Branding: home page `https://www.mymusicuniverse.com`, privacy `https://www.mymusicuniverse.com/privacy`, no logo |

**Known limitation (decided, not a bug):** Google's sign-in screen says "continue to bgampwegdzazptfejnle.supabase.co" rather than the site's name, and Google lists the branding as unverified. We chose to leave it. Fixing it would need:
- Supabase Pro ($25/month) plus the custom domain add-on ($10/month), to put sign-in on `auth.mymusicuniverse.com`;
- verifying `mymusicuniverse.com` in Google Search Console;
- a visible Privacy link on the home page;
- then submitting brand verification. Google won't verify while the `supabase.co` domain is listed.

## 3. Active files

| File | Role |
|---|---|
| `supabase/migrations/20261204000000_create_favourites.sql` | `favourites` table and its row-level security rules |
| `web/src/lib/useAuth.ts` | Google sign-in and sign-out through Supabase Auth |
| `web/src/lib/useFavourites.ts` | Loads, toggles and saves favourites; handles starring before sign-in |
| `web/src/genres.ts` | `GenreFilter` has a `favourites` variant (an id set, like festivals) |
| `web/src/App.tsx` | Welcome state, hover box (`.map-tooltip`), star button, Favourites row, account control; `genreFilter` is derived from `rawGenreFilter` so the favourites filter always uses the current set. `searchPanel` is rendered in the top bar on desktop (`.topbar-search`) and under the bar on phones. The desktop filters live in `.filter-dock`; `togglePanel()` keeps only one open. The artist panel's `.artist-origin` line uses the map point's `c`, `t`, `b`, `e` and the loaded `begin_year` for solo artists.
- Artist panel layout, top to bottom:
  - `.panel-topline`: the close button, positioned absolutely in the top-right corner;
  - `.detail-header`: artist, genre, origin line and the Overview \| Live tabs, which don't scroll;
  - `.detail-scroll`: the tab content, the only part that scrolls (reset to the top on a new artist or tab);
  - the music bar, pinned at the bottom.
- Overview contains the Wikipedia bio, Music DNA, previews and similar artists.
- `SHOW_FAME_HEIGHT_TOGGLE` (false) hides the 3D Fame height switch. |
| `web/src/App.css` | Welcome, hover, `.fav-*`, `.account-*` and `.artist-name-row` styles |
| `web/src/WelcomePanel.tsx` | First-visit "what this is / how to use it" modal |
| `web/src/AboutPanel.tsx` | "Show the quick guide" and "Privacy policy" links |
| `web/src/mapLayers.ts` | deck.gl layers (dots, labels, hover ring, connections) |
| `web/public/privacy.html` | Static privacy policy page |
| `.github/workflows/deploy-pages.yml` | Builds and deploys to Cloudflare Pages on pushes to `main` that touch `web/**`. Public settings are in the top-level `env:`; the only secret is `CLOUDFLARE_API_TOKEN`. |
| `README.md` | Setup for "Sign-in and favourites", "Wikipedia links", "Usage events", "Shareable artist links", "Custom domain" and "Auto-deploy to Cloudflare Pages" |
| `build_wiki_links.py` | Dump → Wikidata → English Wikipedia titles; `--upload` writes them to `bands` |
| `supabase/migrations/20261205000000_add_band_wiki.sql` | `wikidata_id`, `wiki_title` on `bands` |
| `supabase/migrations/20261205010000_create_events.sql` | Insert-only `events` table |
| `web/src/lib/bio.ts` | `firstSentences()` (two sentences, abbreviation-aware, 320-char cap) and `fallbackLine()` |
| `web/src/lib/useWikiBio.ts` | Fetches and caches the Wikipedia REST summary |
| `web/src/lib/track.ts` | Fire-and-forget event insert |

## 4. Changes made

- **PR #1: welcome guide and brand.** A first-visit modal with a one-line pitch and five how-to steps, worded differently for mobile and desktop. It can be reopened from the About panel. The top bar reads just "Music Universe".
- **PR #2 and PR #5: auto-deploy.**
  - PR #2 added the workflow: Node 22, `npm ci`, `npm run build`, `wrangler pages deploy dist --branch=main`.
  - PR #5 hard-coded the public values in its `env:` block.
- **PR #3: hover feedback** (desktop, 2D and 3D). A ring and a name appear on hover and disappear when the mouse leaves. Only a click selects the artist. PR #13 dropped the on-map name label in favour of the hover box alone, moved closer to the pointer and shown even while an artist is selected.
- **PR #7: corner hints.** "Drag to explore · Scroll to zoom" no longer overlaps "BUILT FROM LISTENING PATTERNS".
- **PR #8: Google sign-in and favourites.** Everything described in section 2; the star sits to the right of the artist's name.
- **PR #9: privacy policy page**, plus the links to it.
- **PR #10: docs** for the custom domain.
- **PR #11: handoff rewrite.**
- **PR #12: PRD Release 1** (Wikipedia bios, deep links, analytics; see the Release 1 section).
- **PR #13: rename and hover.** The site is now called "My Music Universe" (top bar, tab title, welcome guide, share title, privacy page). Hover shows only the name box, 10 px right of and 8 px above the pointer; the `hover-label` TextLayer was removed.
- **PR #14: handoff update.**
- **PR #15: layout.**
  - The top bar's "Listening universe / MusicBrainz edition" text was replaced by the artist search (desktop; phones keep it full width under the bar).
  - Removed: the "Find your frequency" heading, the left search box and its footnote, and the "artists in orbit / sound families" stats box.
  - Genres, Explore, Fame & Era and Festivals are stacked in one left column (`.filter-dock`). Opening one closes the others, on desktop too. "Clear all filters" sits below them and is disabled when no filter is on.
  - Between 768 and 1180 px wide, the "artists mapped" count is hidden so the top bar never wraps.
- **PR #16: artist panel header.**
  - Removed the "Artist signal" label, the "Text from Wikipedia, CC BY-SA" line (the "Read more on Wikipedia" link stays as attribution) and the Popularity Signal box.
  - Added the origin line under the genre: `🇬🇧 United Kingdom · Formed 1960`. Groups show `Formed` with the map year if it isn't estimated; solo artists show `Born` with `begin_year` from Supabase, because their map year is an estimate. Unknown parts are omitted.
- **PR #18:** handoff update.
- **PR #19: PRD Release 2, Live on stage** (see the Release 2 section). `npm run build` now also type-checks `web/functions/` (`tsc -p functions`).
- **PR #20:** handoff update.
- **PR #21: tabs above the bio, and a sideways-scroll fix.**
  - Overview \| Live moved directly under the artist header. The Wikipedia bio is now part of Overview, and Live replaces everything under the tabs.
  - Bug: on Opeth's Live tab, long tour names stretched the concert rows about 200 px past the panel (grid items default to `min-width: auto`). The lists now use `grid-template-columns: minmax(0, 1fr)`, and the panel has `overflow-x: hidden`.
- **PR #22: Apple Music links.** Each most-played song name in Live links to Apple Music in a new tab (pointer cursor only, no icon).
  - It opens an Apple Music search for "artist + song" until the song's ▶ preview has been matched; after that it opens the exact track page.
  - Searching up front would cost 10 iTunes calls per tab.
- **PR #23: panel layout.**
  - The close button moved into the corner, so the header starts at the top (about 40 px gained).
  - The header and tabs are frozen; only `.detail-scroll` scrolls, and the music bar is pinned.
  - Phone peek still shows the artist and music bar; the tabs and content are hidden until the sheet is expanded.
- **PR #24:** the 3D "Fame height" top-bar switch is hidden behind `SHOW_FAME_HEIGHT_TOGGLE = false` in `App.tsx`. Fame height stays on (its default); set the flag to true to bring the switch back.
- **PR #25:** handoff update.
- **PR #26: phone music bar fix** (reported on mobile Safari).
  - Clipped button: the peek height was "artist block + 12 px + bar height", about 16 px short, because it left out the bar's margins and the sheet's bottom padding. Since PR #23 the bar is no longer sticky, so it was cut off. `App.tsx` now measures the artist block and its margin, the bar's margins and height, and the sheet padding, plus 1 px for rounding. A `ResizeObserver` measures again when either changes size.
  - Jumping button: pausing turns auto-play off, which added an "Auto-play paused" line and made the bar taller. The note now replaces the band name on the title line (`MusicPlayer.tsx`, `.music-bar-title .music-bar-note`), so the height stays fixed.
  - Tested in Playwright's Chromium iPhone 13 emulation (WebKit isn't installed in the cloud session); still to be confirmed on a real iPhone.
- **PR #17:** removed the Artist details section and the now-unused `eraDescription()`; tighter spacing between name, genre and origin line.
- **Done in the dashboards** (through a Playwright MCP bridge to Chrome on the owner's Mac):
  - Supabase URL settings and the Google provider;
  - the Google Cloud project, consent screen, OAuth client, Branding and publishing;
  - the Cloudflare custom domains and redirect rule;
  - Cloudflare Web Analytics for the Pages project.
  - Migrations and the Wikipedia upload were run from the Mac's shell.

## 5. What failed and why

| What | Why | Status |
|---|---|---|
| Auto-deploy run on `222b744` | Secrets and variable not set in GitHub | Fixed by PR #5 plus the `CLOUDFLARE_API_TOKEN` secret |
| Reaching Supabase, Google or `*.pages.dev` from the cloud session | The session's network proxy blocks them | Used the owner's Mac (attached through Remote Control) for the database and a browser bridge |
| Google Cloud Console at first | "Access blocked" until 2-step verification was turned on | The owner turned on 2SV |
| Clicks through the browser bridge timed out | The Chrome tab was in the background, so animations never settled | Call `page.bringToFront()` before clicking (in `browser_run_code_unsafe`) |
| Adding a Google test user through automation | Save never kept the email | Not needed once the app was published |
| Adding `mymusicuniverse.com` as an authorised domain | Google had already added it when the client origin was saved; adding it again made a duplicate | Left it as Google added it |
| `gh pr create` | GitHub GraphQL is blocked | Use the REST API (`gh api repos/…/pulls`) |
| Push or stop hook says "no remote branch" | The shallow clone's fetch refspec only covers `main` | Add a refspec per branch (see below) |
| Welcome panel opened scrolled to the bottom on phones | Focusing the button scrolled the panel | Fixed with `focus({ preventScroll: true })` |
| Running the Release 1 migration from the Mac | Claude Code's auto-mode check blocked it as a production change | Ran after the owner explicitly approved migrations, upload and merge |
| Scripts copied to `/tmp` on the Mac couldn't find `SUPABASE_DB_URL` | `load_dotenv()` searches from the script's folder, not the working directory | Use `load_dotenv(Path.cwd() / ".env")` for scripts run from `/tmp` (the repo copy is fine when run from the repo root) |
| Wikipedia coverage below the PRD's 90% (top 10,000) | Only 58% of them have a Wikidata link in the dump; the Wikidata Query Service fill is slow (~6 s/query, 429 rate limits) and found only 553 more | Accepted at 53%; fallback line covers the rest; name-based matching is possible follow-up |
| Testing the setlist.fm key with `curl` on the Mac | Claude Code's auto-mode check blocked a command that read the key file into a request | Verified through the deployed `/api/live` endpoint instead |
| Second `/api/live` call came back `cached:false` | It went to a different Cloudflare data centre (MRS, then DEL); the Cache API is per colo | Expected; repeats in the same colo are cached |
| Testing Safari-only layout bugs in the cloud session | Playwright's WebKit isn't installed; only Chromium | Emulate the iPhone in Chromium and confirm on a real phone |
| Browser bridge: `Cannot read properties of undefined (reading 'content')` | `/tmp/mu-pw/session` held the old server's session id | `rm /tmp/mu-pw/session` after restarting the server |

## 6. Next steps

1. **Security housekeeping (owner):** regenerate the Playwright MCP Bridge extension token, because it was pasted into a chat again (for Release 2).
2. **Watch the first data:** check `public.events` (including `live_tab_opened`: share of panels, `ms`, `cached`) and Cloudflare Web Analytics after a few days of traffic. Keep an eye on the setlist.fm daily limit (1,440 calls, about 700 new artists a day); if it's hit, raise the fresh window for inactive artists or pre-warm popular ones, as the PRD suggests.
3. **Next PRD work:** Release 3 (taste centre, using starred favourites: T1–T8, T10), then Release 4 (polish: recently viewed, Surprise me, share cards, shortcuts, coach marks, accessibility). Optional from Release 2: L7 "on tour" badge (needs a call per panel open, so maybe only from cached data).
4. **Optional:** raise Wikipedia coverage for the top 10,000 with name-based Wikipedia matching (must avoid wrong-article matches).
5. **Optional, paid:** Google brand verification (see "Known limitation" above).
6. **Optional:** let users delete their account themselves. Today the privacy policy asks them to contact the support email on Google's sign-in screen.
7. **Monthly artist sync:** `pipeline/sync_artists.py`, `pipeline/tag_sources.py` and `.github/workflows/sync-artists.yml` (README, "Monthly artist sync").
   - One-time setup (done): `pipeline/tier2_migration.sql`, the `SUPABASE_DB_URL` secret (Session pooler URL), and Actions allowed to create pull requests.
   - Done 2026-12-05: the first sync (#39: 75,000 on the map + 197,466 Tier 2 artists) and Wikipedia links, which the workflow now refreshes too.
   - 2026-12-06: Tier 2 dropped, at the owner's request (dots that weren't clickable artists, visible patterns). The map is now the top 150,000 artists with ≥ 3 music tags, from their own tags plus album tags and Discogs styles. Everyone else leaves the database at the next sync's upload, except starred artists. After that, run `pipeline/drop_tier2_lookup.sql` once.
   - Next: grow the map as far as its quality holds (`report_only` run for counts per size; the build's quality numbers). The map file must stay under Cloudflare's 25 MiB per file, about 170,000 artists; beyond that it has to be split into several files.
8. **Locally:** switch to the latest `main`:

```bash
git checkout main && git pull
```

### Working notes for the next session

- **Opening PRs:** `gh api repos/navanshahuja-tech/music-universe/pulls` (POST). **Merging:** `PUT .../pulls/N/merge`.
- **Pushing:** `git -c push.negotiate=true push -u origin <branch>`. New branches need a fetch refspec first:

```bash
git config --add remote.origin.fetch '+refs/heads/<b>:refs/remotes/origin/<b>' && git fetch origin <b>
```

- **Checking the live site:** the cloud session's proxy blocks `www.mymusicuniverse.com`; run `curl` on the owner's Mac and grep the `/assets/index-*.js` bundle for a new class name.
- **Testing:** in `web/`, build with the workflow's `VITE_*` values, run `npx vite preview --port 4173`, then use Playwright. Set `localStorage['mu-welcome-seen']='1'` to skip the intro. To simulate sign-in, put a fake session in `localStorage['sb-bgampwegdzazptfejnle-auth-token']` and route `…supabase.co/rest/v1/favourites`.
- **Owner's Mac:** the project is at `~/Documents/Music Universe`. Its `.env` holds `SUPABASE_DB_URL`, and `.venv` has `psycopg`, which is how SQL can be run against the database.
