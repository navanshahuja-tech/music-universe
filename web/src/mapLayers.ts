import { ArcLayer, LineLayer, PathLayer, ScatterplotLayer, SolidPolygonLayer, TextLayer } from '@deck.gl/layers'
import { familyOf, type RGB } from './genres'
import { ATMOSPHERE_HEIGHT, GLOBE_OVERLAY_PROPS, GlobeDepthFade, GlobeLabelFade, GlobeShading } from './globe'
import { ArtistPointsLayer } from './lib/artistPointsLayer'
import { countryLabelAlpha, morphDelay, type CountryLabel, type WorldBase } from './lib/worldGlobe'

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
  /** Popularity percentile within the genre family, 0–1 (mid-rank; for tiers). */
  fp: number
  /** Fame tier index into FAME_TIERS (popularity.ts). */
  ft: number
  /** Era index into ERAS (popularity.ts). */
  er: number
  /** Year the act started, if known. */
  b?: number
  /** 1 when `b` is estimated from a birth year. */
  e?: number
  /** Country code (MusicBrainz), if known. */
  c?: string
  /** Raw artist type code from map_points.json (g/p/o/v). */
  t?: string
  /** 1 when the act has ended (split up / deceased). */
  d?: number
  /** Region id (places.ts). */
  rg: string
  /** Artist type group id (places.ts ARTIST_TYPES). */
  ty: string
}

type MapLayerOptions = {
  bands: MapPoint[]
  visibleLabels: MapPoint[]
  /** Labels drawn left of their dot (the right side was taken). */
  leftLabelIds?: ReadonlySet<string>
  /** Globe only: when each name's fade in or out started (lib/labelFades). */
  labelFades?: { fades: ReadonlyMap<string, [number, number]>; until: number }
  /** Active filters (genre/festival, fame, era) as one predicate; null = no filter. */
  matches: ((band: MapPoint) => boolean) | null
  /** Changes whenever `matches` changes meaning (for deck.gl update triggers). */
  matchKey: string
  selectedBandId: string | null
  hoveredBandId: string | null
  /** Selected artist and its most similar artists, joined by connection lines. */
  selectedBand: MapPoint | null
  /** Artist under the pointer, if any (ringed). */
  hoveredBand?: MapPoint | null
  connections: MapPoint[]
  zoom: number
  /**
   * Characters for the label glyph atlas (lib/useLabelCharacters): warmed in idle time
   * instead of deck.gl's 'auto', which regrew the atlas mid-gesture.
   */
  labelCharacters: string
  /** Artists at or below this size score render as faint "dust" (level of detail). */
  starThreshold: number
  /**
   * Globe mode (3D view): positions come from `globePosition` ([lon, lat, altitude]),
   * an occluding sphere hides the far side, and connections become great-circle arcs.
   * Omitted for the 2D map, whose layers and props are unchanged.
   */
  globe?: {
    /** Lifted position, for the few labels, rings, arcs and taste markers. */
    position: (band: MapPoint) => [number, number, number]
    /** Changes whenever `position` changes (every zoom frame: the lift is continuous). */
    positionKey: string
    /**
     * The artist dots stay on the surface and are lifted on the GPU
     * (lib/artistPointsLayer), so zooming never recomputes all of them.
     */
    surface: (band: MapPoint) => [number, number, number]
    /** Changes (by identity) only when the globe positions themselves change. */
    surfaceKey: object
    /** Fame height in meters at full fame scale. */
    fameLift: (band: MapPoint) => number
    baseLift: number
    fameScale: number
    /** Strength of the atmosphere glow (0–1): full over the whole globe, gone up close. */
    atmosphere: number
    /**
     * The world globe (lib/worldGlobe): each dot's spot there, how far the dots have
     * morphed towards it (0 universe – 1 world) and the world map drawn under them.
     * While a morph runs, the few CPU-placed extras (labels, rings, arcs) are hidden.
     */
    world?: {
      position: (band: MapPoint) => [number, number, number]
      /** Changes (by identity) only when the world positions change. */
      positionKey: object
      morph: number
      morphing: boolean
      base: WorldBase | null
      /** Screen pixels per km at the globe's surface (country names show by size). */
      pixelsPerKm: number
    }
  }
  /** The signed-in user's favourites, ringed in gold. */
  favourites?: {
    bands: MapPoint[]
  }
  /**
   * Taste centre: its markers (map position, or [lon, lat, altitude] on the globe), up to
   * 3 when the picks form separate groups, and the picks, which get a gold ring.
   */
  taste?: {
    centres: TasteMarker[]
    picks: MapPoint[]
  }
}

