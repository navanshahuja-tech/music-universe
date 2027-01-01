# Music Universe

A 2D similarity map of the roughly 155,000 best-tagged artists in MusicBrainz.

```
data/artist.tar.xz ──► build_musicbrainz_map.py ──► output/map_points.json   ──► web/public/ (static map data)
   (JSON dump,           stream → tags → TF-IDF       output/bands_metadata.csv ──► upload_to_supabase.py ──► Supabase
    never extracted)     → UMAP (cosine)                                                                     (search, details,
                         → similar artists                                                                    similar artists)
```

- **Map data** (`id`, `name`, `x`, `y`, `g` = primary genre, `f` = genre family,
  `p` = popularity) ships as a
  static asset, so the map renders with no backend at all.
- **Search** runs in the browser over the map data (`web/src/lib/search.ts`), on every
  keystroke: exact names, then names or words starting with the query, then names
  containing it, and near-misses for typos; popularity orders each group. While the user
  types, only the previous letter's matches are searched again. (The `search_bands` RPC
  is no longer called.)
- **Full metadata** (type, country, years, all tags) comes from Supabase's `bands` table.

## Layout

| Path | Purpose |
| --- | --- |
| `build_musicbrainz_map.py` | Streaming MusicBrainz → coordinates pipeline |
| `upload_to_supabase.py` | Bulk `COPY` + upsert of `output/bands_metadata.csv` |
| `supabase/migrations/20261129000000_create_bands.sql` | Table, trigram indexes, RLS read policy, `search_bands` RPC |
| `supabase/migrations/20261129010000_add_band_similar.sql` | `similar_ids` column (similar artists) |
| `supabase/migrations/20261204000000_create_favourites.sql` | `favourites` table: each signed-in user's starred artists (RLS: own rows only) |
| `supabase/migrations/20261205000000_add_band_wiki.sql` | `wikidata_id` and `wiki_title` columns (artist bios) |
| `supabase/migrations/20261205010000_create_events.sql` | `events` table: anonymous usage events (insert-only) |
| `pipeline/sync_artists.py` | Monthly sync: latest dumps → map of well-tagged artists → Supabase |
| `pipeline/tag_sources.py` | Album tags (MusicBrainz release groups) and Discogs styles for the sync |
| `pipeline/tier2_migration.sql` | `tier` / `synced_at` columns |
| `pipeline/drop_tier2_lookup.sql` | Removes the old Tier 2 lookup (`get_tier2_in_box`, its index) |
| `.github/workflows/sync-artists.yml` | Runs the sync monthly and opens a PR with the new map |
| `build_wiki_links.py` | Links mapped artists to English Wikipedia through the dump's Wikidata ids |
| `data/artist.tar.xz` | MusicBrainz JSON artist dump (ignored by git) |
| `output/` | Generated files (ignored by git) |
| `web/` | Vite + React + TypeScript + deck.gl frontend |
| `web/public/map_points.json` | Tracked static map data and offline search index |

`fetch_data.py`, `process_map.py`, `bands.json`, and `cache.db` belong to the earlier
Last.fm prototype. Music Universe doesn't use them.

## Setup (macOS)

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env          # fill in SUPABASE_DB_URL
cp web/.env.example web/.env.local   # fill in VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY
```

The stack is verified on macOS with system Python 3.9: numpy 2.0.2, numba 0.60.0,
scikit-learn 1.6.1, umap-learn 0.5.12. `pynndescent` is pinned to `0.5.13` for
compatibility with that Numba/NumPy combination.

Download the `artist` JSON dump from the
[MusicBrainz JSON dumps](https://data.metabrainz.org/pub/musicbrainz/data/json-dumps/)
(`LATEST/artist.tar.xz`) to `data/artist.tar.xz`.

## 1. Build the map

```bash
# quick smoke test (stops after 5,000 matching artists)
.venv/bin/python build_musicbrainz_map.py --test-limit 5000

