import { describe, expect, it } from 'vitest'
import { createMapLayers, type MapPoint } from '../src/mapLayers'

const band = (id: string, s: number) =>
  ({ id, name: id, x: 0, y: 0, g: 'rock', f: 'rock', p: 1, s, fp: s, ft: 0, er: 0 }) as MapPoint

const bands = [band('a', 0.1), band('b', 0.2), band('c', 0.9)]

function layers(favourites?: { bands: MapPoint[] }) {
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
  it('rings only the favourites, all alike', () => {
    const ring = layers({ bands: [bands[0], bands[2]] }).find((layer) => layer.id === 'favourite-rings')
    expect(ring?.props.data).toEqual([bands[0], bands[2]])
    expect(ring?.props.getLineWidth).toBe(1.2)
  })

  it('draws no ring layer without favourites', () => {
    expect(layers().some((layer) => layer.id === 'favourite-rings')).toBe(false)
    expect(layers({ bands: [] }).some((layer) => layer.id === 'favourite-rings')).toBe(false)
  })

  it('never turns a favourite into dust', () => {
    const points = layers({ bands: [bands[0]] }).find((layer) => layer.id === 'artist-points')
    const dust = points?.props.getDustScore as (band: MapPoint) => number
    expect(dust(bands[0])).toBe(-1)
    expect(dust(bands[1])).toBe(0.2)
  })
})
