import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { morphProgress } from '../src/lib/artistPointsLayer'
import {
  angleBetween,
  countryFontPixels,
  countryLabelAlpha,
  type CountryLabel,
  morphDelay,
  morphedPosition,
  parseWorldPositions,
  slerpLonLat,
} from '../src/lib/worldGlobe'

describe('world globe morph', () => {
  it('eases every dot from 0 to 1, later dots starting later', () => {
    expect(morphProgress(0, 0.5)).toBe(0)
    expect(morphProgress(1, 0.99)).toBe(1)
    expect(morphProgress(0.3, 0)).toBeGreaterThan(morphProgress(0.3, 0.8))
  })

  it('gives each artist a stable delay in [0, 1)', () => {
    const delay = morphDelay('a74b1b7f-71a5-4011-9441-d0b5e4122711')
    expect(delay).toBe(morphDelay('a74b1b7f-71a5-4011-9441-d0b5e4122711'))
    expect(delay).toBeGreaterThanOrEqual(0)
    expect(delay).toBeLessThan(1)
  })

  it('travels along the great circle, across the date line the short way', () => {
    const middle = slerpLonLat([170, 0], [-170, 0], 0.5)
    expect(Math.abs(Math.abs(middle[0]) - 180)).toBeLessThan(1e-6)
    expect(middle[1]).toBeCloseTo(0)
    const quarter = slerpLonLat([0, 0], [90, 0], 0.25)
    expect(quarter[0]).toBeCloseTo(22.5)
    expect(angleBetween([0, 0], [90, 0])).toBeCloseTo(Math.PI / 2)
  })

  it('keeps artists without a world spot where they are', () => {
    expect(morphedPosition('x', [10, 20], undefined, 1)).toEqual([10, 20])
    expect(morphedPosition('x', [10, 20], [30, 40], 1)).toEqual([30, 40])
  })

  it('reads the world file, skipping artists without a city', () => {
    const positions = parseWorldPositions(
      { version: 1, count: 2, first: 'a', last: 'b', lonLat: [-0.13, 51.5, null, null] },
      ['a', 'b'],
    )
    expect(positions.get('a')).toEqual([-0.13, 51.5])
    expect(positions.has('b')).toBe(false)
    expect(() => parseWorldPositions({ version: 1, count: 1, first: 'a', last: 'a', lonLat: [0, 0] }, ['a', 'b'])).toThrow()
  })
})

describe('country names', () => {
  it('uses one font size for every country, a little larger close in', () => {
    expect(countryFontPixels(300 / 6371)).toBe(12)
    expect(countryFontPixels(6000 / 6371)).toBe(16)
  })

  it('names a country once it is wide enough on screen to hold its name', () => {
    const chad: CountryLabel = ['Chad', 18.6, 15.3, 800]
    // "Chad" at 11 px is about 25 px wide.
    expect(countryLabelAlpha(chad, 0.02, 11)).toBe(0)
    expect(countryLabelAlpha(chad, 0.06, 11)).toBe(1)
    // A longer name needs more room.
    expect(countryLabelAlpha(['Central African Rep.', 20.9, 7, 800], 0.06, 11)).toBe(0)
  })
})

describe('the shipped map files', () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8'))
  it('list the same artists in the same order', () => {
    const ids = (read('map_points.json') as { id: string }[]).map((point) => point.id)
    const sphere = read('map_points_sphere.json')
    expect([sphere.count, sphere.first, sphere.last]).toEqual([ids.length, ids[0], ids[ids.length - 1]])
    // Throws when they don't match, which would break Origins for everyone.
    expect(parseWorldPositions(read('map_points_world.json'), ids).size).toBeGreaterThan(50_000)
  })
})