# full build
.venv/bin/python build_musicbrainz_map.py --input data/artist.tar.xz --min-tags 2 --max-artists 75000
cp output/map_points.json web/public/map_points.json
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--input` | `data/artist.tar.xz` | Dump path; read with `tarfile.open(..., mode="r\|xz")` |
| `--min-tags` | `2` | Minimum distinct non-noise tags/genres per artist |
| `--only-groups` | off | Keep only `type == "Group"` |
| `--max-artists` | `75000` | Keep the N most popular matching artists |
| `--test-limit` | none | Stop streaming after N matching artists |
| `--output-dir` | `output` | Where outputs are written |
| `--cache` | `output/artist_candidates.jsonl.gz` | Compact cache of tagged artists (see below) |
| `--no-cache` | off | Always stream the dump; don't read or write the cache |
| `--umap-input` | `tfidf` | `tfidf` (sparse, best) or `svd` (TruncatedSVD-50 first) |
| `--embedding` | `plane` | `sphere` wraps the 2D map onto a globe (see below) |
| `--plane-points` | `output/map_points.json` | 2D map read by `--embedding sphere` |

The first full run streams the dump (~1.75 GB) and also writes a ~30 MB gzip cache
of every tagged artist. Later runs read the cache instead, so retuning ranking or
layout takes ~2 minutes. Delete the cache after downloading a new dump. The cache is
only written by complete runs (never with `--test-limit`), and it's written atomically.

How the pipeline works:

1. Streams `mbdump/artist` line by line from the xz tar without extracting it, and keeps
   a bounded min-heap of the top `--max-artists` artists by popularity (ties broken by
   tag count). Entries that aren't artists are skipped (`artist_filters.py`):
   MusicBrainz special-purpose entries (`Various Artists`, `[unknown]`, the
   `MusicBrainz Test Artist`, …), anything whose main genre isn't music (rain and
   white-noise channels, sound effects, ASMR, audio dramas, audiobooks, podcasts,
   `non-music`, politicians' speeches), and hate music: white-power / RAC and NSBM
   bands, by main genre or by at least two votes in total on such tags.
2. Drops noise tags (`seen live`, `favorites`, …), net-downvoted tags, and
   self-referential tags (`carlozerulodj`, the artist's own name). Genres are weighted
   1.5× over free-form tags.
3. Builds a log-scaled TF-IDF artist × tag matrix focused on sound. Tags used by
   fewer than 3 artists are dropped, and non-musical tags ("british", "female
   vocalist", …) are down-weighted to 0.3×.
4. Runs UMAP (cosine, `n_neighbors=15`, `min_dist=0.02`, seed 42) directly on the
   sparse matrix, with two fixes for sparse tag data:
   - **Identical tag profiles are embedded once.** Large groups of identical vectors
     otherwise form zero-distance neighbor cliques that UMAP tears into far-apart
     fragments.
   - **Exact cosine neighbors** (chunked sparse product, ~15 s) replace UMAP's
     approximate NN-descent. It missed ~16% of true neighbors overall and ~38% for
     artists with 1–2 tags, so small scenes such as bhangra were scattered across
     the map. Coordinates are scaled into [-1000, 1000], then a tiny overlap pass
   (0.2 units) un-stacks artists with identical tags without flattening clusters.
5. Assigns each artist a genre family (Metal, Rock, Hip Hop, …; rules in
   `_FAMILY_PHRASES`) and computes its 8 most similar artists by full TF-IDF cosine,
   with a small bonus for better-known names.
6. Writes `map_points.json` and `.json.gz` (compact points) plus `bands_metadata.csv`
   (Postgres-ready, with `tags` as a `text[]` literal).

To apply a changed `artist_filters.py` without a full rebuild, run
`python prune_map.py --cache output/artist_candidates.jsonl.gz --dry-run` to list what
would go, then run it without `--dry-run`. (`--cache` adds the tag check; without it
only the main genre is checked.) It removes those entries from `web/public/map_points.json`, `map_points_sphere.json` and
`output/bands_metadata.csv`, and prints the SQL that deletes them from Supabase
(starred artists are kept).

### 3D globe (`--embedding sphere`)

```bash
.venv/bin/python build_musicbrainz_map.py --embedding sphere
cp output/map_points_sphere.json web/public/map_points_sphere.json
```

This reads the published 2D map and writes only `map_points_sphere.json`, a compact
`{count, first, last, lonLat: [lon, lat, …]}` in `map_points.json` order, rounded to 4
decimals (≈11 m on the globe). It's 1.25 MB, or 0.55 MB compressed (previously
5.75 MB / 2.48 MB with per-point ids), and takes about 5 s to build. The frontend checks
`count`, `first` and `last` against the map data before using it. It never touches the 2D outputs; rebuilding with this
code was verified to give byte-identical `map_points.json` and
`bands_metadata.csv`.

The 2D map is wrapped with an inverse Lambert azimuthal equal-area projection: the map
centre faces the viewer and the edges meet at the back. Distance from the centre is
partly rank-equalised (`SPHERE_DENSITY_BLEND = 0.5`) so the dense core doesn't crowd one
small patch. Because the globe is derived from the 2D layout, both views agree on who
sits near whom:

| Layout | Neighbor preservation | Similar artists in 15 nearest | Globe coverage |
| --- | --- | --- | --- |
| 2D map | 0.305 | 39.0% | — |
| UMAP `output_metric="haversine"` (rejected) | 0.048 | 6.2% | uniform scatter |
| **Wrapped 2D map, blend 0.5** | **0.302** | **38.5%** | 58% |

UMAP's spherical mode scattered artists almost uniformly in umap-learn 0.5.x, even
when initialised from the wrapped layout, so it isn't used.

### Layout quality

Settings were chosen by measuring *neighbor preservation*: of each artist's 15 most
tag-similar artists, how many are also among its 15 nearest dots on the map.

| Layout | Preservation |
| --- | --- |
| SVD-50 → UMAP `n_neighbors=30, min_dist=0.45` + 3-unit spacing (old) | 0.33 vs SVD neighbors; looked like an even grid |
| SVD-50 → UMAP `n_neighbors=15, min_dist=0.02` + 0.2 spacing | 0.45 vs SVD neighbors, 0.16 vs TF-IDF neighbors |
| **TF-IDF → UMAP `n_neighbors=15, min_dist=0.02` + 0.2 spacing** | **0.28 vs TF-IDF neighbors** |

A 2D map can't keep every relationship, so the artist panel's "Similar artists"
comes from `similar_ids` (exact tag similarity), not from map distance.

### Popularity (spam-resistant)

Raw MusicBrainz vote totals are easy to brigade. SB19 had 23k tag votes (vs. ~430
for The Beatles), and some artists self-apply 100+ tags. `popularity_score()`:

- counts only the top 15 tags, each capped at 30 votes, plus rating votes (capped at
  60, worth half a tag vote each);
- applies the harsher of two brigade penalties, floored at 10%:
  - any single tag above 80 votes (no organic artist has one) → × 80 / max votes;
  - flat voting: more than 5 tags within 75% of the top tag's votes (organic tagging
    falls off steeply; brigades vote every tag evenly) → × (5 / n)².
- is stored ×10 as an integer.

The thresholds were picked from the full dump; see the constants at the top of the
script. Result: the top 30 are The Beatles, Taylor Swift, Pink Floyd, Aphex Twin,
Queen, Björk, Radiohead, …, and SB19 ranks #317 instead of #1.

## 2. Load Supabase

Apply the migrations in order (Supabase SQL editor, or `supabase db push`), then:

```bash
.venv/bin/python upload_to_supabase.py            # reads output/bands_metadata.csv
```

`SUPABASE_DB_URL` must be the project's **Session Pooler** Postgres URI. The script
stages rows with `COPY` into a temp table, upserts them into `public.bands`, and
deletes rows that are no longer in the map, all in one transaction. That keeps search
in sync with the static map. Pass `--keep-stale` to skip the delete. It refuses to
sync an empty CSV.

Security: `anon` and `authenticated` get `SELECT` on `bands` plus `EXECUTE` on
`search_bands` and nothing else. RLS is enabled. Only the publishable/anon key ever
reaches the browser.

### Monthly artist sync

`pipeline/sync_artists.py` rebuilds the map from the **latest** dumps. The map holds the top artists (`--map-size`, default 155,000), most popular first, that have **at least 3 music tags**. Artists below that bar aren't on the map or in the database, so every dot has enough data to sit near similar artists.

Tags come from three free sources (`pipeline/tag_sources.py`):
- the artist's own MusicBrainz tags and genres (`artist.tar.xz`);
- the tags and genres of their albums, EPs and singles, credited to every artist on the release group (`release-group.tar.xz`, ~1.3 GB);
- the genres and styles of their Discogs master releases (CC0 monthly dump, `masters.xml.gz`, ~600 MB), through the Discogs link on the MusicBrainz artist.

Discogs sometimes refuses downloads from GitHub's servers (HTTP 403). The sync then tries again for about 10 minutes and, if it still can't download, uses the styles from the last download that worked. The workflow keeps those on the `discogs-styles` release (`--discogs-cache`), and the run page says when they were used. Until a run has saved one there, it uses `pipeline/fallback/discogs_styles.json.gz`: the styles of every Discogs artist from the December 2026 dump, extracted once by hand.

Each album or master adds 0.5 to a tag, up to 3 per tag, so an artist's own tags (votes × 1–1.5) still count most. A music tag is a curated genre (MusicBrainz or Discogs) or a tag matching a genre-family rule, used by at least 3 artists. In the December 2026 dumps, 481,179 artists qualify (67,702 from their own tags alone), and 155,482 of them have some popularity.

It reuses `build_musicbrainz_map.py`, so the ranking, the filters, the genre families, the exact-neighbour UMAP layout, the similar artists and the file formats are the same as above. Artists with identical tags (which UMAP puts on one spot) are first scattered into a soft cloud around the most popular of them, then pushed apart like every other dot.

Each build reports the map's quality on the run page and in `pipeline/last_sync.json`: the share of each artist's 10 nearest dots in its genre family, the share of its similar artists in its family, and how many artists sit in clumps of 20+ identical tag sets.

```bash
pip install -r pipeline/requirements.txt
# quick local test with a dump you already have; writes to a temp folder, no database
python pipeline/sync_artists.py --input data/artist.tar.xz --no-extra-tags --limit 2000 --map-size 500 --dry-run
```

| Flag | Default | Meaning |
| --- | --- | --- |
| `--map-size` | 155000 | Most artists on the map (the map file must stay under Cloudflare's 25 MiB) |
| `--min-music-tags` | 3 | Fewest music tags an artist needs |
| `--limit` | none | Stop after N artists |
| `--input` | download | Local `artist.tar.xz` (otherwise the latest dump is downloaded) |
| `--release-group` / `--discogs-masters` | download | Local album and Discogs dumps |
| `--no-extra-tags` | off | Only the artists' own tags |
| `--discogs-cache` | none | Save the Discogs styles here, and use them when Discogs refuses a download |
| `--report` | off | Only count how many artists qualify, and what each map size would hold |
| `--dry-run` | off | Everything goes to a temp folder; the database isn't touched |
| `--no-upload` | off | Write the files but don't touch the database (used by the workflow) |
| `--upload-from` | none | Only upsert a `bands_sync.csv.gz` |
| `--force` | off | Upload even if the map would shrink below 90% of today's |
| `--keep-dump PATH` | off | Move the downloaded artist dump to `PATH` (the workflow passes it to `build_wiki_links.py`) |

**Upload** (`--upload-from`, or a normal run without `--no-upload`):
- `psycopg2` `execute_values` upserts in batches of 5,000, with `ON CONFLICT (id)` and a commit per batch. Every row gets `tier` 1, `family` (its genre family) and `synced_at`. `wikidata_id` and `wiki_title` are left alone.
- Then rows this sync didn't write are deleted, except starred artists (the favourites foreign key is `RESTRICT`), which stay with `tier` 2: off the map, but still in the user's favourites.

**Automation** (`.github/workflows/sync-artists.yml`): on the 1st of each month at 03:00 UTC, or from *Run workflow* (optionally with a `map_size`):
1. The *build* job builds the map and looks up the map artists' English Wikipedia articles with `build_wiki_links.py`, using the dump it just downloaded and only public APIs. If Wikidata is down, the map still ships and the database keeps last month's links.
2. It checks the site with the new map (lint, unit tests, build, smoke tests).
3. It saves every row and the links as the `bands-sync` artifact (kept 30 days) and opens a pull request with the new map files and the quality numbers.
4. Merging that pull request deploys the map and starts the *apply* job, which upserts the artifact into Supabase and then writes the Wikipedia links.

*Run workflow* with `report_only` only writes the counts per map size to the run page.

The map is laid out afresh each month. Artists keep their neighbours, but the overall shape can change.

One-time setup:
1. Run `pipeline/tier2_migration.sql` in the Supabase SQL Editor (the `tier` and `synced_at` columns).
2. Add the repository secret `SUPABASE_DB_URL` with the **Session pooler** connection string (GitHub runners have no IPv6).
3. Settings → Actions → General → tick **Allow GitHub Actions to create and approve pull requests**.

Only map artists get Wikipedia links; the upload clears links for artists that leave the map.

### Sign-in and favourites

Visitors can sign in with Google (Supabase Auth) and star artists in the artist panel.
Starring while signed out starts sign-in; the star is saved when they come back
(`localStorage['mu-pending-favourite']`). Signed-in users with favourites get a
**Favourites** row under "All sounds" in the genre list that filters the map to them.
Code: `web/src/lib/useAuth.ts`, `web/src/lib/useFavourites.ts`.

### Taste centre (Releases 3a and 3b)

**Hidden since January 2027** (`SHOW_TASTE_CENTRE` in `web/src/App.tsx`): no button, T key or
"Find your own". Links people already shared still open. When shown, it works like this:

**Taste centre** in the top bar (or the T key) opens a panel built from the signed-in
user's favourites; signed out, it explains sign-in and reopens after it. With 3 or more
favourites on the map it shows:

- a glowing **"You are here"** marker at the weighted centre of the favourites, and gold
  rings round them, on the 2D map and the 3D globe (the globe has its own layout, so its
  centre is the weighted mean of the favourites' globe positions);
- the **home genre**: the most common genre family among the 25 artists nearest the
  centre, and the runner-up when it has at least 4 of them ("on the edge of …");
- the favourites, where up to 3 can be marked as **all-time favourites** (♥), which count
  twice (`favourites.top`);
- the **10 nearest artists** that aren't favourites, with "Underground only" and "Still
  active" switches; ☆ stars one, which adds it to the centre.

Release 3b adds:

- **Separate centres (T2):** when the favourites form clearly separate groups (say
  smooth jazz and melodic death metal), there is one marker per group, up to 3, instead
  of one in the empty space between them. Weighted k-means with a fixed start, so the
  same picks always give the same centres. A split needs at least 2 favourites per centre,
  centres at least 300 map units apart, and the split must explain at least 80% of the
  picks' spread (85% for 3). Tested on the real map: two or three distant tight groups
  split about 96% of the time; one tight group never does. Chips in the panel choose which
  centre's neighbours are listed.
- **Taste spread (T4):** the weighted mean distance of the favourites from their centre,
  on a 5-step scale (Focused, Close-knit, Varied, Wide-ranging, Explorer; cut-offs 60, 140,
  230 and 320 map units, about the spread of a subgenre, a genre family and the map).
- **Stretch picks (T6):** 3 artists from the favourites' `similar_ids` (loaded from
  `bands` when the panel opens) in genre families none of the favourites are in, one per
  family where possible.
- **Share links (T8):** "Share" copies (or, on phones, shares) `/?taste=<id>,<id>*,…`,
  where `*` marks an all-time favourite (up to 60 artists). Anyone opening it, signed in
  or not, sees that taste centre read-only, with "Find your own" to switch to theirs.

Opening a listed artist swaps in the artist panel; closing it returns to the taste
centre. The maths is in `web/src/lib/taste.ts` (unit-tested), the panel in
`web/src/TastePanel.tsx` and the marker in `web/src/mapLayers.ts`. Migration
`20261209000000_taste_centre.sql` adds `favourites.top` (users may update only that
column of their own rows) and the `taste_centre_created` event. **Apply it before the
front end is deployed**: the app reads `favourites.top`.

`favourites` is readable and writable only by its owner (`user_id = auth.uid()`);
`anon` has no access. One-off setup:

1. **Google Cloud Console** (project `music-universe-516715`) → Google Auth Platform →
   Clients → *Music Universe (Supabase)* (Web application). Authorised JavaScript origins
   `https://www.mymusicuniverse.com`, `https://music-universe.pages.dev`; authorised
   redirect URI `https://bgampwegdzazptfejnle.supabase.co/auth/v1/callback`. Branding:
   home page `https://www.mymusicuniverse.com`, privacy policy
   `https://www.mymusicuniverse.com/privacy`. Audience: External, In production.
