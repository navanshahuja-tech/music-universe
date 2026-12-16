-- Artist home city, filled by the monthly sync (pipeline/sync_artists.py) from the
-- MusicBrainz begin area (birthplace or where a group formed), else the area the
-- artist is based in, when that is a city-level area (artist_area.py). NULL when
-- MusicBrainz only knows a country or less.
-- city_mbid is the MusicBrainz area id, for looking up coordinates later (MusicBrainz
-- areas have none).
-- Nullable and unread by the site, so applying it changes nothing visible. It must be
-- applied before the next sync's upload, which writes both columns.
ALTER TABLE public.bands ADD COLUMN IF NOT EXISTS city text;
ALTER TABLE public.bands ADD COLUMN IF NOT EXISTS city_mbid text;
