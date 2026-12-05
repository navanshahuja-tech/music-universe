import { describe, expect, it } from 'vitest'
import {
  homeGenre,
  nearbyArtists,
  nearestTo,
  UNDERGROUND_TIER,
  weightedCentre,
  weightedGlobeCentre,
} from '../src/lib/taste'

const band = (id: string, x: number, y: number, extra: Partial<{ f: string; ft: number; d: number }> = {}) => ({
  id,
  x,
  y,
  f: 'rock',
  ft: 0,
  ...extra,
})

describe('weightedCentre', () => {
  it('is the plain mean with equal weights', () => {
    expect(
      weightedCentre([
        { x: 0, y: 0, weight: 1 },
        { x: 4, y: 0, weight: 1 },
        { x: 2, y: 6, weight: 1 },
      ]),
    ).toEqual([2, 2])
  })

  it('pulls towards an all-time favourite (weight 2)', () => {
    expect(
      weightedCentre([
        { x: 0, y: 0, weight: 2 },
        { x: 3, y: 0, weight: 1 },
      ]),
    ).toEqual([1, 0])
  })

  it('has no centre without picks', () => {
    expect(weightedCentre([])).toBeNull()
  })
})

describe('nearestTo', () => {
  const bands = [band('a', 5, 0), band('b', 1, 0), band('c', 3, 0), band('d', 2, 0), band('e', 4, 0)]

  it('returns the nearest first', () => {
    expect(nearestTo(bands, [0, 0], 3).map((b) => b.id)).toEqual(['b', 'd', 'c'])
  })

  it('skips what the filter rejects', () => {
    expect(nearestTo(bands, [0, 0], 2, (b) => b.id !== 'b').map((b) => b.id)).toEqual(['d', 'c'])
  })

  it('returns fewer when there are fewer', () => {
    expect(nearestTo(bands, [0, 0], 10)).toHaveLength(5)
    expect(nearestTo(bands, [0, 0], 0)).toEqual([])
  })
})

describe('homeGenre', () => {
  it('names the majority family and a strong runner-up', () => {
    const nearby = [
      ...Array.from({ length: 15 }, () => ({ f: 'rock' })),
      ...Array.from({ length: 6 }, () => ({ f: 'ambient' })),
      ...Array.from({ length: 4 }, () => ({ f: 'jazz' })),
    ]
    expect(homeGenre(nearby)).toEqual({ main: 'rock', edge: 'ambient' })
  })

  it('leaves out a runner-up with only a few artists', () => {
    const nearby = [...Array.from({ length: 22 }, () => ({ f: 'metal' })), { f: 'punk' }, { f: 'punk' }, { f: 'rock' }]
    expect(homeGenre(nearby)).toEqual({ main: 'metal', edge: null })
  })

  it('has no home genre without artists', () => {
    expect(homeGenre([])).toBeNull()
  })
})

describe('nearbyArtists', () => {
  const bands = [
    band('pick', 0, 0),
    band('known', 1, 0),
    band('deep', 2, 0, { ft: UNDERGROUND_TIER }),
    band('split', 3, 0, { ft: UNDERGROUND_TIER, d: 1 }),
    band('far', 9, 0),
  ]
  const picks = new Set(['pick'])

  it('leaves out the picks', () => {
    expect(nearbyArtists(bands, [0, 0], picks, { underground: false, active: false }, 2).map((b) => b.id)).toEqual([
      'known',
      'deep',
    ])
  })

  it('applies the underground and active switches', () => {
    expect(nearbyArtists(bands, [0, 0], picks, { underground: true, active: false }).map((b) => b.id)).toEqual([
      'deep',
      'split',
    ])
    expect(nearbyArtists(bands, [0, 0], picks, { underground: true, active: true }).map((b) => b.id)).toEqual([
      'deep',
    ])
  })
})

describe('weightedGlobeCentre', () => {
  it('finds the middle of points on the equator', () => {
    const [lon, lat] = weightedGlobeCentre([
      { lon: -10, lat: 0, weight: 1 },
      { lon: 10, lat: 0, weight: 1 },
    ])!
    expect(lon).toBeCloseTo(0)
    expect(lat).toBeCloseTo(0)
  })

  it('goes the short way across the date line', () => {
    const [lon] = weightedGlobeCentre([
      { lon: 170, lat: 0, weight: 1 },
      { lon: -170, lat: 0, weight: 1 },
    ])!
    expect(Math.abs(lon)).toBeCloseTo(180)
  })

  it('has no centre for opposite points', () => {
    expect(
      weightedGlobeCentre([
        { lon: 0, lat: 0, weight: 1 },
        { lon: 180, lat: 0, weight: 1 },
      ]),
    ).toBeNull()
  })
})