2. **Supabase** → Authentication → Sign In / Providers → **Google**: enable it and paste
   the client ID and secret.
3. **Supabase** → Authentication → URL Configuration: Site URL
   `https://www.mymusicuniverse.com`; redirect URLs
   `https://www.mymusicuniverse.com/**`, `https://mymusicuniverse.com/**`,
   `https://music-universe.pages.dev/**`, `https://*.music-universe.pages.dev/**`,
   `http://localhost:5173/**`, `http://localhost:4173/**`.
4. Apply `20261204000000_create_favourites.sql`.

No GitHub secrets are needed: the Google secret lives in Supabase.

### Wikipedia links (artist bios)

The artist panel shows the first two sentences of the artist's English Wikipedia
article, fetched by the browser from the Wikipedia REST summary API
(`web/src/lib/useWikiBio.ts`, `web/src/lib/bio.ts`). The article title is stored in
`bands.wiki_title`. Artists without an article (or with a disambiguation page) get a
one-line description built from MusicBrainz data instead.

Fill or refresh the titles after applying `20261205000000_add_band_wiki.sql`; re-run
monthly to pick up new articles and renames:

```bash
.venv/bin/python build_wiki_links.py --upload    # ~3 min dump pass, then ~25 min of Wikidata requests
.venv/bin/python build_wiki_links.py --skip-dump --no-wdqs --upload   # resume from the ids in output/wiki_links.csv
.venv/bin/python build_wiki_links.py --from-csv --upload   # upload output/wiki_links.csv as is
```

