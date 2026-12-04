# Handoff — Music Universe

_Last updated: 2026-12-04_

## 1. Goal

Music Universe is an interactive map of artists. Every dot is an artist, and artists with a similar sound sit close together. The front end lives in `web/` (React 19, Vite 8, TypeScript, deck.gl 9, Tailwind, lucide-react) and is hosted on **Cloudflare Pages** (project `music-universe`, live at **https://www.mymusicuniverse.com**, also https://music-universe.pages.dev).

Earlier rounds of work had three goals:
- **Help first-time visitors.** Feedback said users didn't understand what the tool is for or how to use it.
- **Add hover feedback on desktop.** Hovering an unlabelled dot shows its name and a ring.
- **Auto-deploy.** Every push to `main` should go live on Cloudflare Pages.

**Current round: Google sign-in and favourites** (PR #8, merged and deployed 2026-12-04).
- Sign in with Google (Supabase Auth). The first sign-in creates the account; there is no separate register form.
- A star to the right of the artist's name in the artist panel adds or removes a favourite. Signed out, it saves the artist in `localStorage['mu-pending-favourite']` and starts Google sign-in; the favourite is saved on return.
- Favourites are stored in `public.favourites (user_id, band_id)`, where each user can only read, add and remove their own rows.
- Signed in with ≥1 favourite, a "★ Favourites" row appears under "All sounds" in the genre list (and the mobile Genres tab) and filters the map to those artists.
- The top bar shows "Sign in" when signed out, or the user's avatar with an email / count / "Sign out" menu when signed in.

## 2. Current state

- **Custom domain (2026-12-04):** `www.mymusicuniverse.com` (and the bare domain, which 301-redirects to `www`) is attached to the Pages project; see README "Custom domain". Supabase Site URL is now `https://www.mymusicuniverse.com`; the new domains were added to Supabase redirect URLs, the Google OAuth client's JavaScript origins and Google Branding (home page and privacy policy). The Google app is **In production**. Google says branding is unverified, so the sign-in screen names the Supabase domain rather than "Music Universe" — sign-in still works.

- **Setup done (2026-12-04):** favourites migration applied; Supabase Site URL + 4 redirect URLs set; Google Cloud project `music-universe-516715` with an External consent screen and OAuth client "Music Universe (Supabase)"; Google provider enabled in Supabase. The Google app is still in **Testing** mode (only listed test users can sign in). To publish it, complete Branding (home page `https://music-universe.pages.dev`, privacy policy `https://music-universe.pages.dev/privacy`) and click Audience → Publish app.
- Privacy policy: `web/public/privacy.html`, linked from the About panel and the account menu.
- ~~**Favourites need one-off setup before they work live** (see README "Sign-in and favourites"): a Google OAuth client, the Google provider and redirect URLs in Supabase, and the new migration. Until then, clicking "Sign in" or the star lands on a Supabase error page. **Do the setup before merging.**~~
- The favourites feature was tested with Supabase mocked in Playwright (sign-in redirect, pending star saved after return, filter, unstar, sign-out, mobile). It has not been tested against the real Supabase project or real Google sign-in yet.

- `main` includes PRs #1–#7. PRs #1, #2 and #3 are the work described below; #4 and #6 updated this file; #5 fixed the deploy; #7 fixed the overlapping bottom-right map hints and updated this file.
- **Auto-deploy works.** PR #5 hard-coded the public values (Cloudflare account ID, Pages project `music-universe`, Supabase URL, Supabase publishable key) in the workflow's top-level `env:` block, and the `CLOUDFLARE_API_TOKEN` secret is set in GitHub. Run 47334230263 on `706def8` (2026-12-04) passed every step and deployed to production (preview `https://7f15face.music-universe.pages.dev`).
- **Verified (2026-12-04).** The proxy still blocks `*.pages.dev`, so `main` (same `web/` code as the deployed `706def8`) was built with the workflow's env values and checked in headless Chromium: the welcome guide shows on first visit and stays closed after a reload, the mobile guide opens at the top with tap/pinch wording, the brand reads "Music Universe" with no caption, desktop hover shows ring + label + tooltip and clears on leave, and there were no console errors.
- If your own computer still has the old `hover-labels` branch checked out, switch to `main` (step 5).

## 3. Active files

| File | Role |
|---|---|
| `supabase/migrations/20261204000000_create_favourites.sql` | `favourites` table, RLS: own rows only (new) |
| `web/src/lib/useAuth.ts` | Google sign-in / sign-out via Supabase Auth (new) |
| `web/src/lib/useFavourites.ts` | Loads, toggles and saves favourites; handles the star-before-sign-in case (new) |
| `web/src/genres.ts` | `GenreFilter` has a `favourites` variant |
| `web/src/WelcomePanel.tsx` | First-visit "what this is / how to use it" modal (new) |
| `web/src/App.tsx` | Welcome state (`mu-welcome-seen` in localStorage), top-bar brand, hover-label wiring; star button, Favourites row, account control |
| `web/src/mapLayers.ts` | `hoverLabel` option and the `hover-label` TextLayer |
| `web/src/AboutPanel.tsx` | "Show the quick guide" link (`onShowGuide`) |
| `web/src/App.css` | `.welcome-*` and `.about-guide` styles; `.brand-caption` removed; `.map-instructions` moved to `bottom: 56px` |
| `.github/workflows/deploy-pages.yml` | Build and deploy to Cloudflare Pages on push to `main` (`web/**`); public settings in top-level `env:`, only `CLOUDFLARE_API_TOKEN` is a secret |
| `README.md` | Has an "Auto-deploy to Cloudflare Pages" section |

## 4. Changes made

- **PR #1: welcome guide and brand.**
  - First-visit modal with a one-line pitch: "Every dot is an artist. Artists with similar sound sit close together. Explore and discover new music from neighborhood genres and scenes."
  - Five steps: Find an artist, Click/Tap a dot, Drag and scroll/pinch, Filter (…festival lineup for 2027), Switch 2D / 3D.
  - Actions: a "Start exploring" button and a "How the map is built →" link.
  - Wording is different on mobile and desktop. The guide can be reopened from the About panel.
  - The top bar now reads only "Music Universe", with no "a map of music" caption.
- **PR #2: auto-deploy workflow.**
  - Runs on push to `main` (paths `web/**`) or by hand (`workflow_dispatch`).
  - Steps: Node 22, `npm ci`, `npm run build`, then `wrangler pages deploy dist --branch=main`.
- **PR #3: hover labels (desktop only, 2D and 3D).**
  - Hovering a dot shows a ring and a name label with a dark background beside it.
  - Both disappear when the mouse leaves. Only a click selects the artist.
  - The glyph atlas includes the hovered name's characters, so the label renders correctly.
- **PR #7: corner hints fix.**
  - On desktop, "Drag to explore · Scroll to zoom" was drawn on top of "BUILT FROM LISTENING PATTERNS" (both pinned to the bottom-right corner since the first commit). The instructions now sit 10px above the credit.

## 5. What failed and why

| What | Why | Status |
|---|---|---|
| Auto-deploy run on `222b744` | Secrets and variable not set in GitHub | Fixed by PR #5 plus the `CLOUDFLARE_API_TOKEN` secret |
| Setting secrets from the cloud session | The proxy blocks GitHub's Actions secrets, variables and hooks APIs; `request_credential` isn't available | Must be done by hand in GitHub |
| `gh pr create` | GitHub GraphQL is blocked by the proxy | Worked around with the REST API (`gh api repos/…/pulls`) |
| Push or stop hook says "no remote branch" | The shallow clone's fetch refspec only covers `main` | Fix for each new branch (see below) |
| `add_repo` with push access | Denied at first by the auto-permission classifier | Fixed after switching permission mode |
| Welcome panel opened scrolled to the bottom on phones | Focusing the button scrolled the panel | Fixed with `focus({ preventScroll: true })` |
| Top-bar caption | I misread the request and kept the caption | Fixed: "Music Universe" only |
| Checking the live site from the cloud session | The proxy blocks `*.pages.dev` | Checked a local build of the same code instead |

## 6. Next steps

**Favourites (current round):**
- a. Do the one-off setup in README "Sign-in and favourites" (Google OAuth client, Supabase Google provider and redirect URLs, apply the migration).
- b. Merge the favourites PR.
- c. On the live site: sign in, star a few artists, sign out, sign back in, and check the Favourites row and filter come back.

**Earlier rounds:**

1. ~~Make the deploy work.~~ Done (PR #5 and the secret).
2. ~~Re-run the workflow.~~ Done: it ran automatically on merge.
3. ~~Check the live site.~~ Done against a local build of the deployed code (see section 2). A quick look at https://music-universe.pages.dev in your own browser after PR #7 deploys is still worthwhile.
4. If you need it live before then, deploy from VS Code:

```bash
git pull
```

```bash
cd web && npm install && npm run build
```

```bash
npx wrangler pages deploy dist --project-name music-universe
```

5. Locally, switch to the latest `main`:

```bash
git checkout main && git pull
```


### Working notes for the next session

- **Opening PRs:** use `gh api repos/navanshahuja-tech/music-universe/pulls` (POST).
- **Merging PRs:** use `PUT .../pulls/N/merge`.
- **Pushing:** `git -c push.negotiate=true push -u origin <branch>`.
- **New branches** need a fetch refspec before pushing:

```bash
git config --add remote.origin.fetch '+refs/heads/<b>:refs/remotes/origin/<b>' && git fetch origin <b>
```

- **Testing:** run `npx vite preview --port 4173` in `web/`, then the Playwright scripts. Set `localStorage['mu-welcome-seen']='1'` to skip the intro.
