import { describe, expect, it } from 'vitest'
import {
  decodeTaste,
  encodeTaste,
  homeGenre,
  nearbyArtists,
  nearestTo,
  SPREAD_STEPS,
  stretchPicks,
  tasteClusters,
  tasteSpread,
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

describe('tasteClusters', () => {
  const group = (cx: number, cy: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ x: cx + (i % 2 ? 12 : -12), y: cy + i * 6, weight: 1 }))

  it('keeps one centre for one group of picks', () => {
    const clusters = tasteClusters(group(0, 0, 6))
    expect(clusters).toHaveLength(1)
    expect(clusters[0].members).toEqual([0, 1, 2, 3, 4, 5])
  })

  it('splits two distant groups, larger first', () => {
    const points = [...group(-400, 0, 3), ...group(400, 300, 4)]
    const clusters = tasteClusters(points)
    expect(clusters).toHaveLength(2)
    expect(clusters[0].members).toEqual([3, 4, 5, 6])
    expect(clusters[0].centre[0]).toBeCloseTo(400)
    expect(clusters[1].members).toEqual([0, 1, 2])
  })

  it('splits three distant groups', () => {
    expect(tasteClusters([...group(-500, 0, 3), ...group(500, 0, 3), ...group(0, 700, 2)])).toHaveLength(3)
  })

  it('never makes a centre from a single pick', () => {
    expect(tasteClusters([...group(0, 0, 5), { x: 900, y: 900, weight: 1 }])).toHaveLength(1)
  })

  it('keeps one centre when groups are close together', () => {
    expect(tasteClusters([...group(0, 0, 3), ...group(150, 0, 3)])).toHaveLength(1)
  })
})

describe('tasteSpread', () => {
  it('runs from Focused to Explorer', () => {
    expect(SPREAD_STEPS[tasteSpread([{ x: 0, y: 0, weight: 1 }, { x: 20, y: 0, weight: 1 }])!]).toBe('Focused')
    expect(SPREAD_STEPS[tasteSpread([{ x: 0, y: 0, weight: 1 }, { x: 400, y: 0, weight: 1 }])!]).toBe('Varied')
    expect(SPREAD_STEPS[tasteSpread([{ x: -500, y: 0, weight: 1 }, { x: 500, y: 0, weight: 1 }])!]).toBe('Explorer')
  })

  it('has no spread without picks', () => {
    expect(tasteSpread([])).toBeNull()
  })
})

describe('stretchPicks', () => {
  const bands = new Map(
    [
      { id: 'jazz1', f: 'jazz', p: 50 },
      { id: 'jazz2', f: 'jazz', p: 90 },
      { id: 'elec', f: 'electronic', p: 10 },
      { id: 'rock2', f: 'rock', p: 99 },
      { id: 'folk', f: 'folk', p: 5 },
    ].map((band) => [band.id, band]),
  )
  const picks = [
    { id: 'a', f: 'rock' },
    { id: 'b', f: 'rock' },
  ]
  const similar = new Map([
    ['a', ['rock2', 'jazz1', 'elec', 'missing']],
    ['b', ['elec', 'jazz2', 'folk', 'a']],
  ])

  it('picks similar artists from other families, most shared first, one per family', () => {
    const result = stretchPicks(picks, similar, (id) => bands.get(id))
    expect(result.map((entry) => entry.band.id)).toEqual(['elec', 'jazz2', 'folk'])
    expect(result[0].via).toBe('b')
  })

  it('leaves out families any pick is in', () => {
    const mixed = [...picks, { id: 'c', f: 'electronic' }]
    expect(stretchPicks(mixed, similar, (id) => bands.get(id)).map((entry) => entry.band.id)).toEqual(['jazz2', 'folk', 'jazz1'])
  })

  it('fills up with a second artist from a family when needed', () => {
    const result = stretchPicks(picks, new Map([['a', ['jazz1', 'jazz2']]]), (id) => bands.get(id))
    expect(result.map((entry) => entry.band.id)).toEqual(['jazz1', 'jazz2'])
  })
})

describe('taste links', () => {
  const A = 'a74b1b7f-71a5-4011-9441-d0b5e4122711'
  const B = 'f6f2326f-6b25-4170-b89d-e235b25508e8'

  it('round-trips picks and all-time favourites', () => {
    const value = encodeTaste([
      { id: A, top: true },
      { id: B, top: false },
    ])
    expect(value).toBe(`${A}*,${B}`)
    expect(decodeTaste(value)).toEqual({ ids: [A, B], top: new Set([A]) })
  })

  it('ignores junk, repeats and capitals', () => {
    expect(decodeTaste(` ${A.toUpperCase()} ,nope,${A},${B}**`)).toEqual({ ids: [A], top: new Set() })
  })
})
