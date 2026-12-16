-- Where each artist's city came from: 'musicbrainz' (the monthly sync, from the artist's
-- begin area or area) or 'wikidata' (pipeline/wikidata_cities.py, from where a group
-- formed or a person was born, for artists MusicBrainz gives no city). The sync only
-- replaces MusicBrainz cities, so it does not wipe the Wikidata ones each month.
ALTER TABLE public.bands ADD COLUMN IF NOT EXISTS city_source text;

UPDATE public.bands SET city_source = 'musicbrainz'
WHERE city IS NOT NULL AND city_source IS NULL;
