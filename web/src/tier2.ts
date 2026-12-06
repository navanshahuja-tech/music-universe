/**
 * Tier 2: the ~200k artists below the 75k on the map (pipeline/sync_artists.py).
 *
 * The 2D map draws them in two ways:
 * - Dust: every Tier 2 artist as a faint speck, from the static file
 *   public/tier2_dust.bin (positions and genre families only), loaded after the map.
 * - Dots: zoomed in, the visible area is split into tiles and each tile's most popular
 *   Tier 2 artists come from the get_tier2_in_box RPC as real, clickable artists.
 *   The dust fades out as the dots fade in.
 */
import type { GenreFilter } from './genres'
import { matchesFilter } from './genres'
import type { MapPoint } from './mapLayers'
import { FAME_TIERS, UNKNOWN_ERA } from './popularity'
import { UNKNOWN_REGION } from './places'

export const DUST_FILE = 'tier2_dust.bin'
const DUST_MAGIC = 'MUD1'

export type Tier2Dust = {
  count: number
  /** Map positions, x and y interleaved (2 × count). */
  positions: Float32Array
  /** Index into `families` per artist. */
  familyIndex: Uint8Array
  families: string[]
}

/**
 * Reads tier2_dust.bin (format in README, "Monthly artist sync"). Returns null for
 * anything that isn't one, e.g. the dev server's index.html for a missing file.
 */
export function parseDust(buffer: ArrayBuffer): Tier2Dust | null {
  if (buffer.byteLength < 8) return null
  const magic = new TextDecoder().decode(new Uint8Array(buffer, 0, 4))
  if (magic !== DUST_MAGIC) return null
  const view = new DataView(buffer)
  const headerLength = view.getUint32(4, true)
  if (8 + headerLength > buffer.byteLength) return null
  let header: { count?: unknown; families?: unknown; bounds?: unknown }
  try {
    header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, headerLength)))
  } catch {
    return null
  }
  const count = header.count
  const families = header.families
  const bounds = header.bounds
  if (
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    count < 0 ||
    !Array.isArray(families) ||
    !families.every((family) => typeof family === 'string') ||
    !Array.isArray(bounds) ||
    bounds.length !== 4 ||
    !bounds.every((value) => typeof value === 'number')
  ) {
    return null
  }
  const start = 8 + headerLength
  if (start % 2 !== 0 || start + count * 5 !== buffer.byteLength) return null
  const quantised = new Uint16Array(buffer, start, count * 2)
  const familyIndex = new Uint8Array(buffer, start + count * 4, count)
  const [minX, minY, maxX, maxY] = bounds as number[]
  const spanX = Math.max(maxX - minX, 1) / 65535
  const spanY = Math.max(maxY - minY, 1) / 65535
  const positions = new Float32Array(count * 2)
  for (let index = 0; index < count; index += 1) {
    positions[2 * index] = minX + quantised[2 * index] * spanX
    positions[2 * index + 1] = minY + quantised[2 * index + 1] * spanY
  }
  return { count, positions, familyIndex, families: families as string[] }
}

/** Zoom at which Tier 2 dots start to load (they fade in over the next half level). */
export const TIER2_DOT_ZOOM = 3
const DOT_FADE = 0.75
/** Dust fades out between these zooms, once the dots carry the detail. */
const DUST_FADE_START = 5
const DUST_FADE_END = 7.5
const DUST_OPACITY_FAR = 0.22
const DUST_OPACITY_NEAR = 0.45

/** Layer opacity of the dust: faint far out, a little stronger mid-zoom, gone close up. */
export function dustOpacity(zoom: number): number {
  if (zoom >= DUST_FADE_END) return 0
  const t = Math.min(1, Math.max(0, (zoom + 1) / (DUST_FADE_START + 1)))
  const base = DUST_OPACITY_FAR + (DUST_OPACITY_NEAR - DUST_OPACITY_FAR) * t
  if (zoom <= DUST_FADE_START) return base
  return base * (1 - (zoom - DUST_FADE_START) / (DUST_FADE_END - DUST_FADE_START))
}

/** Layer opacity of the Tier 2 dots. */
export function dotOpacity(zoom: number): number {
  return Math.min(1, Math.max(0, (zoom - TIER2_DOT_ZOOM) / DOT_FADE))
}

/** Tier 2 names join the labels from this zoom. */
export const TIER2_LABEL_ZOOM = 5

/**
 * Tile levels: tile side = TILE_BASE / 2^level map units, level = floor(zoom) + 1, so
 * each tile is 256–512 px on screen. Small tiles keep dense areas under the per-tile
 * row cap, so the dots cover what the dust showed before it fades.
 */
