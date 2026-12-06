import { useEffect, useMemo, useRef, useState } from 'react'
import { dataUrl } from '../dataUrl'
import type { MapPoint } from '../mapLayers'
import {
  DUST_FILE,
  TIER2_DOT_ZOOM,
  parentTile,
  parseDust,
  tier2Point,
  tileBox,
  tilesForView,
  type Tier2Dust,
  type Tier2Row,
  type Tile,
} from '../tier2'
import { supabase } from './supabase'

/** Tiles kept in memory (each holds at most ROW_LIMIT artists). */
const MAX_CACHED_TILES = 400
const ROW_LIMIT = 1000
const CONCURRENT_REQUESTS = 6
/** Wait for the view to settle before asking for tiles. */
const SETTLE_MS = 140
/** A failed tile is asked for again after this long. */
const RETRY_MS = 30_000

type TileState = { rows: MapPoint[] } | { failedAt: number } | 'loading'

/**
 * The dust file, loaded once `enabled` (after the map is drawn, so it never delays it).
 * Phones get the more popular half.
 */
export function useTier2Dust(enabled: boolean, reduced: boolean): { dust: Tier2Dust | null; shown: number } {
  const [dust, setDust] = useState<Tier2Dust | null>(null)
  const requested = useRef(false)
  useEffect(() => {
    if (!enabled || requested.current) return
    requested.current = true
    fetch(dataUrl(DUST_FILE))
      .then((response) => (response.ok ? response.arrayBuffer() : null))
      .then((buffer) => {
        const parsed = buffer ? parseDust(buffer) : null
        if (parsed) setDust(parsed)
      })
      .catch(() => undefined)
  }, [enabled])
  const shown = dust ? (reduced ? Math.ceil(dust.count / 2) : dust.count) : 0
  return { dust, shown }
}

type Fetch = (tile: Tile) => Promise<MapPoint[]>

/**
 * Tile cache and request queue for Tier 2 dots: at most CONCURRENT_REQUESTS at once,
 * nearest the centre first, least recently stored tiles dropped past MAX_CACHED_TILES.
 */
export class Tier2TileLoader {
  private cache = new Map<string, TileState>()
  private inflight = 0
  private wanted: Tile[] = []
  private readonly fetchTile: Fetch
  private readonly onChange: () => void

  constructor(fetchTile: Fetch, onChange: () => void) {
    this.fetchTile = fetchTile
    this.onChange = onChange
  }

  /** Ask for these tiles (and forget earlier wishes). */
  want(tiles: Tile[]): void {
    this.wanted = tiles
    this.pump()
  }

  private store(key: string, state: TileState): void {
    this.cache.delete(key)
    this.cache.set(key, state)
    while (this.cache.size > MAX_CACHED_TILES) {
      this.cache.delete(this.cache.keys().next().value as string)
    }
  }

  private rows(key: string): MapPoint[] | null {
    const state = this.cache.get(key)
    return state && state !== 'loading' && 'rows' in state ? state.rows : null
  }

  private pump(): void {
    for (const tile of this.wanted) {
      if (this.inflight >= CONCURRENT_REQUESTS) return
      const state = this.cache.get(tile.key)
      if (state === 'loading' || (state && 'rows' in state)) continue
      if (state && Date.now() - state.failedAt < RETRY_MS) continue
      this.store(tile.key, 'loading')
      this.inflight += 1
      this.fetchTile(tile)
        .then(
          (rows) => this.store(tile.key, { rows }),
          () => this.store(tile.key, { failedAt: Date.now() }),
        )
        .then(() => {
          this.inflight -= 1
          this.onChange()
          this.pump()
        })
    }
  }

  /**
   * Loaded artists in these tiles, most popular first. A tile not loaded yet shows
   * its nearest loaded coarser tile's artists, clipped to it, so zooming in never
   * blanks the dots.
   */
  points(tiles: Tile[]): MapPoint[] {
    const seen = new Set<string>()
    const points: MapPoint[] = []
    const add = (rows: MapPoint[], inside?: ReturnType<typeof tileBox>) => {
      for (const point of rows) {
        if (seen.has(point.id)) continue
        if (
          inside &&
          (point.x < inside.minX || point.x >= inside.maxX || point.y < inside.minY || point.y >= inside.maxY)
        ) {
          continue
        }
        seen.add(point.id)
        points.push(point)
      }
    }
    for (const tile of tiles) {
      const own = this.rows(tile.key)
      if (own) {
        add(own)
        continue
      }
      for (let parent = parentTile(tile); parent.level >= TIER2_DOT_ZOOM + 1; parent = parentTile(parent)) {
        const rows = this.rows(parent.key)
        if (rows) {
          add(rows, tileBox(tile))
          break
        }
      }
    }
    return points.sort((a, b) => b.p - a.p || a.id.localeCompare(b.id))
  }
}

async function fetchTileRows(tile: Tile): Promise<MapPoint[]> {
  const client = supabase
  if (!client) throw new Error('Supabase is not configured')
  const box = tileBox(tile)
  const { data, error } = await client.rpc('get_tier2_in_box', {
    min_x: box.minX,
    max_x: box.maxX,
    min_y: box.minY,
    max_y: box.maxY,
    row_limit: ROW_LIMIT,
  })
  if (error || !Array.isArray(data)) throw error ?? new Error('Unexpected response')
  return (data as Tier2Row[]).map(tier2Point)
}

/**
 * Clickable Tier 2 artists for the visible area, from get_tier2_in_box in tiles,
 * most popular first (see Tier2TileLoader).
 */
export function useTier2Tiles(
  enabled: boolean,
  target: [number, number],
  zoom: number,
  width: number,
  height: number,
): MapPoint[] {
  const active = enabled && supabase !== null && zoom >= TIER2_DOT_ZOOM && width > 0 && height > 0
  const [version, setVersion] = useState(0)
  const [loader] = useState(() => new Tier2TileLoader(fetchTileRows, () => setVersion((value) => value + 1)))
  const tiles = useMemo(
    () => (active ? tilesForView(target, zoom, width, height) : []),
    [active, target, zoom, width, height],
  )
  const tilesKey = tiles.map((tile) => tile.key).join(',')

  useEffect(() => {
    if (!tilesKey) {
      loader.want([])
      return
    }
    // Wait for the view to settle, so a fling doesn't queue every tile it crosses.
    const timer = window.setTimeout(() => loader.want(tiles), SETTLE_MS)
    return () => window.clearTimeout(timer)
    // tilesKey stands for tiles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loader, tilesKey])

  return useMemo(
    () => (version >= 0 ? loader.points(tiles) : []),
    // tilesKey stands for tiles; version changes when a tile arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [loader, tilesKey, version],
  )
}

/** One artist by id, for links to Tier 2 artists (not in map_points.json). */
export async function fetchTier2Artist(id: string): Promise<MapPoint | null> {
  const client = supabase
  if (!client) return null
  const { data, error } = await client
    .from('bands')
    .select('id, name, primary_genre, family, x, y, popularity')
    .eq('id', id)
    .maybeSingle()
  if (error || !data) return null
  return tier2Point(data as Tier2Row)
}
