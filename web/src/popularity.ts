/** Point as stored in public/map_points.json. */
export type RawMapPoint = {
  id: string
  name: string
  x: number
  y: number
  g: string
  f: string
  p: number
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

export type PopularityRank = {
  /** Percentile within the artist's genre family (0–1). */
  familyPercentile: number
  /** Size score (0–1): 70% family rank + 30% overall rank. */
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
    for (const point of family) {
      const familyPercentile = withinFamily.get(point) ?? 0
      ranks.set(point.id, {
        familyPercentile,
        sizeScore:
          FAMILY_WEIGHT * familyPercentile + (1 - FAMILY_WEIGHT) * (global.get(point) ?? 0),
      })
    }
  }
  return ranks
}

export type PopularityTier = { label: string; detail: string }

/** Human-readable standing within the genre family, for tooltips and the artist panel. */
export function popularityTier(familyPercentile: number, familyLabel: string): PopularityTier {
  const top = Math.max(1, Math.round((1 - familyPercentile) * 100))
  const detail = `Top ${top}% of ${familyLabel}`
  if (familyPercentile >= 0.98) return { label: 'Legend', detail }
  if (familyPercentile >= 0.85) return { label: 'Established', detail }
  if (familyPercentile >= 0.5) return { label: 'Known', detail }
  return { label: 'Underground', detail: `${familyLabel} deep cut` }
}
