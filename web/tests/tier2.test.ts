import { describe, expect, it } from 'vitest'
import type { MapPoint } from '../src/mapLayers'
import {
  dotOpacity,
  dustFamilies,
  dustOpacity,
  matchesTier2,
  parentTile,
  parseDust,
  tier2Point,
  tileBox,
  tileLevel,
  tilesForView,
  type Tier2Filters,
} from '../src/tier2'
import { Tier2TileLoader } from '../src/lib/useTier2'

/** Builds a dust file the way pipeline/sync_artists.py write_dust does. */
function dustFile(points: Array<[number, number, number]>, families: string[], bounds: number[]): ArrayBuffer {
  let header = new TextEncoder().encode(JSON.stringify({ count: points.length, families, bounds, dump: 'test' }))
  const padded = new Uint8Array(Math.ceil(header.length / 4) * 4).fill(32)
  padded.set(header)
  header = padded
  const buffer = new ArrayBuffer(8 + header.length + points.length * 5)
  const bytes = new Uint8Array(buffer)
  bytes.set(new TextEncoder().encode('MUD1'), 0)
  new DataView(buffer).setUint32(4, header.length, true)
  bytes.set(header, 8)
  const xy = new DataView(buffer, 8 + header.length)
  const [minX, minY, maxX, maxY] = bounds
  points.forEach(([x, y], index) => {
    xy.setUint16(index * 4, Math.round(((x - minX) / (maxX - minX)) * 65535), true)
    xy.setUint16(index * 4 + 2, Math.round(((y - minY) / (maxY - minY)) * 65535), true)
  })
  points.forEach(([, , family], index) => {
    bytes[8 + header.length + points.length * 4 + index] = family
  })
  return buffer
}

const noFilters: Tier2Filters = {
  genre: null,
  fame: new Set(),
  era: new Set(),
  place: new Set(),
  status: new Set(),
  type: new Set(),
}

describe('parseDust', () => {
  it('reads positions and families', () => {
    const dust = parseDust(
      dustFile(
        [
          [-1000, 1000, 1],
          [12.5, -40.25, 0],
        ],
        ['metal', 'rock'],
        [-1000, -1000, 1000, 1000],
      ),
    )
    expect(dust?.count).toBe(2)
    expect(dust?.families).toEqual(['metal', 'rock'])
    expect([...(dust?.familyIndex ?? [])]).toEqual([1, 0])
    expect(dust?.positions[0]).toBeCloseTo(-1000, 1)
    expect(dust?.positions[1]).toBeCloseTo(1000, 1)
    expect(dust?.positions[2]).toBeCloseTo(12.5, 1)
    expect(dust?.positions[3]).toBeCloseTo(-40.25, 1)
  })

  it('rejects anything else (e.g. an HTML fallback page)', () => {
    expect(parseDust(new TextEncoder().encode('<!doctype html><html></html>').buffer)).toBeNull()
    const good = dustFile([[0, 0, 0]], ['rock'], [-1, -1, 1, 1])
    expect(parseDust(good.slice(0, good.byteLength - 1))).toBeNull()
  })
})

describe('tiles', () => {
  it('picks a level from the zoom, within 4–9', () => {
    expect(tileLevel(3.9)).toBe(4)
    expect(tileLevel(5.2)).toBe(6)
    expect(tileLevel(9)).toBe(9)
  })

  it('covers the view, nearest the centre first', () => {
    const tiles = tilesForView([10, 10], 4, 1200, 800)
    // 16-unit tiles; the view is 75 × 50 units.
    expect(tiles[0].key).toBe('5/0/0')
    const boxes = tiles.map(tileBox)
    expect(Math.min(...boxes.map((box) => box.minX))).toBeLessThanOrEqual(10 - 37.5)
    expect(Math.max(...boxes.map((box) => box.maxX))).toBeGreaterThanOrEqual(10 + 37.5)
    expect(Math.min(...boxes.map((box) => box.minY))).toBeLessThanOrEqual(10 - 25)
    expect(Math.max(...boxes.map((box) => box.maxY))).toBeGreaterThanOrEqual(10 + 25)
    expect(tiles.length).toBeLessThanOrEqual(35)
  })

  it('finds the parent tile, also for negative indexes', () => {
    expect(parentTile({ level: 5, i: -3, j: 4, key: '5/-3/4' }).key).toBe('4/-2/2')
  })
})

describe('fading', () => {
  it('fades the dots in and the dust out as you zoom in', () => {
    expect(dotOpacity(2.9)).toBe(0)
    expect(dotOpacity(5)).toBe(1)
    expect(dustOpacity(-1.5)).toBeGreaterThan(0)
    expect(dustOpacity(3)).toBeGreaterThan(dustOpacity(-1.5))
    expect(dustOpacity(6)).toBeLessThan(dustOpacity(5))
    expect(dustOpacity(7.5)).toBe(0)
  })
})