export type TasteMarker = {
  position: [number, number] | [number, number, number]
  label: string
  /** The centre whose neighbours are listed: drawn larger. */
  active: boolean
}

const TASTE_GOLD: RGB = [255, 214, 107]
/** Same gold as the favourite star in the artist panel. */
const FAVOURITE_GOLD: RGB = TASTE_GOLD

/** Dark sphere drawn under the artists so the far side of the globe is hidden. */
const GLOBE_SURFACE: Array<Array<[number, number]>> = [
  [
    [-180, 90],
    [0, 90],
    [180, 90],
    [180, -90],
    [0, -90],
    [-180, -90],
  ],
]

/** A shell just above the globe for the atmosphere glow (globe.ts GlobeShading). */
const EARTH_RADIUS_METERS = 6_371_000
const ATMOSPHERE_SHELL: Array<Array<[number, number, number]>> = GLOBE_SURFACE.map((ring) =>
  ring.map(([lon, lat]): [number, number, number] => [lon, lat, ATMOSPHERE_HEIGHT * EARTH_RADIUS_METERS]),
)
const SURFACE_SHADING = [new GlobeShading({ mode: 'surface' })]
const ATMOSPHERE_SHADING = [new GlobeShading({ mode: 'atmosphere' })]
const ARTIST_GLOBE_EXTENSIONS = [...GLOBE_OVERLAY_PROPS.extensions, new GlobeDepthFade()]

const NO_IDS: ReadonlySet<string> = new Set()
const LABEL_GLOBE_EXTENSIONS = [...GLOBE_OVERLAY_PROPS.extensions, new GlobeLabelFade()]
const STEADY_LABEL: [number, number] = [0, 1]

/** Share by which dots shrink on the world globe. */
const WORLD_DOT_SHRINK = 0.4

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

/** Zoom (2D, or the globe's equivalent) past which dots grow again, to DEEP_SCALE. */
const DEEP_ZOOM = 6
const DEEP_SCALE = 2.2

/**
 * Dots shrink when zoomed out (so the universe reads as scattered stars) and grow
 * much slower than the map when zoomed in (held at 1.5×), so neighbours visibly
 * separate. Zoomed right in, where neighbours are already far apart, they grow a
 * little more (up to 2.2×) so the smallest dots are big enough to see and tap.
 */
export function zoomScale(zoom: number): number {
  const base = Math.min(1.5, Math.max(0.42, 2 ** (zoom * 0.35)))
  return zoom > DEEP_ZOOM ? Math.min(DEEP_SCALE, base * 2 ** ((zoom - DEEP_ZOOM) * 0.18)) : base
}

/** On-screen dot radius, clamped exactly as the scatterplot layer clamps it. */
export function dotRadiusPixels(band: MapPoint, zoom: number): number {
  return Math.min(
    RADIUS_MAX_PIXELS,
    Math.max(RADIUS_MIN_PIXELS, getRadius(band) * zoomScale(zoom)),
  )
}

/** A dot's radius before zoom scaling (see dotRadiusAt). */
export const baseDotRadius = getRadius

/**
 * dotRadiusPixels for a precomputed baseDotRadius, with the zoom scale worked out
 * once: label placement asks for thousands of radii per pass.
 */
export function dotRadiusAt(zoom: number): (base: number) => number {
  const scale = zoomScale(zoom)
  return (base) => Math.min(RADIUS_MAX_PIXELS, Math.max(RADIUS_MIN_PIXELS, base * scale))
}

