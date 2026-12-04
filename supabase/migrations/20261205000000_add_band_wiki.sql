-- English Wikipedia link per artist, filled by build_wiki_links.py from the
-- MusicBrainz dump's Wikidata relations. The artist panel fetches the article
-- summary from Wikipedia at view time; only the title is stored here.
ALTER TABLE public.bands
    ADD COLUMN IF NOT EXISTS wikidata_id text,
    ADD COLUMN IF NOT EXISTS wiki_title text;
