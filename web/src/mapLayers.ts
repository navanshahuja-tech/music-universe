import { ScatterplotLayer, TextLayer } from '@deck.gl/layers'
import { familyOf, filterKey, matchesFilter, type GenreFilter, type RGB } from './genres'

export type MapPoint = {
  id: string
  name: string
  x: number
  y: number
  g: string
  /** Broad genre family id (see genres.ts). */
  f: string
  p: number
  /** Size score 0–1 from popularity rank (see popularity.ts). */
  s: number
  /** Popularity percentile within the genre family, 0–1. */
  fp: number
}

type MapLayerOptions = {
  bands: MapPoint[]
  visibleLabels: MapPoint[]
  filter: GenreFilter
  selectedBandId: string | null
  hoveredBandId: string | null
  zoom: number
  /** Artists at or below this size score render as faint "dust" (level of detail). */
  starThreshold: number
}

const RADIUS_MIN_PIXELS = 0.7
const DUST_RADIUS_FACTOR = 0.5
const DUST_ALPHA = 70
const RADIUS_MAX_PIXELS = 15

const MIN_BASE_RADIUS = 1.3
const LEGEND_EXTRA_RADIUS = 7.4
const SIZE_CURVE = 8

/**
 * Base dot radius in pixels at zoomScale 1, from the popularity rank within the
 * genre family (size score s). The steep curve keeps most artists small so only
 * the top few percent, the genre's legends, stand out:
 * s=0.5 → 1.3px, s=0.8 → 2.5px, s=0.9 → 4.5px, s=0.95 → 6.2px, s=0.99 → 8.1px.
 */
function getRadius(band: MapPoint): number {
  return MIN_BASE_RADIUS + LEGEND_EXTRA_RADIUS * band.s ** SIZE_CURVE
}

/**
 * Dots shrink when zoomed out (so the universe reads as scattered stars) and grow
 * much slower than the map when zoomed in (capped at 1.5×), so neighbours visibly separate.
 */
export function zoomScale(zoom: number): number {
  return Math.min(1.5, Math.max(0.42, 2 ** (zoom * 0.35)))
}

/** On-screen dot radius, clamped exactly as the scatterplot layer clamps it. */
export function dotRadiusPixels(band: MapPoint, zoom: number): number {
  return Math.min(
    RADIUS_MAX_PIXELS,
    Math.max(RADIUS_MIN_PIXELS, getRadius(band) * zoomScale(zoom)),
  )
}

export function createMapLayers({
  bands,
  visibleLabels,
  filter,
  selectedBandId,
  hoveredBandId,
  zoom,
  starThreshold,
}: MapLayerOptions) {
  const activeFilter = filterKey(filter)
  const radiusScale = zoomScale(zoom)
  const isDust = (band: MapPoint) =>
    band.s <= starThreshold && !isEmphasized(band) && !(filter && matchesFilter(band, filter))
  const colorFor = (band: MapPoint): RGB =>
    familyOf(band.f).color
  const isEmphasized = (band: MapPoint) =>
    band.id === selectedBandId || band.id === hoveredBandId

  return [
    new ScatterplotLayer<MapPoint>({
      id: 'artist-points',
      data: bands,
      pickable: true,
      getPosition: (band) => [band.x, band.y],
      getRadius: (band) => getRadius(band) * (isDust(band) ? DUST_RADIUS_FACTOR : 1),
      radiusScale,
      radiusUnits: 'pixels',
      radiusMinPixels: RADIUS_MIN_PIXELS,
      radiusMaxPixels: RADIUS_MAX_PIXELS,
      filled: true,
      stroked: true,
      lineWidthUnits: 'pixels',
      // Outlines separate touching dots once they are big enough to show one.
      getLineWidth: (band) => (isEmphasized(band) ? 1.5 : 0.6),
      lineWidthMaxPixels: 1.5,
      getFillColor: (band) => {
        const [red, green, blue] = colorFor(band)
        if (filter) return [red, green, blue, matchesFilter(band, filter) ? 232 : 22]
        return [red, green, blue, isDust(band) ? DUST_ALPHA : 235]
      },
      getLineColor: (band) =>
        isEmphasized(band)
          ? [247, 252, 255, 255]
          : [8, 12, 17, radiusScale < 0.8 || isDust(band) ? 0 : 210],
      updateTriggers: {
        getFillColor: [activeFilter, starThreshold, selectedBandId, hoveredBandId],
        getRadius: [activeFilter, starThreshold, selectedBandId, hoveredBandId],
        getLineColor: [selectedBandId, hoveredBandId, radiusScale < 0.8, starThreshold],
        getLineWidth: [selectedBandId, hoveredBandId],
      },
    }),
    new ScatterplotLayer<MapPoint>({
      id: 'selected-ring',
      data: bands.filter((band) => isEmphasized(band)),
      updateTriggers: { getRadius: [zoom] },
      pickable: false,
      getPosition: (band) => [band.x, band.y],
      getRadius: (band) => dotRadiusPixels(band, zoom) + 3.5,
      radiusUnits: 'pixels',
      filled: false,
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: 1.6,
      getLineColor: [188, 255, 239, 240],
    }),
    // Overlap-free placement is computed on the CPU (App.tsx visibleLabels), so no
    // GPU collision extension is needed.
    new TextLayer<MapPoint>({
      id: 'artist-labels',
      data: visibleLabels,
      pickable: true,
      getPosition: (band) => [band.x, band.y],
      getText: (band) => band.name,
      getColor: (band) => {
        const isDimmed = !matchesFilter(band, filter)
        return isDimmed ? [168, 181, 194, 85] : [230, 239, 244, 250]
      },
      getSize: 12,
      sizeUnits: 'pixels',
      sizeMinPixels: 9,
      sizeMaxPixels: 15,
      // Start the label just right of its dot so the name never covers the point.
      getPixelOffset: (band) => [dotRadiusPixels(band, zoom) + 4, 0],
      getTextAnchor: 'start',
      getAlignmentBaseline: 'center',
      fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
      characterSet: 'auto',
      fontSettings: { sdf: true },
      outlineWidth: 1,
      outlineColor: [8, 12, 17, 255],
      updateTriggers: {
        getColor: [activeFilter],
        getPixelOffset: [zoom],
      },
    }),
  ]
}
