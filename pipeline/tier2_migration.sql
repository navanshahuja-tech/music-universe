-- Columns for the monthly artist sync (pipeline/sync_artists.py). Safe to run more than once.
--
-- tier 1: on the map (web/public/map_points.json); tier 2: a starred artist that
--   dropped off the map (kept because favourites reference it).
-- synced_at: when the monthly sync last wrote the row, so it can remove artists that
--   dropped out.
-- family: the artist's genre family.

ALTER TABLE public.bands
    ADD COLUMN IF NOT EXISTS tier smallint NOT NULL DEFAULT 2,
    ADD COLUMN IF NOT EXISTS synced_at timestamptz,
    ADD COLUMN IF NOT EXISTS family text;

-- Before the first sync, every artist in the table is on the map.
UPDATE public.bands SET tier = 1 WHERE tier = 2 AND synced_at IS NULL;
