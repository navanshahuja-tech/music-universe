-- Release 3a (taste centre).
-- 1. favourites.top: up to 3 favourites can be marked "all-time favourite"; they count
--    twice in the taste centre. The app keeps the limit; users may only update their
--    own rows, and only the `top` column.
-- 2. events: allow taste_centre_created {picks, top, view}, sent the first time a
--    browser shows a taste centre.
ALTER TABLE public.favourites ADD COLUMN IF NOT EXISTS top boolean NOT NULL DEFAULT false;

DROP POLICY IF EXISTS favourites_update_own ON public.favourites;
CREATE POLICY favourites_update_own
    ON public.favourites
    FOR UPDATE
    TO authenticated
    USING (user_id = (SELECT auth.uid()))
    WITH CHECK (user_id = (SELECT auth.uid()));

GRANT UPDATE (top) ON public.favourites TO authenticated;

ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_name_check;
ALTER TABLE public.events ADD CONSTRAINT events_name_check CHECK (
    name IN (
        'panel_opened',
        'bio_shown',
        'deep_link_opened',
        'link_shared',
        'favourite_added',
        'live_tab_opened',
        'visit_started',
        'search_used',
        'preview_played',
        'similar_clicked',
        'map_ready',
        'taste_centre_created'
    )
);