export function createMapLayers({
  bands,
  visibleLabels,
  leftLabelIds = NO_IDS,
  labelFades,
  matches,
  matchKey,
  selectedBandId,
  hoveredBandId,
  selectedBand,
  hoveredBand,
  connections,
  zoom,
  labelCharacters,
  starThreshold,
  globe,
  favourites,
  taste,
}: MapLayerOptions) {
  const positionOf = globe
    ? globe.position
    : (band: MapPoint): [number, number] => [band.x, band.y]
  const suffix = globe ? '-globe' : ''
  const positionKey = globe?.positionKey ?? 0
  // Globe only: hide far-side artists in the shader instead of depth-testing them.
  const overlay = globe ? GLOBE_OVERLAY_PROPS : {}
  const connectedIds = new Set(connections.map((band) => band.id))
  const emphasizedBands = [
    ...new Map(
      [selectedBand, hoveredBand, ...connections]
        .filter((band): band is MapPoint => band !== null && band !== undefined)
        .map((band) => [band.id, band]),
    ).values(),
  ].sort((a, b) => a.s - b.s || a.p - b.p || b.name.localeCompare(a.name))
  const connectionKey = connections.map((band) => band.id).join(',')
  const activeFilter = matchKey
  // Dots are smaller on the world globe, where cities pack artists far closer together
  // than the music universe does; they shrink as they travel there.
  const dotFactor = 1 - WORLD_DOT_SHRINK * (globe?.world?.morph ?? 0)
  const radiusScale = zoomScale(zoom) * dotFactor
  const dotPixels = (band: MapPoint) => dotRadiusPixels(band, zoom) * dotFactor
  // Dust is decided on the GPU (lib/artistPointsLayer): an artist's score is -1 when
  // it can never be dust (highlighted, or matching the filters).
  const favouriteIds = new Set(favourites?.bands.map((band) => band.id))
  const favouriteKey = favourites
    ? favourites.bands.map((band) => band.id).join(',')
    : ''
  // Favourites are never dust, so their gold ring always has a dot inside.
  const dustScore = (band: MapPoint) =>
    isEmphasized(band) || favouriteIds.has(band.id) || (matches && matches(band)) ? -1 : band.s
  const colorFor = (band: MapPoint): RGB =>
    familyOf(band.f).color
  // The selection and its similar artists. The hovered artist is drawn by its own
  // small layer (hovered-dot) instead: a hover change then never recomputes the
  // attributes of all 155k dots, which made fast globe drags stutter.
  const isEmphasized = (band: MapPoint) =>
    connectedIds.has(band.id) || band.id === selectedBandId
  const hoveredDot =
    hoveredBand && hoveredBand.id === hoveredBandId && !isEmphasized(hoveredBand) ? [hoveredBand] : []

  const connectionData = selectedBand ? connections : []
  const connectionLayers = globe
    ? [
        // Great-circle arcs, lifted slightly so they stay above the globe surface. They
        // keep normal depth testing (no shader culling) so the globe itself hides the
        // part of an arc that passes behind it.
        new ArcLayer<MapPoint>({
          id: 'similar-connections-outline-globe',
          data: connectionData,
          pickable: false,
          greatCircle: true,
          getSourcePosition: () => (selectedBand ? positionOf(selectedBand) : [0, 0]),
          getTargetPosition: (band) => positionOf(band),
          getHeight: 0.04,
          getSourceColor: [6, 10, 14, 210],
          getTargetColor: [6, 10, 14, 210],
          getWidth: 4.5,
          widthUnits: 'pixels',
          updateTriggers: {
            getSourcePosition: [selectedBandId, positionKey],
            getTargetPosition: [positionKey],
          },
        }),
        new ArcLayer<MapPoint>({
          id: 'similar-connections-globe',
          data: connectionData,
          pickable: false,
          greatCircle: true,
          getSourcePosition: () => (selectedBand ? positionOf(selectedBand) : [0, 0]),
          getTargetPosition: (band) => positionOf(band),
          getHeight: 0.04,
          getSourceColor: (band) => [...colorFor(band), 235],
          getTargetColor: (band) => [...colorFor(band), 235],
          getWidth: 2,
          widthUnits: 'pixels',
          updateTriggers: {
            getSourcePosition: [selectedBandId, positionKey],
            getTargetPosition: [positionKey],
          },
        }),
      ]
    : [
        // Drawn first so the lines sit underneath the dots they connect. A dark, wider
        // underlay keeps the coloured line readable across dense clusters.
        new LineLayer<MapPoint>({
          id: 'similar-connections-outline',
          data: connectionData,
          pickable: false,
          getSourcePosition: () => [selectedBand?.x ?? 0, selectedBand?.y ?? 0],
          getTargetPosition: (band) => [band.x, band.y],
          getColor: [6, 10, 14, 210],
          getWidth: 4.5,
          widthUnits: 'pixels',
          updateTriggers: {
            getSourcePosition: [selectedBandId],
          },
        }),
        new LineLayer<MapPoint>({
          id: 'similar-connections',
          data: connectionData,
          pickable: false,
          getSourcePosition: () => [selectedBand?.x ?? 0, selectedBand?.y ?? 0],
          getTargetPosition: (band) => [band.x, band.y],
          getColor: (band) => [...colorFor(band), 235],
          getWidth: 2,
          widthUnits: 'pixels',
          updateTriggers: {
            getSourcePosition: [selectedBandId],
          },
        }),
      ]

  const layers = [
    ...(globe
      ? [
          new SolidPolygonLayer<Array<[number, number]>>({
            id: 'globe-surface',
            data: GLOBE_SURFACE,
            getPolygon: (polygon) => polygon,
            filled: true,
            getFillColor: [12, 19, 27, 255],
            extensions: SURFACE_SHADING,
          }),
          ...worldBaseLayers(globe.world),
          new SolidPolygonLayer<Array<[number, number, number]>>({
            id: 'globe-atmosphere',
            data: ATMOSPHERE_SHELL,
            getPolygon: (polygon) => polygon,
            filled: true,
            getFillColor: [96, 214, 236, 150],
            opacity: globe.atmosphere,
            visible: globe.atmosphere > 0.01,
            pickable: false,
            extensions: ATMOSPHERE_SHADING,
            // Hidden behind the globe, never hiding what is drawn after it.
            parameters: { depthWriteEnabled: false },
          }),
        ]
      : []),
    ...connectionLayers,
    new ArtistPointsLayer<MapPoint>({
      id: `artist-points${suffix}`,
      ...overlay,
      ...(globe ? { extensions: ARTIST_GLOBE_EXTENSIONS } : {}),
      data: bands,
      pickable: true,
      getPosition: globe ? globe.surface : positionOf,
      billboard: Boolean(globe),
      getRadius,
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
        if (matches) {
          return [red, green, blue, matches(band) || isEmphasized(band) ? 232 : 22]
        }
        return [red, green, blue, 235]
      },
      getLineColor: (band) =>
        isEmphasized(band) ? [247, 252, 255, 255] : [8, 12, 17, radiusScale < 0.8 ? 0 : 210],
      getFameLift: globe ? globe.fameLift : 0,
      getDustScore: dustScore,
      ...(globe?.world
        ? {
            getWorldPosition: globe.world.position,
            getMorphDelay: (band: MapPoint) => morphDelay(band.id),
            morph: globe.world.morph,
          }
        : {}),
      baseLift: globe?.baseLift ?? 0,
      fameScale: globe?.fameScale ?? 0,
      dustThreshold: starThreshold,
      dustRadiusFactor: DUST_RADIUS_FACTOR,
      // With a filter on, non-matching artists are already faint (alpha 22).
      dustAlpha: matches ? -1 : DUST_ALPHA,
      updateTriggers: {
        getPosition: [globe?.surfaceKey ?? 0],
        getFameLift: [globe?.surfaceKey ?? 0],
        getWorldPosition: [globe?.world?.positionKey ?? 0],
        getDustScore: [activeFilter, selectedBandId, connectionKey, favouriteKey],
        getFillColor: [activeFilter, selectedBandId, connectionKey],
        getLineColor: [selectedBandId, radiusScale < 0.8, connectionKey],
        getLineWidth: [selectedBandId, connectionKey],
      },
    }),
    // The hovered artist, drawn over its own dot at full colour with a white outline
    // (as an emphasized dot looks in artist-points), even when it is dust or filtered out.
    new ScatterplotLayer<MapPoint>({
      id: `hovered-dot${suffix}`,
      ...overlay,
      data: hoveredDot,
      pickable: false,
      getPosition: positionOf,
      billboard: Boolean(globe),
      getRadius: (band) => dotPixels(band),
      radiusUnits: 'pixels',
      filled: true,
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: 1.5,
      getFillColor: (band) => [...colorFor(band), matches ? 232 : 235],
      getLineColor: [247, 252, 255, 255],
      updateTriggers: {
        getPosition: [positionKey],
        getRadius: [zoom],
        getFillColor: [activeFilter],
      },
    }),
    ...(favourites?.bands.length
      ? [
          // A thin gold ring, just clear of the dot, marks the user's favourites. Faint
          // when a filter hides the artist.
          new ScatterplotLayer<MapPoint>({
            id: `favourite-rings${suffix}`,
            ...overlay,
            data: favourites.bands,
            pickable: false,
            getPosition: positionOf,
            billboard: Boolean(globe),
            getRadius: (band) => dotPixels(band) + 2.5,
            radiusUnits: 'pixels',
            filled: false,
            stroked: true,
            lineWidthUnits: 'pixels',
            getLineWidth: 1.2,
            getLineColor: (band) => [
              ...FAVOURITE_GOLD,
              matches && !matches(band) ? 60 : 215,
            ],
            updateTriggers: {
              getPosition: [positionKey],
              getRadius: [zoom],
              getLineWidth: [favouriteKey],
              getLineColor: [favouriteKey, activeFilter],
            },
          }),
        ]
      : []),
    new ScatterplotLayer<MapPoint>({
      id: `selected-ring${suffix}`,
      ...overlay,
      // The few highlighted artists, looked up directly instead of scanning all 155k
      // every frame; sorted into the same order as the draw order (`bands`).
      data: emphasizedBands,
      pickable: false,
      getPosition: positionOf,
      billboard: Boolean(globe),
      getRadius: (band) => dotPixels(band) + 3.5,
      radiusUnits: 'pixels',
      filled: false,
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: (band) => (connectedIds.has(band.id) ? 1.2 : 1.6),
      getLineColor: (band) =>
        connectedIds.has(band.id) ? [...colorFor(band), 230] : [188, 255, 239, 240],
      updateTriggers: {
        getPosition: [positionKey],
        getRadius: [zoom],
        getLineColor: [connectionKey],
        getLineWidth: [connectionKey],
      },
    }),
    ...(taste ? tasteLayers(taste, positionOf, zoom, suffix, positionKey, overlay) : []),
    // Overlap-free placement is computed on the CPU (App.tsx visibleLabels), so no
    // GPU collision extension is needed.
    new TextLayer<MapPoint>({
      id: `artist-labels${suffix}`,
      ...overlay,
      ...(globe
        ? {
            extensions: LABEL_GLOBE_EXTENSIONS,
            getLabelFade: (band: MapPoint) => labelFades?.fades.get(band.id) ?? STEADY_LABEL,
            labelFadeUntil: labelFades?.until ?? 0,
          }
        : {}),
      data: visibleLabels,
      pickable: true,
      getPosition: positionOf,
      getText: (band) => band.name,
      getColor: (band) => {
        const isDimmed = matches !== null && !matches(band) && !isEmphasized(band)
        return isDimmed ? [168, 181, 194, 85] : [230, 239, 244, 250]
      },
      getSize: 12,
      sizeUnits: 'pixels',
      sizeMinPixels: 9,
      sizeMaxPixels: 15,
      // Start the label just beside its dot (right, or left when the placement chose
      // that side) so the name never covers the point. Favourites leave room for
      // their gold ring.
      getPixelOffset: (band) => {
        const gap = dotPixels(band) + (favouriteIds.has(band.id) ? 6 : 4)
        return [leftLabelIds.has(band.id) ? -gap : gap, 0]
      },
      getTextAnchor: (band) => (leftLabelIds.has(band.id) ? 'end' : 'start'),
      getAlignmentBaseline: 'center',
      fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
      // 32 px SDF glyphs (labels draw at ≤15 px): the full atlas is ~1024×4096 instead
      // of ~1024×11500 at deck.gl's default 64 px — a quarter of the memory on phones.
      characterSet: labelCharacters,
      fontSettings: { sdf: true, fontSize: 32, buffer: 4, radius: 8 },
      outlineWidth: 1,
      outlineColor: [8, 12, 17, 255],
      updateTriggers: {
        getPosition: [positionKey],
        // deck.gl only re-reads characterSet when the text is updated.
        getText: [labelCharacters],
        getColor: [activeFilter],
        getPixelOffset: [zoom, favouriteKey, leftLabelIds],
        getTextAnchor: [leftLabelIds],
        getLabelFade: [labelFades?.fades],
      },
    }),
  ]
  // While the dots morph between globes, only the globe, its map and the dots are drawn:
  // labels, rings and arcs sit at settled positions, so they return once it ends.
  return globe?.world?.morphing ? layers.filter((layer) => MORPH_KEEPS.has(layer.id)) : layers
}

