-- Favourite artists per signed-in user (Supabase Auth, Google sign-in).
-- Each user can only see, add and remove their own rows.
CREATE TABLE IF NOT EXISTS public.favourites (
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    band_id text NOT NULL REFERENCES public.bands (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, band_id)
);

ALTER TABLE public.favourites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS favourites_select_own ON public.favourites;
CREATE POLICY favourites_select_own
    ON public.favourites
    FOR SELECT
    TO authenticated
    USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS favourites_insert_own ON public.favourites;
CREATE POLICY favourites_insert_own
    ON public.favourites
    FOR INSERT
    TO authenticated
    WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS favourites_delete_own ON public.favourites;
CREATE POLICY favourites_delete_own
    ON public.favourites
    FOR DELETE
    TO authenticated
    USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON public.favourites FROM anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.favourites TO authenticated;
