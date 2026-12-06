import { normalizeHyphens } from './itunes'

/**
 * A YouTube search for one song by an artist. Exact video links would need the YouTube
 * Data API (about 100 searches a day on the free quota), and the search's first result
 * is nearly always the official video anyway.
 */
export function youTubeSearchUrl(artist: string, song: string): string {
  const query = normalizeHyphens(`${artist} ${song}`).replace(/\s+/g, ' ').trim()
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
}
