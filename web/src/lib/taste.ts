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
 * with a small sorted buffer: fast enough over all 155k artists on every pick.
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

type Weighted = Placed & { weight: number }

/** T2: separate centres must be this far apart (map units; the map is ~2,000 across)… */
const CLUSTER_MIN_SEPARATION = 300
/** …and explain this share of the picks' spread (weighted sum of squared distances). */
const CLUSTER_EXPLAINED = { 2: 0.8, 3: 0.85 } as const
/** Each centre needs at least this many picks. */
const CLUSTER_MIN_PICKS = 2

const squaredDistance = (a: Placed, b: readonly [number, number]) => (a.x - b[0]) ** 2 + (a.y - b[1]) ** 2

/**
 * Weighted k-means with a deterministic farthest-point start, so the same picks always
 * give the same centres (a shared link reproduces them). Returns null if a cluster empties.
 */
export function kMeans(points: readonly Weighted[], k: number): { centres: Array<[number, number]>; assignment: number[] } | null {
  if (k < 1 || points.length < k) return null
  const overall = weightedCentre(points)
  if (!overall) return null
  const farthest = (score: (point: Weighted) => number) =>
    points.reduce((best, point, index) => (score(point) > score(points[best]) ? index : best), 0)
  const seeds = [farthest((point) => squaredDistance(point, overall))]
  while (seeds.length < k) {
    seeds.push(
      farthest((point) =>
        Math.min(...seeds.map((seed) => squaredDistance(point, [points[seed].x, points[seed].y]))),
      ),
    )
  }
  let centres: Array<[number, number]> = seeds.map((seed) => [points[seed].x, points[seed].y])
  let assignment: number[] = []
  for (let round = 0; round < 25; round += 1) {
    const next = points.map((point) => {
      let best = 0
      centres.forEach((centre, index) => {
        if (squaredDistance(point, centre) < squaredDistance(point, centres[best])) best = index
      })
      return best
    })
    const moved: Array<[number, number] | null> = centres.map((_, index) =>
      weightedCentre(points.filter((_, i) => next[i] === index)),
    )
    if (moved.some((centre) => centre === null)) return null
    const stable = next.every((value, index) => value === assignment[index])
    assignment = next
    centres = moved as Array<[number, number]>
    if (stable) break
  }
  return { centres, assignment }
}

export type TasteCluster = { centre: [number, number]; members: number[] }

/**
 * T2: one centre, or 2–3 when the picks form clearly separate groups, so mixed tastes
 * (say jazz and metal) don't get a single marker in the empty space between them.
 * Clusters are listed by total weight, largest first; `members` index into `points`.
 */
export function tasteClusters(points: readonly Weighted[]): TasteCluster[] {
  const overall = weightedCentre(points)
  if (!overall) return []
  const single = [{ centre: overall, members: points.map((_, index) => index) }]
  const total = points.reduce((sum, point) => sum + point.weight * squaredDistance(point, overall), 0)
  if (total <= 0) return single
  for (const k of [3, 2] as const) {
    if (points.length < k * CLUSTER_MIN_PICKS) continue
    const result = kMeans(points, k)
    if (!result) continue
    const members = result.centres.map((_, index) =>
      result.assignment.flatMap((cluster, i) => (cluster === index ? [i] : [])),
    )
    if (members.some((list) => list.length < CLUSTER_MIN_PICKS)) continue
    let separation = Infinity
    for (let a = 0; a < k; a += 1) {
      for (let b = a + 1; b < k; b += 1) {
        const [ax, ay] = result.centres[a]
        separation = Math.min(separation, Math.hypot(ax - result.centres[b][0], ay - result.centres[b][1]))
      }
    }
    const within = points.reduce(
      (sum, point, i) => sum + point.weight * squaredDistance(point, result.centres[result.assignment[i]]),
      0,
    )
    if (separation < CLUSTER_MIN_SEPARATION || 1 - within / total < CLUSTER_EXPLAINED[k]) continue
    const weightOf = (list: number[]) => list.reduce((sum, i) => sum + points[i].weight, 0)
    return result.centres
      .map((centre, index) => ({ centre, members: members[index] }))
      .sort((a, b) => weightOf(b.members) - weightOf(a.members) || b.members.length - a.members.length)
  }
  return single
}

