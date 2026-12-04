# Handoff — Music Universe

_Last updated: 2026-12-04_

## 1. Goal

Music Universe is an interactive map of artists. Every dot is an artist, and artists with a similar sound sit close together. The front end lives in `web/` (React 19, Vite 8, TypeScript, deck.gl 9, Tailwind, lucide-react) and is hosted on **Cloudflare Pages**.

This round of work had three goals:
- **Help first-time visitors.** Feedback said users didn't understand what the tool is for or how to use it.
- **Add hover feedback on desktop.** Hovering an unlabelled dot shows its name and a ring.
- **Auto-deploy.** Every push to `main` should go live on Cloudflare Pages.

## 2. Current state

- `main` is at `222b744`, and PRs #1, #2 and #3 are all merged into it.
- **The live site has NOT been updated.** The auto-deploy run on `222b744` (workflow "Deploy to Cloudflare Pages") failed at its **Check configuration** step because the required GitHub secrets and variable aren't set. Nothing from PRs #1 or #3 is live yet.
- The local checkout is on the old branch `hover-labels`, behind `main`.
- A leftover read-only clone also exists at `/home/user/navanshahuja-tech/music-universe`. It is unused.

## 3. Active files

| File | Role |
|---|---|
| `web/src/WelcomePanel.tsx` | First-visit "what this is / how to use it" modal (new) |
| `web/src/App.tsx` | Welcome state (`mu-welcome-seen` in localStorage), top-bar brand, hover-label wiring |
| `web/src/mapLayers.ts` | `hoverLabel` option and the `hover-label` TextLayer |
| `web/src/AboutPanel.tsx` | "Show the quick guide" link (`onShowGuide`) |
| `web/src/App.css` | `.welcome-*` and `.about-guide` styles; `.brand-caption` removed |
| `.github/workflows/deploy-pages.yml` | Build and deploy to Cloudflare Pages on push to `main` (`web/**`) |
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

## 5. What failed and why

| What | Why | Status |
|---|---|---|
| Auto-deploy run on `222b744` | Secrets and variable not set in GitHub: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the variable `CLOUDFLARE_PAGES_PROJECT` | **Open** |
| Setting secrets from the cloud session | The proxy blocks GitHub's Actions secrets, variables and hooks APIs; `request_credential` isn't available | Must be done by hand in GitHub |
| `gh pr create` | GitHub GraphQL is blocked by the proxy | Worked around with the REST API (`gh api repos/…/pulls`) |
| Push or stop hook says "no remote branch" | The shallow clone's fetch refspec only covers `main` | Fix for each new branch (see below) |
| `add_repo` with push access | Denied at first by the auto-permission classifier | Fixed after switching permission mode |
| Welcome panel opened scrolled to the bottom on phones | Focusing the button scrolled the panel | Fixed with `focus({ preventScroll: true })` |
| Top-bar caption | I misread the request and kept the caption | Fixed: "Music Universe" only |

## 6. Next steps

1. **Make the deploy work.** Pick one:
   - **Option A:** In GitHub, go to Settings → Secrets and variables → Actions. Add the four secrets and the variable listed above.
   - **Option B (smaller):** Hard-code the public values (account ID, project name, Supabase URL and anon key) in `deploy-pages.yml`, so only `CLOUDFLARE_API_TOKEN` needs to be a secret. This needs the Pages project name, the Cloudflare account ID and the live site URL.
2. Re-run the workflow (Actions → Deploy to Cloudflare Pages → Run workflow), or push to `main`.
3. Check the live site: the welcome guide shows on first visit, the brand reads "Music Universe" with no caption, and hover labels work on desktop.
4. If you need it live before then, deploy from VS Code:

```bash
git pull
```

```bash
cd web && npm install && npm run build
```

```bash
npx wrangler pages deploy dist --project-name <project>
```

5. Locally, switch to the latest `main`:

```bash
git checkout main && git pull
```

6. Optionally, delete the leftover clone at `/home/user/navanshahuja-tech/music-universe`.

### Working notes for the next session

- **Opening PRs:** use `gh api repos/navanshahuja-tech/music-universe/pulls` (POST).
- **Merging PRs:** use `PUT .../pulls/N/merge`.
- **Pushing:** `git -c push.negotiate=true push -u origin <branch>`.
- **New branches** need a fetch refspec before pushing:

```bash
git config --add remote.origin.fetch '+refs/heads/<b>:refs/remotes/origin/<b>' && git fetch origin <b>
```

- **Testing:** run `npx vite preview --port 4173` in `web/`, then the Playwright scripts. Set `localStorage['mu-welcome-seen']='1'` to skip the intro.
