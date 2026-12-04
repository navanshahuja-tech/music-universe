-- Anonymous product events (artist panel opens, bios, shared links, favourites).
-- Insert-only for the public site: nobody can read, change or delete rows through
-- the API. No user id or IP address is stored.
CREATE TABLE IF NOT EXISTS public.events (
    id bigserial PRIMARY KEY,
    name text NOT NULL CHECK (
        name IN ('panel_opened', 'bio_shown', 'deep_link_opened', 'link_shared', 'favourite_added')
    ),
    artist_id text CHECK (artist_id IS NULL OR length(artist_id) <= 64),
    props jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (pg_column_size(props) < 512),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS events_name_created_idx ON public.events (name, created_at DESC);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS events_insert_public ON public.events;
CREATE POLICY events_insert_public
    ON public.events
    FOR INSERT
    TO anon, authenticated
    WITH CHECK (true);

REVOKE ALL ON public.events FROM anon, authenticated;
GRANT INSERT (name, artist_id, props) ON public.events TO anon, authenticated;
GRANT USAGE ON SEQUENCE public.events_id_seq TO anon, authenticated;