const MORPH_KEEPS = new Set([
  'globe-surface',
  'globe-atmosphere',
  'world-land',
  'world-borders',
  'world-countries',
  'artist-points-globe',
])

// The map is depth-tested against the globe (not culled per vertex like the dots: a
// polygon or line crossing the horizon would stretch into streaks), and pulled slightly
// towards the camera so it never z-fights with the surface under it.
const LAND_SHADING = [new GlobeShading({ mode: 'surface' })]
const MAP_DEPTH = { depthCompare: 'less-equal' as const, depthWriteEnabled: false, depthBias: -4, depthBiasSlopeScale: -4 }

/** Land and country borders of the world globe, fading in as the dots morph to it. */
function worldBaseLayers(world: NonNullable<NonNullable<MapLayerOptions['globe']>['world']> | undefined) {
  if (!world?.base || world.morph <= 0.001) return []
  const opacity = Math.min(1, world.morph * 1.4)
  return [
    new SolidPolygonLayer<number[][]>({
      id: 'world-land',
      data: world.base.land,
      getPolygon: (rings) => rings.map((ring) => pairs(ring)),
      filled: true,
      getFillColor: [34, 48, 62, 255],
      opacity,
      pickable: false,
      extensions: LAND_SHADING,
      parameters: MAP_DEPTH,
    }),
    new PathLayer<number[]>({
      id: 'world-borders',
      data: world.base.borders,
      getPath: (line) => pairs(line),
      getColor: [120, 146, 168, 110],
      getWidth: 0.8,
      widthUnits: 'pixels',
      opacity,
      pickable: false,
      parameters: MAP_DEPTH,
    }),
    ...countryNameLayers(world.base.countries ?? [], world.pixelsPerKm, opacity),
  ]
}