It reads each mapped artist's Wikidata id from the dump's `wikidata` URL relation,
fills gaps from the Wikidata Query Service by MusicBrainz artist id (P434, 200 per
query; skip with `--no-wdqs`), looks up English titles with `wbgetentities` (50 ids per request, about one request a
second, User-Agent `MusicUniverse/1.0 (https://www.mymusicuniverse.com)`), writes
`output/wiki_links.csv` and prints coverage for all artists and the top 10,000.

### Usage events

`public.events` stores anonymous events: `panel_opened`, `bio_shown`
(`props.source` = `wiki` or `fallback`), `deep_link_opened`, `link_shared` and
`favourite_added` and `live_tab_opened` (`props`: `status`, `cached`, load time `ms`;
migration `20261206000000_events_live.sql`), each with the artist id and a timestamp,
never a user id
(`web/src/lib/track.ts`). Migration `20261208000000_events_more.sql` adds:

- `visit_started`, once per browser tab session, with `returning`, `days_since_last` and
  `link` (opened on an artist link). The browser keeps only its own last-visit time in
  localStorage (`web/src/lib/visit.ts`).
- `search_used` (`how`: `enter` or `click`), `preview_played` (`from`: `previews` or
  `live`), `similar_clicked` (`rank`), and `map_ready` (`ms` since the page started
  loading, `view`).
