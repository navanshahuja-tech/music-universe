-- Everything an /artist/<slug> page shows, in one request: the artist, the similar
-- artists (most similar first), and the artists those lead to (the ones that several of
-- them name first). web/functions/artist/[slug].ts calls it. Three separate requests
-- took about a second each from the US, as the database is in Singapore.
--
-- Read-only, and SECURITY INVOKER: it can read only what the caller already can.
CREATE OR REPLACE FUNCTION public.artist_page(artist_id text)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH artist AS (
    SELECT b.* FROM public.bands b WHERE b.id = artist_page.artist_id
  ),
  near AS (
    SELECT b.id, b.name, b.type, b.country, b.begin_year, b.end_year, b.ended,
           b.primary_genre, b.tags, b.similar_ids, s.position
    FROM artist a
    CROSS JOIN LATERAL unnest(a.similar_ids) WITH ORDINALITY AS s(id, position)
    JOIN public.bands b ON b.id = s.id
  ),
  further AS (
    SELECT u.id, count(*) AS votes, min(n.position) AS first
    FROM near n
    CROSS JOIN LATERAL unnest(n.similar_ids) AS u(id)
    WHERE u.id <> artist_page.artist_id AND u.id NOT IN (SELECT near.id FROM near)
    GROUP BY u.id
    ORDER BY votes DESC, first, u.id
    LIMIT 40
  )
  SELECT jsonb_build_object(
    'artist', jsonb_build_object(
      'id', a.id, 'name', a.name, 'type', a.type, 'country', a.country,
      'begin_year', a.begin_year, 'end_year', a.end_year, 'ended', a.ended,
      'primary_genre', a.primary_genre, 'tags', a.tags, 'city', a.city, 'wiki_title', a.wiki_title
    ),
    'similar', coalesce(
      (SELECT jsonb_agg(to_jsonb(n) - 'similar_ids' - 'position' ORDER BY n.position) FROM near n),
      '[]'::jsonb
    ),
    'more', coalesce(
      (SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name) ORDER BY f.votes DESC, f.first, f.id)
       FROM further f JOIN public.bands b ON b.id = f.id),
      '[]'::jsonb
    )
  )
  FROM artist a;
$$;

REVOKE ALL ON FUNCTION public.artist_page(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.artist_page(text) TO anon, authenticated;
