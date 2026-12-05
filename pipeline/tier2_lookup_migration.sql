-- Tier 2 on the map (run after tier2_migration.sql). Safe to run more than once.
--
-- * family: the genre family (rock, metal, ...) the sync gives each artist, so the
--   map can colour Tier 2 dots without loading their tags.
-- * A spatial index for Tier 2, so get_tier2_in_box answers in milliseconds for any
--   area. The (tier, x, y) btree from tier2_migration.sql scans a whole x strip and
--   times out on wide boxes.
-- * get_tier2_in_box also returns family, and returns at most 1000 rows (the API's
--   row cap), most popular first.

ALTER TABLE public.bands ADD COLUMN IF NOT EXISTS family text;

CREATE INDEX IF NOT EXISTS idx_bands_tier2_point
    ON public.bands USING gist (point(x, y))
    WHERE tier = 2;

-- The return type changes, so the old function has to go first.
DROP FUNCTION IF EXISTS public.get_tier2_in_box(float, float, float, float, int);

CREATE FUNCTION public.get_tier2_in_box(
    min_x float,
    max_x float,
    min_y float,
    max_y float,
    row_limit int DEFAULT 1000
)
RETURNS TABLE (
    id text,
    name text,
    primary_genre text,
    family text,
    x double precision,
    y double precision,
    popularity bigint
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
    SELECT b.id, b.name, b.primary_genre, b.family, b.x, b.y, b.popularity
    FROM public.bands AS b
    WHERE b.tier = 2
      AND point(b.x, b.y) <@ box(point(min_x, min_y), point(max_x, max_y))
    ORDER BY b.popularity DESC, b.id
    LIMIT greatest(1, least(coalesce(row_limit, 1000), 1000));
$function$;

REVOKE ALL ON FUNCTION public.get_tier2_in_box(float, float, float, float, int) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_tier2_in_box(float, float, float, float, int) TO anon, authenticated;

ANALYZE public.bands;
