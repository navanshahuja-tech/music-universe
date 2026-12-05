-- PR 6 (analytics): allow the events that measure the PRD's metrics.
--   visit_started   once per browser tab session: {returning, days_since_last, link}
--   search_used     a search result was opened: {how: enter | click}
--   preview_played  a preview was started by a tap: {from: previews | live}
--   similar_clicked a similar artist was opened from the panel: {rank}
--   map_ready       the first map is on screen: {ms, view}
-- deep_link_opened now also carries {shared} and isn't sent on reloads.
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
        'map_ready'
    )
);
