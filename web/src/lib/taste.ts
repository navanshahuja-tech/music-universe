/**
 * Taste centre (PRD Release 3a, T1, T3, T5, T10): a personal point on the map built from
 * the signed-in user's starred favourites. Pure functions, so they can be unit-tested.
 */
import { FAME_TIERS } from '../popularity'

/** Fewest favourites that make a taste centre. */
export const MIN_PICKS = 3
/** Picks the user can mark as an all-time favourite; each counts twice. */
export const MAX_TOP = 3
export const TOP_WEIGHT = 2
/** Artists listed under "Near your centre". */
export const NEAR_COUNT = 10
/** Artists around the centre that decide its home genre. */
export const HOME_SAMPLE = 25
/** The second genre family is named ("on the edge of …") when it has this many of the sample. */
const EDGE_MIN = 4

export const UNDERGROUND_TIER = FAME_TIERS.findIndex((tier) => tier.id === 'underground')

type Placed = { x: number; y: number }

/** T1: weighted mean of the picks' map positions; null with no picks. */
export function weightedCentre(picks: ReadonlyArray<Placed & { weight: number }>): [number, number] | null {
  let x = 0
  let y = 0
  let total = 0
  for (const pick of picks) {
    if (!(pick.weight > 0)) continue
    x += pick.x * pick.weight
    y += pick.y * pick.weight
    total += pick.weight
  }
  return total > 0 ? [x / total, y / total] : null
}

/**
 * The `count` items nearest to `centre` that pass `keep`, nearest first. A single pass
 * with a small sorted buffer: fast enough over all 75k artists on every pick.
 */
export function nearestTo<T extends Placed>(
  items: readonly T[],
  centre: readonly [number, number],
  count: number,
  keep: (item: T) => boolean = () => true,
): T[] {
  if (count <= 0) return []
  const found: Array<{ item: T; distance: number }> = []
  for (const item of items) {
    const distance = (item.x - centre[0]) ** 2 + (item.y - centre[1]) ** 2
    if (found.length === count && distance >= found[count - 1].distance) continue
    if (!keep(item)) continue
    let index = found.length
    while (index > 0 && found[index - 1].distance > distance) index -= 1
    found.splice(index, 0, { item, distance })
    if (found.length > count) found.pop()
  }
  return found.map((entry) => entry.item)
}

export type HomeGenre = { main: string; edge: string | null }

/**
 * T3: the genre family most common among the artists nearest the centre, and the
 * runner-up when it is common enough to say the centre is "on the edge of" it.
 * Ties go to the family met first (the nearer one).
 */
export function homeGenre(nearby: ReadonlyArray<{ f: string }>): HomeGenre | null {
  if (!nearby.length) return null
  const counts = new Map<string, number>()
  for (const band of nearby) counts.set(band.f, (counts.get(band.f) ?? 0) + 1)
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1])
  const [main, second] = ranked
  return {
    main: main[0],
    edge: second && second[1] >= EDGE_MIN ? second[0] : null,
  }
}

export type NearFilters = { underground: boolean; active: boolean }

/** T5: the nearest artists to the centre that aren't picks, with the two switches. */
export function nearbyArtists<T extends Placed & { id: string; ft: number; d?: number }>(
  bands: readonly T[],
  centre: readonly [number, number],
  pickIds: ReadonlySet<string>,
  filters: NearFilters,
  count = NEAR_COUNT,
): T[] {
  return nearestTo(
    bands,
    centre,
    count,
    (band) =>
      !pickIds.has(band.id) &&
      (!filters.underground || band.ft === UNDERGROUND_TIER) &&
      (!filters.active || !band.d),
  )
}

/**
 * T10: the centre on the 3D globe. The globe has its own layout, so this is the
 * weighted mean direction of the picks' [lon, lat], as [lon, lat]; null if undefined.
 */
export function weightedGlobeCentre(
  picks: ReadonlyArray<{ lon: number; lat: number; weight: number }>,
): [number, number] | null {
  let x = 0
  let y = 0
  let z = 0
  for (const { lon, lat, weight } of picks) {
    if (!(weight > 0)) continue
    const phi = (lat * Math.PI) / 180
    const lambda = (lon * Math.PI) / 180
    x += weight * Math.cos(phi) * Math.cos(lambda)
    y += weight * Math.cos(phi) * Math.sin(lambda)
    z += weight * Math.sin(phi)
  }
  const length = Math.hypot(x, y, z)
  if (length < 1e-9) return null
  return [(Math.atan2(y, x) * 180) / Math.PI, (Math.asin(z / length) * 180) / Math.PI]
}