- `taste_centre_created` (migration `20261209000000_taste_centre.sql`): the first time a
  browser shows the user's own taste centre, with `picks`, `top` (all-time favourites),
  `centres` and `view`.
- Taste links reuse two events: `link_shared` with `kind: 'taste'` and `picks`, and
  `deep_link_opened` with `kind: 'taste'`, `picks` (on the map) and `shared`; neither has
  an artist id.

`deep_link_opened` has `props.shared`: the Share button adds `&ref=share`, which is
removed from the address on arrival. Reloads and back/forward steps aren't counted.
`favourite_added` is sent only once the star is saved (`after_sign_in` when it was
starred while signed out). `anon` and `authenticated` can only insert; read it with the
service role or the SQL editor, for example:

```sql
SELECT name, count(*) FROM public.events
WHERE created_at > now() - interval '7 days' GROUP BY 1 ORDER BY 2 DESC;
```

Page views come from Cloudflare Web Analytics (Pages project → Metrics), which needs
no code.

## 3. Frontend

```bash
cd web
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build to web/dist
npm run lint
npm test           # unit tests (Vitest, web/tests)
npm run e2e        # smoke test of the build in Chromium (Playwright, web/e2e)
```

The smoke test serves `web/dist` with `vite preview` on port 4173 (reusing one that is
already running) and stubs Supabase, so it never touches the real database. Install a
browser once with `npx playwright install chromium`. CI ("Checks") runs lint, the unit
tests, the build and the smoke test on every pull request.

### Map rendering

- **Level of detail:** zoomed out, only the ~2,500 most popular artists render as
  bright "stars" and the rest as faint dust. Each zoom level brightens 4× more artists,
  so star density on screen stays constant.
- **Genre families:** dots are colored by 16 broad families. The legend lists every
  family; click one to isolate it, or ▸ to expand its subgenres (e.g. Metal → Black,
  Thrash, Death, Doom, Sludge…) and isolate one of those.
- **Dot size = standing within the genre:** each artist is ranked by popularity
  inside its genre family (70%) and overall (30%) (`web/src/popularity.ts`). A steep
  curve keeps most dots small, so each genre's legends stand out; the biggest are drawn
  on top. The artist panel and tooltip show the tier: *Legend* (top 2% of the family),
  *Established* (top 15%), *Known* (top 50%), *Underground*. Zoomed-out "stars" and
  label priority use the same score, so a jazz or blues legend isn't hidden as dust.
- **Similar-artist lines:** selecting an artist draws lines (colored by the target's
  genre family) to the 5 artists in its "Similar artists" list, rings those artists,
  and always labels them.
- **Focus on selection:** selecting an artist by any route (map click, search,
  similar-artist row, festival list, switching 2D/3D) centres it in the unobstructed map
  area at a fixed zoom (`FOCUS_ZOOM` in 2D, `GLOBE_FOCUS_ZOOM` in 3D). That area is left
  of the artist panel on desktop, and between the search bar and the artist sheet on
  phones. The camera never zooms out to fit far-away similar artists; their lines run
  off-screen instead, so the selected artist is never lost.
- **Zoom scaling:** dots grow much more slowly than the map (capped at 1.5×), so
  neighbors separate as you zoom. Max zoom is 9. Search and similar-artist clicks fly
  to zoom 6.3, where artists inside a tight cluster are clearly apart. The flight is
  animated in `App.tsx`. It must clear the `zoomX`/`zoomY` fields that deck.gl's
  orthographic controller writes after a scroll zoom; otherwise the viewport keeps
  drawing at the old zoom.
- **Labels:** placed on the CPU by popularity, without overlaps, CJK-width aware, and
  never under the floating panels. deck.gl's GPU `CollisionFilterExtension` is
  deliberately not used; it hid every label with the current luma.gl.

### 2D / 3D toggle

The top bar switches between the flat map (default) and a globe (deck.gl
`_GlobeView`, experimental). `map_points_sphere.json` loads only the first time 3D is
opened. Each view keeps its own camera; the selection, filters, similar artists and
search are shared. On the globe:

- **Free rotation:** drag rotates the globe like a trackball in any direction,
  including over the poles, and a flick keeps it spinning briefly.
  `FreeGlobeController` (`web/src/globe.ts`) removes deck.gl's "north up" lock, which
  otherwise spins horizontal drags around the polar axis and stops short of the poles.
  deck.gl's globe zoom depends on latitude, so all screen-scale logic (dot sizes,
  labels, lift, framing, flights) uses the equator-equivalent `effectiveZoom`.
