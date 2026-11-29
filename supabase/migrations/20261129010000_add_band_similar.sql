-- Most similar artists (MusicBrainz ids), computed by build_musicbrainz_map.py from
-- cosine similarity of the full tag vectors. The 2D map is only an approximation,
-- so the artist panel uses this list for "similar artists".
ALTER TABLE public.bands
    ADD COLUMN IF NOT EXISTS similar_ids text[] NOT NULL DEFAULT '{}';
