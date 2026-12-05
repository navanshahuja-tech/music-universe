-- Two-tier artists (pipeline/sync_artists.py). Safe to run more than once.
--
-- tier 1: on the map (web/public/map_points.json); tier 2: in the database only.
-- synced_at: when the monthly sync last wrote the row, so it can remove artists that
-- dropped out (except starred ones, which stay as tier 2).

ALTER TABLE public.bands
    ADD COLUMN IF NOT EXISTS tier smallint NOT NULL DEFAULT 2,
    ADD COLUMN IF NOT EXISTS synced_at timestamptz;

-- Before the first sync, every artist in the table is on the map.
UPDATE public.bands SET tier = 1 WHERE tier = 2 AND synced_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_bands_tier_xy ON public.bands (tier, x, y);

-- Tier 2 artists inside a map area, most popular first (row_limit is capped at 5000).
CREATE OR REPLACE FUNCTION public.get_tier2_in_box(
    min_x float,
    max_x float,
    min_y float,
    max_y float,
    row_limit int DEFAULT 1500
)
RETURNS TABLE (
    id text,
    name text,
    primary_genre text,
    x double precision,
    y double precision,
    popularity bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
    SELECT b.id, b.name, b.primary_genre, b.x, b.y, b.popularity
    FROM public.bands AS b
    WHERE b.tier = 2
      AND b.x BETWEEN least(min_x, max_x) AND greatest(min_x, max_x)
      AND b.y BETWEEN least(min_y, max_y) AND greatest(min_y, max_y)
    ORDER BY b.popularity DESC, b.id
    LIMIT greatest(1, least(coalesce(row_limit, 1500), 5000));
$function$;

REVOKE ALL ON FUNCTION public.get_tier2_in_box(float, float, float, float, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_tier2_in_box(float, float, float, float, int) TO anon, authenticated;