- **Arcs:** similar-artist lines become great-circle arcs.
- **Hidden far side:** far-side artists are culled in the shader
  (`GlobeBackfaceCull`, using deck.gl's `project_globe_is_occluded`) rather than
  depth-tested, so dots near the rim aren't clipped by the curving surface.
- **Lift:** artists, labels and arcs float a fixed ~8 screen pixels above the surface
  (`globeAltitude`). A fixed distance in meters magnified everything ~4× by
  perspective at deep zoom.
- **Same rules as 2D:** labels skip the far side and the floating panels, and dot
  sizes and star/dust follow an equivalent 2D zoom.

### Fame height (3D)

With **Fame height** on (the default in 3D), artists rise above the globe by their size
score (popularity within their genre, `web/src/globe.ts` `fameLiftMeters`). Underground
artists stay on the globe surface, and each genre's legends float in an outer shell up
to 35% of the radius above it. A steep curve (`s^7`) means only roughly the top few
percent rise noticeably, matching dot size.

The lift is full over the whole-globe view and eases to zero within about 3 zoom
levels (`fameLiftScale`). deck.gl sizes "pixels" by perspective relative to the
surface, so lifted artists near a close camera were magnified; flattening on approach
keeps zoomed-in reading exact.

Why fame and not age: popularity exists for every map artist. `begin_year` exists
for only 66%, and for people it is the birth year, not the start of their career.
Putting underground artists deep inside the sphere was rejected because the camera
can't enter the globe, so deep artists would always be thousands of km away and
unreadable.

### Colour key and Filters

On desktop the left of the globe has a slim key (`web/src/ColourKey.tsx`): the 8 biggest genre
families with their colours, each a click to show only that genre. A filter without a row of its
own, such as a subgenre or a festival, appears on top with an ✕. **Filters** swaps the key for four
panels, one open at a time: Genres (with subgenres), Country & type, Fame & era, Festivals.

### Country & type filters (place, artist type, status)

The **Country & type** panel (`web/src/ExplorePanel.tsx`) offers three multi-select filters
that combine with everything else.

- **Where they're from:** 8 regions, each expanding to its countries, plus "Unknown
  country". `web/src/places.ts` maps all 203 MusicBrainz country codes, including
  historical ones (SU, YU, XC, XG) and XE/XW. 87% of artists have a country.
- **Status:** *Active* or *Ended*. MusicBrainz's `ended` flag means split up for
  bands and deceased for people; 9,665 artists have ended.
- **Artist type:** Bands, Solo artists, Orchestras & choirs, Virtual & characters, and
  Other / unknown.

The pipeline writes `c` (country), `t` (type code `g`/`p`/`o`/`v`) and `d: 1` (ended)
to each point in `map_points.json`. Counts update live, each respecting the other
filters; for example Finland + Active + Bands + Metal gives 454.

### Fame & era filters

The **Fame & era** panel (`web/src/StagePanel.tsx`) offers two multi-select filters.
They combine with each other and with the genre or festival filter, and each row shows
a live count.

| Fame (rank within genre family) | Share |
| --- | --- |
| Legend | top 2% |
| Established | top 2–15% |
| Known | 15–40% |
| Cult | 40–70% |
| Underground | bottom 30% |

- **Fame** uses mid-rank percentiles for ties (`web/src/popularity.ts`). Popularity
  scores are coarse, and taking the lowest percentile of each tie group used to put 58%
  of artists in the bottom tier. Dot size is unchanged.
- **Era** (Pre-1980, 1980s–90s, 2000s, 2010s, 2020s+, Unknown) comes from the
  `b` field in `map_points.json`, written by `career_start()` in the pipeline. For bands
  it's the MusicBrainz formation year. For solo artists MusicBrainz stores a birth year,
  so the pipeline estimates birth + 20 and flags it with `e: 1`. About 34% of artists
  have no year.

### Festival filter (2027)

The **Festivals 2027** panel covers Wacken Open Air, Hellfest, Graspop Metal
Meeting, Download, Summer Breeze and Bloodstock. Selecting one highlights and labels
the announced acts that are on the map, frames them in 2D or 3D, and shows a card with
the dates, coverage ("52 of 70 announced acts are on the map"), a clickable band list,
the acts not on the map, and the official source link.

- `festivals/lineups_2027.json` holds the names exactly as announced, with source URL
  and fetch date. They were collected from the official line-up pages; Wacken's renders
  in JavaScript, so it was collected with a headless scrape.
- `festivals/overrides.json` maps misspellings on the festival pages to MusicBrainz
  ids, for example "KANONEFIEBER" → Kanonenfieber and "Dark Tranquility" → Dark
  Tranquillity.
- `build_festival_data.py` matches the names to map artists and writes
  `web/public/festivals.json`. Matching is accent-, case- and punctuation-insensitive,
  a leading "the" and "feat." credits are optional, and the metal, punk or rock
  artist wins on duplicate names. It prints a per-festival report of matches,
  ambiguous picks and acts not on the map.

To refresh a lineup, re-collect the names into `lineups_2027.json`, then:

```bash
.venv/bin/python build_festival_data.py
```

Then rebuild and deploy the site.

Some well-known acts (Edguy, Pig Destroyer, Benediction, Gutalax…) are "not on the
map" because MusicBrainz gives them only one distinct genre tag, and the map keeps
artists with at least two (`--min-tags 2`).

### Audio previews (iTunes)

Selecting an artist fetches up to 3 preview tracks from the free, keyless and
CORS-enabled iTunes Search API (`web/src/lib/itunes.ts`), in parallel with the
Supabase metadata request.

- **Matching:** results must have a `previewUrl` and an artist name that matches.
  Exact matches (case-, accent- and hyphen-insensitive) come first, then names that
  contain the band as whole words, so "Mono" ≠ "Monolord". Results are deduplicated by
  title and cached per band.
- **Player:** `web/src/lib/usePreviewPlayer.ts` drives one shared `<audio>` element.
  The first preview auto-plays, with a sticky pause: pausing turns auto-play off for
  later selections and Play turns it back on. Closing the panel pauses without changing
  that.
- **UI:** `web/src/MusicPlayer.tsx` renders the header artwork, the Top Previews list
  (with Apple Music links) and the control bar pinned to the bottom of the artist panel
  (play/pause, scrubbable progress, mute).

The search uses `attribute=artistTerm&limit=10`. For very generic names the top 10
results can all be other artists' songs that merely contain the word, and the panel
then says "No audio previews available".

### Shareable artist links

The site opens on the 3D globe. Selecting an artist sets `?artist=<MusicBrainz id>`
(plus `&view=2d` on the flat map) with `history.pushState`, so a copied URL opens the
same artist and the back button steps through artists. Older links with `&view=3d`
still open the globe. The link button next to the star copies the link on desktop and
opens the share sheet on phones. Ids are matched case-insensitively.

A first-time visitor arriving on an artist link skips the full welcome guide and gets a
one-line note on what the site is, with "How it works" to open the guide; on phones the
artist sheet opens fully. An id that isn't on the map shows "That artist link isn't on
the map" (and the guide, on a first visit).

Shared links show one site-wide preview card: Open Graph and Twitter tags in
`web/index.html` with `web/public/og-image.jpg` (1200 × 630).

Google sign-in returns to the bare site address, so `src/lib/returnTo.ts` saves the
page's `?artist=…&view=…` just before the redirect (for 15 minutes) and restores it once
the session has been read. A star tapped while signed out first explains the Google
sign-in (and that Google may name supabase.co); "Continue with Google" then saves it
after sign-in.

### Live on stage (setlist.fm)

The artist panel has **Overview | Live** tabs. Live shows the artist's 3 latest
concerts and the 5 songs played most ("Show all" opens all 10 of each), counted over the
last 40 shows that have songs (each song once per show; `tape` intros left out; case and
punctuation variants merged; covers labelled), with links to setlist.fm. Each song's ▶ looks up an iTunes preview on the
first tap. Nothing is requested until the tab is opened.

- **Server:** a Cloudflare Pages Function, `web/functions/api/live/[mbid].ts`
  (`GET /api/live/<MusicBrainz id>`), deployed with the site by `wrangler pages deploy`.
  The aggregation is in `web/functions/_lib/setlists.ts`. Type-checked by
  `tsc -p functions` as part of `npm run build`.
- **Key:** Pages project → Settings → Variables and secrets → secret
  `SETLISTFM_API_KEY` (Production). Without it the endpoint returns
  `{"status":"unavailable"}` and the tab shows its error state. setlist.fm's free API is
  for non-commercial use only: ask setlist.fm before adding ads, donations or a paid tier.
- **Cache:** each artist's summary is kept in the Cloudflare edge cache. It's fresh for
  24 hours, then refetched; if setlist.fm fails or rate-limits, the old copy (kept 7 days)
  is served with `stale: true`. An uncached artist costs 2 setlist.fm calls (pages 1
  and 2, 600 ms apart), so the ~1,440 calls/day budget covers about 700 new artists a day.
- **Responses:** `{status:"ok", total, sampleSize, from, to, recent[], topSongs[],
  artistUrl, statsUrl, cached, stale, fetchedAt}`, `{status:"empty"}` when setlist.fm has
  no record, 503 `{status:"error"}` otherwise.
- **Local testing:** after `npm run build`, run
  `npx wrangler pages dev dist --binding SETLISTFM_API_KEY=<key>`. Add
  `--binding SETLISTFM_BASE=http://127.0.0.1:<port>` to point it at a stub server instead
  of setlist.fm.

### About this map

**About this map** (the ⓘ in the top bar, or in the account menu on phones) says in three
lines what the map is for. How to read it, the two globes, the filters, and songs and
concerts are folded below (`web/src/AboutPanel.tsx`).

### Tutorial

A first visit gets three steps: every dot is an artist, search for yours, hear who sounds alike.
About → **Show the tutorial** opens all eight (`web/src/WelcomePanel.tsx`). When a screen changes,
retake the pictures: `npm run build`, `npx playwright test -c tutorial/playwright.config.ts`, then
`python3 tutorial/encode.py`, all from `web/`. If a desktop picture's size changed, update its
width and height in `WelcomePanel.tsx`.

### Text sizes and colours

Nothing is set smaller than 11 px, and reading text is at least 12 px
(`web/tests/textSizes.test.ts` checks the floor). Plain text uses one of three colours from
`web/src/index.css`: `--text` (names and headings), `--text-soft` (reading text) and
`--text-quiet` (labels and notes), all well above 4.5:1 contrast.

### Mobile web (≤767 px)

Phones get their own layout. The desktop layout is untouched and verified identical.

- **iOS viewport:** `viewport-fit=cover` and `maximum-scale=1`. `html`, `body` and the
  app shell clip overflow and use `100dvh`, so nothing can widen the page and Safari's
  address bar never hides the controls. Inputs use 16 px text so iOS doesn't auto-zoom.
  Safe-area insets pad the top bar, the floating buttons and the bottom sheets.
- **Layout:**
  - a one-line top bar: logo, search, account menu (which has About);
  - the four filter panels replaced by a floating **Filters** button (with an
    active-filter badge and Clear all) that opens one bottom sheet with tabs (Genres ·
    Country & type · Fame & era · Festivals). The tabs reuse the desktop components in
    `embedded` mode (`web/src/MobileFilterSheet.tsx`).
- **Artist panel:** a bottom sheet whose *peek* height is measured to end at the genre
  line, plus the music bar. Popularity, details and the rest appear when you expand it
  from the handle; swipe down to close. The selected artist is centred in the strip
  above the sheet.
- **3D:** the globe fits the screen's shorter side.
- **Breakpoint:** `web/src/lib/useIsMobile.ts`, shared with the CSS
  `max-width: 767px` rules.

### Performance (phones)

Label placement runs every frame while the map moves. To keep the result identical
but make it cheap:

- `lib/labelGrid.ts` replaces the all-pairs overlap test with a spatial hash.
- `lib/labelWidth.ts` caches label widths.
- On the globe, the visibility pre-check uses typed arrays aligned with the popularity
  order, and `placeGlobeLabels` inlines deck.gl's `GlobeViewport.project` (world
  direction × radius, then the pixel projection matrix, with no allocations). It was
  verified to agree with `project()` on every on/off-screen decision across 20,000
  random views.