const TILE_BASE = 512
const MIN_LEVEL = TIER2_DOT_ZOOM + 1
const MAX_LEVEL = 9

export type Tile = { level: number; i: number; j: number; key: string }

export function tileLevel(zoom: number): number {
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.floor(zoom) + 1))
}

export function tileSize(level: number): number {
  return TILE_BASE / 2 ** level
}

export function tileBox(tile: Tile): { minX: number; maxX: number; minY: number; maxY: number } {
  const size = tileSize(tile.level)
  return { minX: tile.i * size, maxX: (tile.i + 1) * size, minY: tile.j * size, maxY: (tile.j + 1) * size }
}

function tile(level: number, i: number, j: number): Tile {
  return { level, i, j, key: `${level}/${i}/${j}` }
}

/**
 * Tiles covering the view (target is the map point at the centre of a width × height
 * px view at `zoom`), nearest the centre first. Each tile is 256–512 px on screen,
 * so a view needs about 12–35.
 */
export function tilesForView(target: [number, number], zoom: number, width: number, height: number): Tile[] {
  const level = tileLevel(zoom)
  const size = tileSize(level)
  const scale = 2 ** zoom
  const halfWidth = width / 2 / scale
  const halfHeight = height / 2 / scale
  const minI = Math.floor((target[0] - halfWidth) / size)
  const maxI = Math.floor((target[0] + halfWidth) / size)
  const minJ = Math.floor((target[1] - halfHeight) / size)
  const maxJ = Math.floor((target[1] + halfHeight) / size)
  const tiles: Tile[] = []
  for (let i = minI; i <= maxI; i += 1) {
    for (let j = minJ; j <= maxJ; j += 1) tiles.push(tile(level, i, j))
  }
  const distance = (t: Tile) =>
    ((t.i + 0.5) * size - target[0]) ** 2 + ((t.j + 0.5) * size - target[1]) ** 2
  return tiles.sort((a, b) => distance(a) - distance(b))
}

/** The coarser tile that contains this one. */
export function parentTile(child: Tile): Tile {
  return tile(child.level - 1, Math.floor(child.i / 2), Math.floor(child.j / 2))
}

/** A row of get_tier2_in_box (or of `bands`). */
export type Tier2Row = {
  id: string
  name: string
  primary_genre: string | null
  family?: string | null
  x: number
  y: number
  popularity: number | null
}

/** Tier 2 artist as a map point: the smallest, least famous kind of dot. */
export function tier2Point(row: Tier2Row): MapPoint {
  return {
    id: row.id,
    name: row.name,
    x: row.x,
    y: row.y,
    g: row.primary_genre ?? '',
    f: row.family || 'other',
    p: row.popularity ?? 0,
    s: 0,
    fp: 0,
    ft: FAME_TIERS.length - 1,
    er: UNKNOWN_ERA,
    rg: UNKNOWN_REGION,
    ty: 'other',
    tier: 2,
  }
}

export type Tier2Filters = {
  genre: GenreFilter
  fame: ReadonlySet<number>
  era: ReadonlySet<number>
  place: ReadonlySet<string>
  status: ReadonlySet<string>
  type: ReadonlySet<string>
}

const UNDERGROUND = FAME_TIERS.length - 1

/**
 * Whether Tier 2 artists can match the filters at all. Their start year, country,
 * type and status aren't loaded, so era, place, type and status filters hide them;
 * by fame they all count as underground.
 */
export function tier2Filterable(filters: Tier2Filters): boolean {
  return (
    filters.era.size === 0 &&
    filters.place.size === 0 &&
    filters.status.size === 0 &&
    filters.type.size === 0 &&
    (filters.fame.size === 0 || filters.fame.has(UNDERGROUND))
  )
}

/** Filter predicate for Tier 2 dots (genre/family, festival or favourites ids). */
export function matchesTier2(band: MapPoint, filters: Tier2Filters): boolean {
  return tier2Filterable(filters) && matchesFilter(band, filters.genre)
}

/**
 * Which dust families to show: all (null), a set of family ids, or none. Dust only
 * knows families, so a single-genre, festival or favourites filter hides it.
 */
export function dustFamilies(filters: Tier2Filters): ReadonlySet<string> | null | 'none' {
  if (!tier2Filterable(filters)) return 'none'
  const genre = filters.genre
  if (!genre) return null
  if (genre.kind === 'family') return new Set([genre.value])
  return 'none'
}
