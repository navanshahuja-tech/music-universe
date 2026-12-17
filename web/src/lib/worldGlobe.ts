/**
 * The world globe: artists placed around their cities (map_points_world.json, built by
 * pipeline/build_world_positions.py) on a world map (world_base.json, Natural Earth).
 * The artist dots morph between the music-universe globe and this one on the GPU
 * (lib/artistPointsLayer); the helpers here mirror that motion on the CPU for the
 * camera, which follows the selected artist.
 */
import { morphProgress } from './artistPointsLayer'

export type GlobeKind = 'universe' | 'world'

/** How long a full morph between the globes takes. */
export const MORPH_DURATION_MS = 2600

type WorldFile = { version: number; count: number; first: string; last: string; lonLat: Array<number | null> }

/** Artist id -> [lon, lat] on the world globe, for artists with a city only. */
export function parseWorldPositions(
  file: WorldFile,
  ids: readonly string[],
): Map<string, [number, number]> {
  if (file.count !== ids.length || file.first !== ids[0] || file.last !== ids[ids.length - 1] || file.lonLat.length !== ids.length * 2) {
    throw new Error('The world map data does not match the artist data. Please reload.')
  }
  const positions = new Map<string, [number, number]>()
  ids.forEach((id, index) => {
    const lon = file.lonLat[index * 2]
    const lat = file.lonLat[index * 2 + 1]
    if (typeof lon === 'number' && typeof lat === 'number') positions.set(id, [lon, lat])
  })
  return positions
}

export type WorldBase = {
  /** Each polygon is a list of rings; each ring a flat [lon, lat, …] list. */
  land: number[][][]
  /** Country borders on land, flat [lon, lat, …] lists. */
  borders: number[][]
  /** Country names: [name, label lon, label lat, room for the name in km], largest first. */
  countries?: CountryLabel[]
}

export type CountryLabel = [name: string, longitude: number, latitude: number, spanKm: number]

/**
 * Country name size, the same for every country at a time (as on Google Maps): small
 * with the whole globe in view, a little larger close in. `pixelsPerKm` is the scale
 * at the globe's surface.
 */
export function countryFontPixels(pixelsPerKm: number): number {
  const globeRadius = pixelsPerKm * 6371
  const t = Math.min(1, Math.max(0, Math.log2(Math.max(1, globeRadius) / 300) / 3.5))
  return 12 + 4 * t * t * (3 - 2 * t)
}

/** Rough width of a name in pixels at `fontPixels` (Inter, mixed case). */
export function countryNameWidth(name: string, fontPixels: number): number {
  return name.length * fontPixels * 0.56
}

/** Tiny countries still get a name once zoomed in far enough. */
const MIN_ROOM_KM = 40

/**
 * How visible a country's name is (0–1): a name shows once the country is wide enough
 * on screen to hold it, so the big countries are named first and smaller ones follow
 * while zooming in.
 */
export function countryLabelAlpha(country: CountryLabel, pixelsPerKm: number, fontPixels: number): number {
  const room = Math.max(MIN_ROOM_KM, country[3]) * pixelsPerKm
  const fit = room / countryNameWidth(country[0], fontPixels)
  const t = Math.min(1, Math.max(0, (fit - 1) / 0.35))
  return t * t * (3 - 2 * t)
}

/** A stable start delay in [0, 1) per artist, so dots set off one after another. */
export function morphDelay(id: string): number {
  let hash = 2166136261
  for (let index = 0; index < id.length; index += 1) {
    hash ^= id.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) / 4294967296
}

function unit([lon, lat]: [number, number]): [number, number, number] {
  const lambda = (lon * Math.PI) / 180
  const phi = (lat * Math.PI) / 180
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)]
}

/** The point a fraction `t` of the way from `a` to `b` along the great circle. */
export function slerpLonLat(a: [number, number], b: [number, number], t: number): [number, number] {
  if (t <= 0) return a
  if (t >= 1) return b
  const u = unit(a)
  const v = unit(b)
  const dot = Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))
  const angle = Math.acos(dot)
  let w: [number, number, number]
  if (angle < 1e-4 || angle > Math.PI - 1e-4) {
    w = [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t + 1e-6]
    const length = Math.hypot(...w)
    w = [w[0] / length, w[1] / length, w[2] / length]
  } else {
    const s0 = Math.sin((1 - t) * angle) / Math.sin(angle)
    const s1 = Math.sin(t * angle) / Math.sin(angle)
    w = [s0 * u[0] + s1 * v[0], s0 * u[1] + s1 * v[1], s0 * u[2] + s1 * v[2]]
  }
  return [(Math.atan2(w[1], w[0]) * 180) / Math.PI, (Math.asin(Math.max(-1, Math.min(1, w[2]))) * 180) / Math.PI]
}

/** Where an artist's dot is at overall morph `morph` (0 universe, 1 world). */
export function morphedPosition(
  id: string,
  universe: [number, number],
  world: [number, number] | undefined,
  morph: number,
): [number, number] {
  return world ? slerpLonLat(universe, world, morphProgress(morph, morphDelay(id))) : universe
}

/** Angle between two [lon, lat] points, in radians. */
export function angleBetween(a: [number, number], b: [number, number]): number {
  const u = unit(a)
  const v = unit(b)
  return Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])))
}
