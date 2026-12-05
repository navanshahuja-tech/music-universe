import type { MapPoint } from '../mapLayers'

/** A search hit, as returned by the Supabase `search_bands` RPC or the offline index. */
export type SearchResult = {
  id: string
  name: string
  primary_genre: string
  x: number
  y: number
  popularity: number
}

/** Lower-case, accent-free form of a name, for matching. */
export function normalizeName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .trim()
}

export function toSearchResult(band: MapPoint): SearchResult {
  return {
    id: band.id,
    name: band.name,
    primary_genre: band.g,
    x: band.x,
    y: band.y,
    popularity: band.p,
  }
}

/**
 * Static fallback search over map_points.json: prefix matches first, then substrings.
 * `index` holds [normalizeName(name), band] pairs, most popular first.
 */
export function searchLocal(
  index: ReadonlyArray<readonly [string, MapPoint]>,
  query: string,
  limit: number,
): SearchResult[] {
  const needle = normalizeName(query)
  if (!needle) return []
  const prefix: MapPoint[] = []
  const contains: MapPoint[] = []
  for (const [name, band] of index) {
    if (name.startsWith(needle)) {
      prefix.push(band)
      if (prefix.length >= limit) break
    } else if (contains.length < limit && name.includes(needle)) {
      contains.push(band)
    }
  }
  return [...prefix, ...contains].slice(0, limit).map(toSearchResult)
}