describe('Tier 2 filters', () => {
  const artist = tier2Point({ id: 'a', name: 'A', primary_genre: 'doom metal', family: 'metal', x: 1, y: 2, popularity: 5 })

  it('builds an underground map point', () => {
    expect(artist).toMatchObject({ f: 'metal', g: 'doom metal', tier: 2, ft: 4 })
    expect(tier2Point({ id: 'b', name: 'B', primary_genre: null, x: 0, y: 0, popularity: null }).f).toBe('other')
  })

  it('matches genre and family filters, and fame only as underground', () => {
    expect(matchesTier2(artist, noFilters)).toBe(true)
    expect(matchesTier2(artist, { ...noFilters, genre: { kind: 'family', value: 'metal' } })).toBe(true)
    expect(matchesTier2(artist, { ...noFilters, genre: { kind: 'family', value: 'rock' } })).toBe(false)
    expect(matchesTier2(artist, { ...noFilters, genre: { kind: 'genre', value: 'doom metal' } })).toBe(true)
    expect(matchesTier2(artist, { ...noFilters, fame: new Set([4]) })).toBe(true)
    expect(matchesTier2(artist, { ...noFilters, fame: new Set([0]) })).toBe(false)
  })

  it('hides Tier 2 under era, place, type and status filters', () => {
    expect(matchesTier2(artist, { ...noFilters, era: new Set([1]) })).toBe(false)
    expect(matchesTier2(artist, { ...noFilters, place: new Set(['c:GB']) })).toBe(false)
    expect(matchesTier2(artist, { ...noFilters, type: new Set(['group']) })).toBe(false)
    expect(matchesTier2(artist, { ...noFilters, status: new Set(['active']) })).toBe(false)
  })

  it('shows dust for no filter or a family, and none for narrower filters', () => {
    expect(dustFamilies(noFilters)).toBeNull()
    expect(dustFamilies({ ...noFilters, genre: { kind: 'family', value: 'jazz' } })).toEqual(new Set(['jazz']))
    expect(dustFamilies({ ...noFilters, genre: { kind: 'genre', value: 'bebop' } })).toBe('none')
    expect(dustFamilies({ ...noFilters, era: new Set([0]) })).toBe('none')
  })
})

describe('Tier2TileLoader', () => {
  const point = (id: string, x: number, y: number, p: number) =>
    tier2Point({ id, name: id, primary_genre: 'rock', family: 'rock', x, y, popularity: p }) as MapPoint

  it('loads wanted tiles at most 6 at a time and returns their artists by popularity', async () => {
    const requested: string[] = []
    let changes = 0
    const loader = new Tier2TileLoader(
      async (tile) => {
        requested.push(tile.key)
        const box = tileBox(tile)
        return [point(`${tile.key}-low`, box.minX + 1, box.minY + 1, 1), point(`${tile.key}-high`, box.minX + 2, box.minY + 2, 9)]
      },
      () => {
        changes += 1
      },
    )
    const tiles = tilesForView([0, 0], 3, 2400, 1600)
    expect(tiles.length).toBeGreaterThan(6)
    loader.want(tiles)
    expect(requested.length).toBe(6)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(requested.length).toBe(tiles.length)
    expect(changes).toBe(tiles.length)
    const points = loader.points(tiles)
    expect(points).toHaveLength(tiles.length * 2)
    expect(points[0].p).toBe(9)
    expect(points.at(-1)?.p).toBe(1)
  })

  it('shows a loaded parent tile, clipped, while a child loads', async () => {
    const loader = new Tier2TileLoader(
      async (tile) => (tile.level === 4 ? [point('in', 1, 1, 5), point('out', 40, 40, 5)] : new Promise(() => undefined)),
      () => undefined,
    )
    const parent = { level: 4, i: 0, j: 0, key: '4/0/0' }
    loader.want([parent])
    await new Promise((resolve) => setTimeout(resolve, 0))
    const child = { level: 5, i: 0, j: 0, key: '5/0/0' }
    loader.want([child])
    expect(loader.points([child]).map((band) => band.id)).toEqual(['in'])
  })

  it('retries a failed tile only after a while', async () => {
    let calls = 0
    const loader = new Tier2TileLoader(
      async () => {
        calls += 1
        throw new Error('down')
      },
      () => undefined,
    )
    const only = { level: 3, i: 0, j: 0, key: '3/0/0' }
    loader.want([only])
    await new Promise((resolve) => setTimeout(resolve, 0))
    loader.want([only])
    expect(calls).toBe(1)
    expect(loader.points([only])).toEqual([])
  })
})