/** T4: taste spread steps, by the picks' weighted mean distance from the overall centre. */
export const SPREAD_STEPS = ['Focused', 'Close-knit', 'Varied', 'Wide-ranging', 'Explorer'] as const
/** Upper bounds (map units), from the map: a subgenre ~30–110, a family ~150–240, the whole map ~350. */
const SPREAD_LIMITS = [60, 140, 230, 320]

export function tasteSpread(points: readonly Weighted[]): number | null {
  const centre = weightedCentre(points)
  if (!centre) return null
  let sum = 0
  let total = 0
  for (const point of points) {
    if (!(point.weight > 0)) continue
    sum += point.weight * Math.sqrt(squaredDistance(point, centre))
    total += point.weight
  }
  const mean = sum / total
  const step = SPREAD_LIMITS.findIndex((limit) => mean < limit)
  return step < 0 ? SPREAD_STEPS.length - 1 : step
}

export const STRETCH_COUNT = 3

export type StretchPick<T> = { band: T; via: string }

/**
 * T6: artists similar to one of the picks (its `similar_ids`) but in a genre family none
 * of the picks are in, as bridges out of the comfort zone. Ranked by how many picks list them, then
 * how high, then popularity; at most one per family while there are enough families.
 */
export function stretchPicks<T extends { id: string; f: string; p: number }>(
  picks: ReadonlyArray<{ id: string; f: string }>,
  similarOf: ReadonlyMap<string, readonly string[]>,
  lookup: (id: string) => T | undefined,
  count = STRETCH_COUNT,
): Array<StretchPick<T>> {
  const pickIds = new Set(picks.map((pick) => pick.id))
  const pickFamilies = new Set(picks.map((pick) => pick.f))
  const found = new Map<string, { band: T; via: string; votes: number; rank: number }>()
  for (const pick of picks) {
    ;(similarOf.get(pick.id) ?? []).forEach((id, rank) => {
      const band = lookup(id)
      if (!band || pickIds.has(id) || pickFamilies.has(band.f)) return
      const entry = found.get(id)
      if (entry) {
        entry.votes += 1
        if (rank < entry.rank) Object.assign(entry, { rank, via: pick.id })
      } else {
        found.set(id, { band, via: pick.id, votes: 1, rank })
      }
    })
  }
  const ranked = [...found.values()].sort(
    (a, b) => b.votes - a.votes || a.rank - b.rank || b.band.p - a.band.p || a.band.id.localeCompare(b.band.id),
  )
  const chosen: typeof ranked = []
  const families = new Set<string>()
  for (const entry of ranked) {
    if (chosen.length >= count) break
    if (families.has(entry.band.f)) continue
    families.add(entry.band.f)
    chosen.push(entry)
  }
  for (const entry of ranked) {
    if (chosen.length >= count) break
    if (!chosen.includes(entry)) chosen.push(entry)
  }
  return chosen.map(({ band, via }) => ({ band, via }))
}

/** T8: most picks a share link carries (about 2,200 characters). */
export const MAX_SHARED_PICKS = 60
const MBID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** `?taste=` value: pick ids separated by commas, all-time favourites ending in `*`. */
export function encodeTaste(picks: ReadonlyArray<{ id: string; top: boolean }>): string {
  return picks
    .slice(0, MAX_SHARED_PICKS)
    .map((pick) => `${pick.id}${pick.top ? '*' : ''}`)
    .join(',')
}

/** Reads a `?taste=` value; ignores anything that isn't a MusicBrainz id. */
export function decodeTaste(value: string): { ids: string[]; top: Set<string> } {
  const ids: string[] = []
  const top = new Set<string>()
  for (const part of value.split(',')) {
    const raw = part.trim().toLowerCase()
    const isTop = raw.endsWith('*')
    const id = isTop ? raw.slice(0, -1) : raw
    if (!MBID.test(id) || ids.includes(id)) continue
    if (ids.length >= MAX_SHARED_PICKS) break
    ids.push(id)
    if (isTop && top.size < MAX_TOP) top.add(id)
  }
  return { ids, top }
}