- The highlight-ring layer looks up its few artists directly instead of filtering all
  75,000 each frame.

With a 4× CPU slowdown in an emulated iPhone, 3D rotation went from about 15 to
33 fps and 2D panning from about 15 to 40 fps. The globe download went from 2.35 MB to
0.53 MB.

### 3D on iPhones

- **Pinch without zoom inertia** (`FreeGlobeController._onPinchEnd` in `globe.ts`).
  deck.gl computes the release velocity from the last two pinch events' timestamps.
  On iPhones these can be equal, which gives an infinite velocity and throws the globe
  to its zoom limit. Flick-spin inertia is kept.
- **Label glyph atlas** (`lib/useLabelCharacters.ts`). The names use about 2,600
  distinct characters, about 1,700 of them CJK. With deck.gl's `characterSet: 'auto'`,
  the atlas was regrown mid-gesture whenever new scripts scrolled into view. Now it
  starts with the most common characters, the rest are added in idle time, and glyphs
  are 32 px instead of 64 px, a quarter of the memory.
- **Self-recovery** (`lib/useDeckRecovery.ts`). The 3D DeckGL is recreated, keeping
  the camera, if a touch gesture that must move the camera produces no update, the
  WebGL context is lost, or the map stops redrawing while the camera changes. This is
  what switching 2D → 3D used to fix by hand. A camera update with a non-finite value
  is never stored. A rebuild waits until every finger is lifted; a new map mid-gesture
  would turn the rest of a pinch into a one-finger rotation.