/**
 * Country names painted flat on the globe (not facing the camera) in dark ink, at a
 * fixed size on the ground: the big countries read from far out, smaller ones fade in
 * as their letters grow large enough while zooming in.
 */
function countryNameLayers(countries: CountryLabel[], pixelsPerKm: number, opacity: number) {
  // Names large enough to read; recomputed only when the visible set or fades change.
  const shown = countries.filter((country) => countryLabelAlpha(country[3], pixelsPerKm) > 0)
  if (!shown.length) return []
  const fadeKey = shown.map((country) => Math.round(countryLabelAlpha(country[3], pixelsPerKm) * 20)).join(',')
  return [
    new TextLayer<CountryLabel>({
      id: 'world-countries',
      data: shown,
      getText: (country) => country[0].toUpperCase(),
      getPosition: (country) => [country[1], country[2]],
      getSize: (country) => country[3] * 1000,
      sizeUnits: 'meters',
      sizeMaxPixels: 72,
      billboard: false,
      // deck.gl lays flat text on the globe upside down; turn it the right way up.
      getAngle: 180,
      getColor: (country) => [4, 8, 12, Math.round(150 * countryLabelAlpha(country[3], pixelsPerKm))],
      fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
      fontWeight: 700,
      fontSettings: { sdf: true, fontSize: 64, buffer: 6 },
      characterSet: 'auto',
      opacity,
      pickable: false,
      parameters: MAP_DEPTH,
      updateTriggers: { getColor: [fadeKey] },
    }),
  ]
}

