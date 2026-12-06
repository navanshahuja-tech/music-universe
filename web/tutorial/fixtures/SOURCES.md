# Opeth fixtures for the tutorial screenshots

Real data collected on 2026-12-06, so `capture.spec.ts` can recreate the screenshots (desktop
and iPhone 13) offline:

- `opeth-band.json`: the `public.bands` row (Supabase).
- `opeth-live.json`: `/api/live/<id>` from www.mymusicuniverse.com (setlist.fm data).
- `opeth-itunes-*.json`: iTunes Search API results (trimmed to the fields the app reads).
- `opeth-wikipedia.json`: Wikipedia REST summary (the thumbnail URL is replaced by a local placeholder path).
- `cover-*.jpg`: album artwork from Apple Music; `wiki-thumb.jpg`: "Opeth @ Rock Hard Festival 2017"
  from Wikimedia Commons (the image the Wikipedia summary uses).
