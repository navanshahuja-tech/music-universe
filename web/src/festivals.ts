import { dataUrl } from './dataUrl'

/** A festival edition from public/festivals.json (built by build_festival_data.py). */
export type Festival = {
  id: string
  name: string
  edition: number
  dates: string
  location: string
  /** Official lineup page the names were collected from. */
  url: string
  /** Date the lineup was collected (YYYY-MM-DD). */
  updated: string
  /** Number of acts announced on the official page. */
  announced: number
  /** MusicBrainz ids of announced acts that are on the map. */
  artists: string[]
  /** Announced acts that are not on the map, as written on the lineup page. */
  unmatched: string[]
}

let request: Promise<Festival[]> | null = null

/** Fetches the festival lineups once; later calls share the same request. */
export function loadFestivals(): Promise<Festival[]> {
  request ??= fetch(dataUrl('festivals.json'))
    .then((response) => {
      if (!response.ok) throw new Error(`Could not load festivals (${response.status})`)
      return response.json() as Promise<Festival[]>
    })
    .catch((error: unknown) => {
      request = null
      throw error
    })
  return request
}

export function formatUpdated(date: string): string {
  const parsed = new Date(`${date}T00:00:00`)
  return Number.isNaN(parsed.getTime())
    ? date
    : parsed.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
