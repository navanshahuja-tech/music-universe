import { describe, expect, it } from 'vitest'
import { morphProgress } from '../src/lib/artistPointsLayer'
import {
  angleBetween,
  countryLabelAlpha,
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

describe('countryLabelAlpha', () => {
  it('fades a name in as its letters grow on screen', () => {
    // 100 km letters: 5 px hidden, 9 px half way, 12 px full.
    expect(countryLabelAlpha(100, 0.05)).toBe(0)
    expect(countryLabelAlpha(100, 0.09)).toBeCloseTo(0.5)
    expect(countryLabelAlpha(100, 0.12)).toBe(1)
    // A bigger country shows from further out.
    expect(countryLabelAlpha(400, 0.05)).toBe(1)
  })
})
