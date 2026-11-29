/** Point as stored in public/map_points.json. */
export type RawMapPoint = {
  id: string
  name: string
  x: number
  y: number
  g: string
  f: string
  p: number
  /** Year the act started (groups: formation; persons: birth + 20, see `e`). */
  b?: number
  /** 1 when `b` is estimated from a birth year. */
  e?: number
  /** Country code, artist type code, 1 when ended (see build_musicbrainz_map.py). */
  c?: string
  t?: string
  d?: number
}

/** Share of the size score that comes from rank within the genre family. */
const FAMILY_WEIGHT = 0.7

/**
 * Percentile (0 = least, 1 = most popular) of each point's `p` within `points`.
 * Ties share the lowest percentile of their group, so equal scores get equal sizes.
 */
function percentiles<T extends { p: number }>(points: T[]): Map<T, number> {
  const sorted = [...points].sort((a, b) => a.p - b.p)
  const result = new Map<T, number>()
  const last = Math.max(1, sorted.length - 1)
  let groupStart = 0
  sorted.forEach((point, index) => {
    if (index > 0 && point.p !== sorted[index - 1].p) groupStart = index
    result.set(point, groupStart / last)
  })
  return result
}

/**
 * Percentile with ties at the middle of their group (mid-rank). Popularity scores
 * are coarse (27% of artists share a handful of low values), so the lowest-of-group
 * rule above would push over half of every genre into the bottom tier.
 */
function midRankPercentiles<T extends { p: number }>(points: T[]): Map<T, number> {
  const sorted = [...points].sort((a, b) => a.p - b.p)
  const result = new Map<T, number>()
  const last = Math.max(1, sorted.length - 1)
  let start = 0
  for (let index = 0; index <= sorted.length; index += 1) {
    if (index === sorted.length || (index > start && sorted[index].p !== sorted[start].p)) {
      const middle = (start + index - 1) / 2 / last
      for (let k = start; k < index; k += 1) result.set(sorted[k], middle)
      start = index
    }
  }
  return result
}

export type PopularityRank = {
  /** Mid-rank percentile within the artist's genre family (0–1), for fame tiers. */
  familyPercentile: number
  /** Size score (0–1): 70% family rank + 30% overall rank (lowest-of-tie ranks). */
  sizeScore: number
}

/**
 * Rank every artist inside its own genre family, so a jazz or blues legend reads as
 * a legend even though those genres collect far fewer tag votes than rock.
 */
export function rankPopularity(points: RawMapPoint[]): Map<string, PopularityRank> {
  const global = percentiles(points)
  const byFamily = new Map<string, RawMapPoint[]>()
  for (const point of points) {
    const family = byFamily.get(point.f) ?? []
    family.push(point)
    byFamily.set(point.f, family)
  }
  const ranks = new Map<string, PopularityRank>()
  for (const family of byFamily.values()) {
    const withinFamily = percentiles(family)
    const tierRank = midRankPercentiles(family)
    for (const point of family) {
      ranks.set(point.id, {
        familyPercentile: tierRank.get(point) ?? 0,
        sizeScore:
          FAMILY_WEIGHT * (withinFamily.get(point) ?? 0) +
          (1 - FAMILY_WEIGHT) * (global.get(point) ?? 0),
      })
    }
  }
  return ranks
}

/** Fame tiers by percentile within the genre family, most famous first. */
export const FAME_TIERS = [
  { id: 'legend', label: 'Legend', min: 0.98, hint: 'Top 2%' },
  { id: 'established', label: 'Established', min: 0.85, hint: 'Top 2–15%' },
  { id: 'known', label: 'Known', min: 0.6, hint: 'Top 15–40%' },
  { id: 'cult', label: 'Cult', min: 0.3, hint: 'Top 40–70%' },
  { id: 'underground', label: 'Underground', min: 0, hint: 'Bottom 30%' },
] as const

export function fameTierIndex(familyPercentile: number): number {
  const index = FAME_TIERS.findIndex((tier) => familyPercentile >= tier.min)
  return index < 0 ? FAME_TIERS.length - 1 : index
}

/** Eras by the year the act started, oldest first; the last entry is "Unknown". */
export const ERAS = [
  { id: 'pre-1980', label: 'Pre-1980', from: -Infinity, to: 1979 },
  { id: '1980s-90s', label: '1980s–90s', from: 1980, to: 1999 },
  { id: '2000s', label: '2000s', from: 2000, to: 2009 },
  { id: '2010s', label: '2010s', from: 2010, to: 2019 },
  { id: '2020s', label: '2020s+', from: 2020, to: Infinity },
  { id: 'unknown', label: 'Unknown', from: NaN, to: NaN },
] as const

export const UNKNOWN_ERA = ERAS.length - 1

export function eraIndex(year: number | undefined): number {
  if (year === undefined || !Number.isFinite(year)) return UNKNOWN_ERA
  const index = ERAS.findIndex((era) => year >= era.from && year <= era.to)
  return index < 0 ? UNKNOWN_ERA : index
}

/** "Formed 1981 · 1980s–90s" or "Started ≈2004 (est. from birth year) · 2000s". */
export function eraDescription(year: number | undefined, estimated: boolean): string {
  if (year === undefined) return 'Start year unknown'
  const era = ERAS[eraIndex(year)].label
  return estimated
    ? `Started ≈${year} (est. from birth year) · ${era}`
    : `Formed ${year} · ${era}`
}

export type PopularityTier = { label: string; detail: string }

/** Human-readable standing within the genre family, for tooltips and the artist panel. */
export function popularityTier(familyPercentile: number, familyLabel: string): PopularityTier {
  const top = Math.max(1, Math.round((1 - familyPercentile) * 100))
  const tier = FAME_TIERS[fameTierIndex(familyPercentile)]
  const detail =
    tier.id === 'underground' ? `${familyLabel} deep cut` : `Top ${top}% of ${familyLabel}`
  return { label: tier.label, detail }
}
