-- Release 2: allow the Live tab's analytics event. The column CHECK created with the
-- table is named events_name_check by Postgres; replace it with the longer list.
ALTER TABLE public.events DROP CONSTRAINT IF EXISTS events_name_check;
ALTER TABLE public.events ADD CONSTRAINT events_name_check CHECK (
    name IN (
        'panel_opened',
        'bio_shown',
        'deep_link_opened',
        'link_shared',
        'favourite_added',
        'live_tab_opened'
    )
);
