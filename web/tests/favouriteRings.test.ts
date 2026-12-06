import { describe, expect, it } from 'vitest'
import { createMapLayers, type MapPoint } from '../src/mapLayers'

const band = (id: string, s: number) =>
  ({ id, name: id, x: 0, y: 0, g: 'rock', f: 'rock', p: 1, s, fp: s, ft: 0, er: 0 }) as MapPoint

const bands = [band('a', 0.1), band('b', 0.2), band('c', 0.9)]

function layers(favourites?: { bands: MapPoint[]; top: Set<string> }) {
  return createMapLayers({
    bands,
    visibleLabels: [],
    matches: null,
    matchKey: '',
    selectedBandId: null,
    hoveredBandId: null,
    selectedBand: null,
    connections: [],
    zoom: 0,
    labelCharacters: '',
    starThreshold: 0.5,
    favourites,
  })
}

describe('favourite rings', () => {
  it('rings only the favourites, bolder for top picks', () => {
    const ring = layers({ bands: [bands[0], bands[2]], top: new Set(['c']) }).find(
      (layer) => layer.id === 'favourite-rings',
    )
    expect(ring?.props.data).toEqual([bands[0], bands[2]])
    const width = ring?.props.getLineWidth as (band: MapPoint) => number
    expect(width(bands[2])).toBeGreaterThan(width(bands[0]))
  })

  it('draws no ring layer without favourites', () => {
    expect(layers().some((layer) => layer.id === 'favourite-rings')).toBe(false)
    expect(layers({ bands: [], top: new Set() }).some((layer) => layer.id === 'favourite-rings')).toBe(false)
  })

  it('never turns a favourite into dust', () => {
    const points = layers({ bands: [bands[0]], top: new Set() }).find((layer) => layer.id === 'artist-points')
    const dust = points?.props.getDustScore as (band: MapPoint) => number
    expect(dust(bands[0])).toBe(-1)
    expect(dust(bands[1])).toBe(0.2)
  })
})
