import { describe, expect, it } from 'vitest'
import { normalizeName, searchLocal } from '../src/lib/search'
import type { MapPoint } from '../src/mapLayers'

const band = (id: string, name: string) => ({ id, name, g: 'rock', x: 0, y: 0, p: 1 }) as unknown as MapPoint
const bands = [band('1', 'Metallica'), band('2', 'Opeth'), band('3', 'Björk'), band('4', 'Dopethrone')]
const index = bands.map((b) => [normalizeName(b.name), b] as const)

describe('searchLocal', () => {
  it('puts prefix matches before substring matches', () => {
    expect(searchLocal(index, 'opeth', 5).map((r) => r.name)).toEqual(['Opeth', 'Dopethrone'])
  })
  it('ignores case and accents', () => {
    expect(searchLocal(index, 'BJORK', 5).map((r) => r.name)).toEqual(['Björk'])
  })
  it('returns nothing for a blank query and respects the limit', () => {
    expect(searchLocal(index, '  ', 5)).toEqual([])
    expect(searchLocal(index, 'e', 2)).toHaveLength(2)
  })
})