- **Double-tap-and-drag zoom** (`lib/useDoubleTapDragZoom.ts`, phones, 2D and 3D).
  Double-tap, hold and drag up to zoom in or down to zoom out, one level per 120 px; a
  plain double tap zooms in one level. deck.gl's own `doubleClickDragZoom` never fired
  on touch screens, because its pan recognizer claimed the second touch first. The
  hook therefore stops the second touch's events at the window, so the globe cannot
  also rotate, and cancels its touchstart, so iOS starts no text selection. Taps are
  timed with event timestamps, so the 3D redraw after the first tap cannot push the
  second tap outside the 350 ms window. The map area also has `user-select: none`;
  inputs keep text selection.

### Data caching

`web/public/_headers` lets browsers cache the data files for a day. To make sure a
deploy with new data is never hidden by a stale copy, `vite.config.ts` hashes
`map_points.json`, `map_points_sphere.json` and `festivals.json` at build time.
`web/src/dataUrl.ts` then requests them as `/<file>?v=<hash>`, so changed data gets a
new URL and unchanged data stays cached.

## Deploy (static)

Build command `npm run build`, root directory `web`, output directory `dist`. Set
`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as build-time environment variables.

- **Vercel**: `web/vercel.json` rewrites all routes to `index.html`.
- **Cloudflare Pages**: SPA fallback is automatic. `web/public/_headers` gives
  `map_points.json` a one-day cache. The ~8.4 MB file is under the 25 MB per-file limit,
  and both hosts serve it compressed (≈3.4 MB gzip).

### Custom domain

The site is served at **https://www.mymusicuniverse.com** (domain registered with
Cloudflare Registrar; DNS on Cloudflare). In the Pages project → Custom domains, both
`www.mymusicuniverse.com` and `mymusicuniverse.com` are attached (Cloudflare created the
CNAME records and certificates). A zone Redirect Rule, *Redirect root to www*, sends
`https://mymusicuniverse.com/*` to `https://www.mymusicuniverse.com/${1}` (301, query
string kept). `music-universe.pages.dev` keeps working too.

### Auto-deploy to Cloudflare Pages

`.github/workflows/deploy-pages.yml` builds `web/` and deploys it to Cloudflare Pages as
production whenever a change under `web/` lands on `main` (or on demand from the
Actions tab, "Run workflow"). The public settings (Cloudflare account ID, Pages project
name, Supabase URL and anon key) sit in the workflow's top-level `env:` block. The one
secret it needs is set once, under the GitHub repo's Settings → Secrets and variables →
Actions:

| Kind | Name | Value |
| --- | --- | --- |
| Secret | `CLOUDFLARE_API_TOKEN` | Cloudflare API token with **Cloudflare Pages: Edit** |

If it is missing, the run stops at "Check configuration" and says so.

## What git ignores

`.venv/`, `.env`, `web/.env.local`, `data/`, `output/`, `cache.db*`, `bands.json`. Never
commit the dump, generated outputs, or credentials. `web/public/map_points.json` *is*
committed on purpose.