function pairs(flat: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = []
  for (let index = 0; index + 1 < flat.length; index += 2) out.push([flat[index], flat[index + 1]])
  return out
}

/** Gold rings round the picks, and a glowing marker with a label for each centre. */
function tasteLayers(
  taste: NonNullable<MapLayerOptions['taste']>,
  positionOf: (band: MapPoint) => [number, number] | [number, number, number],
  zoom: number,
  suffix: string,
  positionKey: string | number,
  overlay: object,
) {
  const pickKey = taste.picks.map((band) => band.id).join(',')
  const markerKey = taste.centres.map((marker) => `${marker.position.join(':')}:${marker.active}`).join('|')
  // Inactive markers first, so the active one is drawn on top.
  const markers = [...taste.centres].sort((a, b) => Number(a.active) - Number(b.active))
  const glow = (marker: TasteMarker) => (marker.active ? 26 : 18)
  return [
    new ScatterplotLayer<MapPoint>({
      id: `taste-picks${suffix}`,
      ...overlay,
      data: taste.picks,
      pickable: false,
      getPosition: positionOf,
      billboard: Boolean(suffix),
      getRadius: (band) => dotRadiusPixels(band, zoom) + 4,
      radiusUnits: 'pixels',
      filled: false,
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: 1.6,
      getLineColor: [...TASTE_GOLD, 235],
      updateTriggers: { getPosition: [positionKey, pickKey], getRadius: [zoom, pickKey] },
    }),
    new ScatterplotLayer<TasteMarker>({
      id: `taste-glow${suffix}`,
      ...overlay,
      data: markers,
      pickable: false,
      getPosition: (marker) => marker.position,
      billboard: Boolean(suffix),
      getRadius: glow,
      radiusUnits: 'pixels',
      filled: true,
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: 1,
      getFillColor: (marker) => [...TASTE_GOLD, marker.active ? 46 : 30],
      getLineColor: (marker) => [...TASTE_GOLD, marker.active ? 120 : 80],
      updateTriggers: { getPosition: [markerKey], getRadius: [markerKey], getFillColor: [markerKey], getLineColor: [markerKey] },
    }),
    new ScatterplotLayer<TasteMarker>({
      id: `taste-centre${suffix}`,
      ...overlay,
      data: markers,
      pickable: false,
      getPosition: (marker) => marker.position,
      billboard: Boolean(suffix),
      getRadius: (marker) => (marker.active ? 7 : 5),
      radiusUnits: 'pixels',
      filled: true,
      stroked: true,
      lineWidthUnits: 'pixels',
      getLineWidth: 2,
      getFillColor: [...TASTE_GOLD, 255],
      getLineColor: [255, 255, 255, 255],
      updateTriggers: { getPosition: [markerKey], getRadius: [markerKey] },
    }),
    new TextLayer<TasteMarker>({
      id: `taste-label${suffix}`,
      ...overlay,
      data: markers,
      pickable: false,
      getPosition: (marker) => marker.position,
      getText: (marker) => marker.label,
      getColor: (marker) => (marker.active ? [255, 232, 170, 255] : [255, 232, 170, 200]),
      getSize: (marker) => (marker.active ? 13 : 12),
      sizeUnits: 'pixels',
      getPixelOffset: (marker) => [0, glow(marker) + 10],
      getTextAnchor: 'middle',
      getAlignmentBaseline: 'center',
      fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
      fontWeight: 600,
      characterSet: 'auto',
      fontSettings: { sdf: true, fontSize: 32, buffer: 4, radius: 8 },
      outlineWidth: 1,
      outlineColor: [8, 12, 17, 255],
      updateTriggers: {
        getPosition: [markerKey],
        getText: [markerKey, taste.centres.map((marker) => marker.label).join('|')],
        getColor: [markerKey],
        getSize: [markerKey],
        getPixelOffset: [markerKey],
      },
    }),
  ]
}
