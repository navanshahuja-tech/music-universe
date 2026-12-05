import { useMemo } from 'react'
import type { MapPoint } from '../mapLayers'
import {
  HOME_SAMPLE,
  homeGenre,
  MIN_PICKS,
  nearbyArtists,
  nearestTo,
  stretchPicks,
  tasteClusters,
  tasteSpread,
  TOP_WEIGHT,
  weightedCentre,
  weightedGlobeCentre,
  type HomeGenre,
  type NearFilters,
  type StretchPick,
} from './taste'
import { useSimilarIds } from './useSimilarIds'

export type TasteCentre = {
  /** Position on the 2D map. */
  centre: [number, number]
  /** [lon, lat] on the globe, once the globe has loaded. */
  globe: [number, number] | null
  members: MapPoint[]
  home: HomeGenre | null
}

export type TasteView = {
  /** Picks that are on the map, by name. */
  picks: MapPoint[]
  top: ReadonlySet<string>
  /** One centre, or 2–3 for clearly separate groups (T2); empty below MIN_PICKS. */
  centres: TasteCentre[]
  /** The centre of all the picks (for framing them all and for the spread). */
  overall: { centre: [number, number]; globe: [number, number] | null } | null
  /** Index into SPREAD_STEPS (T4). */
  spread: number | null
  /** Nearest artists to the active centre that aren't picks (T5). */
  nearby: MapPoint[]
  /** Similar artists in other genre families (T6). */
  stretch: Array<StretchPick<MapPoint>>
}

type Options = {
  bands: MapPoint[]
  bandsById: ReadonlyMap<string, MapPoint>
  /** The picks: the user's favourites, or the ids from a shared `?taste=` link. */
  ids: readonly string[]
  top: ReadonlySet<string>
  globePositions: ReadonlyMap<string, [number, number]> | null
  filters: NearFilters
  /** Index of the centre whose neighbours are listed. */
  activeCentre: number
  /** The panel is open: only then are neighbours listed and similar artists loaded. */
  enabled: boolean
}

/** Everything the taste centre panel and the map markers show (PRD T1–T6, T10). */
export function useTaste({
  bands,
  bandsById,
  ids,
  top,
  globePositions,
  filters,
  activeCentre,
  enabled,
}: Options): TasteView {
  const picks = useMemo(
    () =>
      ids
        .map((id) => bandsById.get(id))
        .filter((band): band is MapPoint => band !== undefined)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [bandsById, ids],
  )

  const shape = useMemo(() => {
    if (picks.length < MIN_PICKS) return null
    const weight = (band: MapPoint) => (top.has(band.id) ? TOP_WEIGHT : 1)
    const points = picks.map((band) => ({ x: band.x, y: band.y, weight: weight(band) }))
    const centre = weightedCentre(points)
    if (!centre) return null
    const clusters = tasteClusters(points).map(({ centre: clusterCentre, members }) => ({
      centre: clusterCentre,
      members: members.map((index) => picks[index]),
      home: homeGenre(nearestTo(bands, clusterCentre, HOME_SAMPLE)),
    }))
    return { centre, clusters, spread: tasteSpread(points), weight }
  }, [bands, picks, top])

  const globeOf = useMemo(
    () =>
      (members: MapPoint[], weight: (band: MapPoint) => number): [number, number] | null => {
        if (!globePositions) return null
        return weightedGlobeCentre(
          members.flatMap((band) => {
            const position = globePositions.get(band.id)
            return position ? [{ lon: position[0], lat: position[1], weight: weight(band) }] : []
          }),
        )
      },
    [globePositions],
  )

  const centres = useMemo<TasteCentre[]>(
    () =>
      shape
        ? shape.clusters.map((cluster) => ({ ...cluster, globe: globeOf(cluster.members, shape.weight) }))
        : [],
    [globeOf, shape],
  )
  const overall = useMemo(
    () => (shape ? { centre: shape.centre, globe: globeOf(picks, shape.weight) } : null),
    [globeOf, picks, shape],
  )

  const active = centres[Math.min(activeCentre, centres.length - 1)]
  const pickIds = useMemo(() => new Set(picks.map((band) => band.id)), [picks])
  const nearby = useMemo(
    () => (enabled && active ? nearbyArtists(bands, active.centre, pickIds, filters) : []),
    [active, bands, enabled, filters, pickIds],
  )

  const similar = useSimilarIds(enabled && shape ? picks.map((band) => band.id) : [])
  const stretch = useMemo(
    () =>
      enabled && shape
        ? stretchPicks(
            picks.map((band) => ({ id: band.id, f: band.f })),
            similar,
            (id) => bandsById.get(id),
          )
        : [],
    [bandsById, enabled, picks, shape, similar],
  )

  return { picks, top, centres, overall, spread: shape?.spread ?? null, nearby, stretch }
}
