CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS public.bands (
    id text PRIMARY KEY,
    name text NOT NULL,
    type text NOT NULL DEFAULT '',
    country text NOT NULL DEFAULT '',
    begin_year integer,
    end_year integer,
    ended boolean NOT NULL DEFAULT false,
    primary_genre text NOT NULL,
    tags text[] NOT NULL DEFAULT '{}',
    x double precision NOT NULL,
    y double precision NOT NULL,
    popularity bigint NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS bands_name_trgm_idx
    ON public.bands USING gin (name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS bands_popularity_desc_idx
    ON public.bands (popularity DESC);

ALTER TABLE public.bands ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bands_public_read ON public.bands;
CREATE POLICY bands_public_read
    ON public.bands
    FOR SELECT
    TO anon, authenticated
    USING (true);

GRANT USAGE ON SCHEMA public TO anon, authenticated;
REVOKE ALL ON public.bands FROM anon, authenticated;
GRANT SELECT ON public.bands TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.search_bands(query_text text, max_results int)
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
    WHERE nullif(btrim(query_text), '') IS NOT NULL
      AND (
          b.name % btrim(query_text)
          OR b.name ILIKE '%' || replace(replace(btrim(query_text), '%', '\%'), '_', '\_') || '%'
      )
    ORDER BY similarity(b.name, btrim(query_text)) DESC, b.popularity DESC
    LIMIT greatest(1, least(coalesce(max_results, 6), 25));
$function$;

REVOKE ALL ON FUNCTION public.search_bands(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_bands(text, integer) TO anon, authenticated;
