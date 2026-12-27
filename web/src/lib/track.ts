import { supabase } from './supabase'

export type TrackEvent =
  | 'panel_opened'
  | 'bio_shown'
  | 'deep_link_opened'
  | 'link_shared'
  | 'favourite_added'
  | 'live_tab_opened'
  | 'visit_started'
  | 'search_used'
  | 'preview_played'
  | 'similar_clicked'
  | 'map_ready'
  | 'taste_centre_created'

/** Search engines open every artist page; counted, they would drown out the visitors. */
export const isCrawler = (userAgent: string) =>
  /(?:bot[/;)]|bot$)|crawl|spider|slurp|headless|lighthouse|google-inspectiontool|facebookexternalhit/i.test(userAgent)

/**
 * Anonymous, fire-and-forget usage event (public.events is insert-only; no user id
 * is sent). Never throws and never blocks the UI.
 */
export function track(
  name: TrackEvent,
  artistId?: string,
  props?: Record<string, string | number | boolean>,
): void {
  const client = supabase
  if (!client || isCrawler(navigator.userAgent)) return
  try {
    void client
      .from('events')
      .insert({ name, artist_id: artistId ?? null, props: props ?? {} })
      .then(
        () => undefined,
        () => undefined,
      )
  } catch {
    // Analytics must never break the site.
  }
}
