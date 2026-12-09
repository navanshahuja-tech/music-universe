import { labelTextWidth } from './lib/labelWidth'
import { besideBox, LabelGrid, type PlacedLabels } from './lib/labelGrid'
import {
  _GlobeController as GlobeController,
  _GlobeView as GlobeView,
  _GlobeViewport as GlobeViewport,
  LayerExtension,
} from '@deck.gl/core'
import type { MapPoint } from './mapLayers'

/** Globe camera: deck.gl GlobeView view state. */
export type GlobeState = {
  longitude: number
  latitude: number
  zoom: number
  /** Roll of the globe on screen; free rotation changes it. */
  bearing?: number
  minZoom: number
  maxZoom: number
}

type Rect = { left: number; top: number; right: number; bottom: number }

type Vec3 = [number, number, number]

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/**
 * GlobeController with free (trackball) rotation.
 *
 * deck.gl's controller already rotates the globe about the camera's own axes, but it
 * locks "north up" whenever the bearing is within 1° of zero: horizontal drags then
 * spin around the polar axis and latitude is clamped short of the poles, i.e. the
 * globe turns on a fixed axis. This subclass undoes that lock at the start of every
 * drag by restoring the camera-frame horizontal axis (position × right, using
 * deck.gl's own tangent basis), so the globe can be rolled in any direction, over the
 * poles, and keeps spinning freely after a flick.
 */
export class FreeGlobeController extends GlobeController {
  /**
   * Pinch release without zoom inertia (pan/flick inertia is kept). deck.gl derives the
   * release velocity from the last two pinch events' timestamps; on iPhones the release
   * often lands in the same millisecond as the last move, giving an infinite velocity
   * that threw the globe to its zoom limit. The 2D map has no inertia at all.
   */
  protected _onPinchEnd(event: Parameters<GlobeController['_onPinchEnd']>[0]) {
    const inertia = this.inertia
    this.inertia = 0
    try {
      return super._onPinchEnd(event)
    } finally {
      this.inertia = inertia
    }
  }

  constructor(...args: ConstructorParameters<typeof GlobeController>) {
    super(...args)
    const self = this as unknown as { ControllerState: new (...a: never[]) => object }
    const BaseState = self.ControllerState as unknown as new (...a: never[]) => {
      panStart(params: unknown): {
        getState(): Record<string, unknown>
        _getUpdatedState(update: Record<string, unknown>): unknown
      }
      getViewportProps(): { longitude: number; latitude: number; bearing?: number }
    }
    self.ControllerState = class FreeGlobeState extends BaseState {
      panStart(params: unknown) {
        const next = super.panStart(params)
        const state = next.getState()
        if (!state.startPanLockBearing) return next
        const { longitude, latitude, bearing = 0 } = this.getViewportProps()
        const phi = (latitude * Math.PI) / 180
        const lambda = (longitude * Math.PI) / 180
        const b = (bearing * Math.PI) / 180
        const position: Vec3 = [
          Math.cos(phi) * Math.cos(lambda),
          Math.cos(phi) * Math.sin(lambda),
          Math.sin(phi),
        ]
        const north: Vec3 = [-Math.sin(phi) * Math.cos(lambda), -Math.sin(phi) * Math.sin(lambda), Math.cos(phi)]
        const east: Vec3 = [-Math.sin(lambda), Math.cos(lambda), 0]
        const right: Vec3 = [
          east[0] * Math.cos(b) - north[0] * Math.sin(b),
          east[1] * Math.cos(b) - north[1] * Math.sin(b),
          east[2] * Math.cos(b) - north[2] * Math.sin(b),
        ]
        const frame = state.startPanCameraFrame as Record<string, unknown>
        return next._getUpdatedState({
          startPanCameraFrame: { ...frame, axisHorizontal: cross(position, right) },
          startPanLockBearing: false,
        }) as typeof next
      }
    } as unknown as new (...a: never[]) => object
  }
}

// farZMultiplier: artists lifted by fame can sit beyond the default far plane near the rim.
export const GLOBE_VIEW = new GlobeView({
  id: 'globe',
  controller: { type: FreeGlobeController, inertia: 400 },
  resolution: 5,
  farZMultiplier: 2,
})

const MAX_LATITUDE = 85.051129

/**
 * deck.gl draws the globe at scale 2^zoom / (π·cos(latitude)), so the same `zoom`
 * looks larger away from the equator. This is the equator-equivalent zoom, i.e. the
 * true on-screen scale, used for dot sizes, labels, lift, framing and flights.
 */
export function effectiveZoom(state: { zoom: number; latitude: number }): number {
  const latitude = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, state.latitude))
  return state.zoom - Math.log2(Math.cos((latitude * Math.PI) / 180))
}

/** Inverse of effectiveZoom: the deck.gl zoom that gives `effective` at `latitude`. */
export function deckZoom(effective: number, latitude: number): number {
  const clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, latitude))
  return effective + Math.log2(Math.cos((clamped * Math.PI) / 180))
}

/**
 * Hides vertices on the far side of the globe using deck.gl's ray/sphere test.
 * Artists are drawn without depth-testing against the surface: near the rim the
 * surface curves toward the camera so steeply that it would clip the front-side
 * dots into "C" shapes. With this, front artists are always whole and far-side
 * artists are always hidden.
 */
export class GlobeBackfaceCull extends LayerExtension {
  static extensionName = 'GlobeBackfaceCull'

  getShaders() {
    return {
      inject: {
        'vs:DECKGL_FILTER_GL_POSITION': `
          if (project_globe_is_occluded(geometry.position.xyz)) {
            position = vec4(0.0, 0.0, 2.0, 1.0);
          }
        `,
      },
    }
  }
}

// Shared shader code for GlobeShading and GlobeDepthFade. In globe mode deck.gl's
// common space has the globe's centre at the origin and the camera at
// project.cameraPosition, so a point's position is also its outward normal.
const GLOBE_VIEW_DECLARATIONS = `
out vec3 vGlobeNormal;
out vec3 vGlobeView;
out vec3 vGlobeLight;
`
const GLOBE_VIEW_VARYINGS = `
in vec3 vGlobeNormal;
in vec3 vGlobeView;
in vec3 vGlobeLight;
`
const GLOBE_VIEW_COMPUTE = `
  {
    vec3 p = geometry.position.xyz;
    vGlobeNormal = p;
    vGlobeView = project.cameraPosition - p;
    // Screen right and up in common space are the gradients of clip x and y.
    mat4 m = project.viewProjectionMatrix;
    vec3 toCamera = normalize(project.cameraPosition);
    vec3 right = vec3(m[0][0], m[1][0], m[2][0]);
    vec3 up = vec3(m[0][1], m[1][1], m[2][1]);
    right = normalize(right - dot(right, toCamera) * toCamera);
    up = normalize(up - dot(up, toCamera) * toCamera);
    // A key light above and to the left of the camera, fixed on screen as the globe turns.
    vGlobeLight = normalize(toCamera * 0.85 + up * 0.6 - right * 0.45);
  }
`

/**
 * Makes the globe read as a ball rather than a flat disc.
 *
 * - `surface`: soft lighting from the upper left, darker toward the far edge, with a
 *   faint teal rim where the surface turns away.
 * - `atmosphere`: for a slightly larger shell drawn over the surface; it shows only
 *   near the shell's own edge, as a glow just inside and outside the globe's rim.
 */
export class GlobeShading extends LayerExtension<{ mode: 'surface' | 'surface-light' | 'atmosphere' }> {
  static extensionName = 'GlobeShading'

  getShaders(this: unknown, extension: GlobeShading) {
    const color =
      extension.opts.mode === 'surface-light'
        ? `
          // Daylight: an even, bright surface with only a soft falloff toward the rim.
          float diffuse = max(dot(n, normalize(vGlobeLight)), 0.0);
          float rim = pow(1.0 - clamp(facing, 0.0, 1.0), 2.0);
          color.rgb = color.rgb * (0.9 + 0.12 * diffuse) - vec3(0.10, 0.07, 0.03) * rim;
        `
        : extension.opts.mode === 'surface'
        ? `
          float diffuse = max(dot(n, normalize(vGlobeLight)), 0.0);
          float rim = pow(1.0 - clamp(facing, 0.0, 1.0), 3.0);
          float sheen = pow(diffuse, 14.0);
          color.rgb = color.rgb * (0.3 + 1.6 * diffuse) + vec3(0.07, 0.13, 0.16) * sheen
            + vec3(0.09, 0.30, 0.36) * rim * 0.5;
        `
        : `
          // Brightest at the shell's edge (facing 0), gone by facing 0.45; the far half
          // (facing < 0) never shows.
          float glow = facing <= 0.0 ? 0.0 : pow(1.0 - smoothstep(0.0, 0.45, facing), 2.2);
          color.a *= glow * smoothstep(0.0, 0.05, facing);
        `
    return {
      inject: {
        'vs:#decl': GLOBE_VIEW_DECLARATIONS,
        'vs:DECKGL_FILTER_GL_POSITION': GLOBE_VIEW_COMPUTE,
        'fs:#decl': GLOBE_VIEW_VARYINGS,
        'fs:DECKGL_FILTER_COLOR': `
          vec3 n = normalize(vGlobeNormal);
          float facing = dot(n, normalize(vGlobeView));
          ${color}
        `,
      },
    }
  }
}

/** Atmosphere shell height, as a share of the globe radius. */
export const ATMOSPHERE_HEIGHT = 0.06

/**
 * Depth cue for the artists on the globe: dots toward the rim (turning away from the
 * camera) are dimmer, so the front of the ball stands out.
 */
export class GlobeDepthFade extends LayerExtension {
  static extensionName = 'GlobeDepthFade'

  getShaders() {
    return {
      inject: {
        'vs:#decl': GLOBE_VIEW_DECLARATIONS,
        'vs:DECKGL_FILTER_GL_POSITION': GLOBE_VIEW_COMPUTE,
        'fs:#decl': GLOBE_VIEW_VARYINGS,
        'fs:DECKGL_FILTER_COLOR': `
          float facing = dot(normalize(vGlobeNormal), normalize(vGlobeView));
          float depth = smoothstep(0.0, 0.55, facing);
          color.rgb *= mix(0.55, 1.0, depth);
          color.a *= mix(0.45, 1.0, depth);
        `,
      },
    }
  }
}

/** Layer props for globe artists, arcs and labels: culled, not depth-tested. */
export const GLOBE_OVERLAY_PROPS = {
  extensions: [new GlobeBackfaceCull()],
  parameters: { depthCompare: 'always' as const, depthWriteEnabled: false },
}

const EARTH_RADIUS_METERS = 6_371_000
/** Height of the lift above the surface, in screen pixels. */
const LIFT_PIXELS = 8

/**
 * Altitude for dots, arcs and labels so they never z-fight with (or dip behind) the
 * globe surface. It is a fixed number of screen pixels, not meters: a fixed 150 km
 * lift was right for the whole-globe view, but at deep zoom the camera is only
 * ~200 km above the surface, so the artists were magnified ~4× by perspective.
 * It follows the zoom continuously (the artist dots apply it on the GPU, see
 * lib/artistPointsLayer). All artists share it, so it acts like a slightly larger
 * sphere (no relative distortion).
 */
export function globeAltitude(zoom: number): number {
  return (LIFT_PIXELS * EARTH_RADIUS_METERS) / pixelsPerRadian(zoom)
}

/**
 * Fame height (3D only): artists rise above the globe by popularity within their
 * genre (size score s, see popularity.ts). Underground artists stay on the solid
 * globe, where zoomed-in reading works; legends float in an outer shell. The steep
 * curve matches dot size: s=0.5 → 1% of the maximum, s=0.9 → 48%, s=0.95 → 70%,
 * s=0.99 → 93%.
 * (Underground-at-the-core was considered, but the camera cannot go inside the globe,
 * so deep artists would always be thousands of km away and unreadable.)
 */
export const FAME_LIFT_MAX = 0.35 // of the globe radius
const FAME_CURVE = 7

export function fameLiftMeters(sizeScore: number): number {
  return FAME_LIFT_MAX * EARTH_RADIUS_METERS * sizeScore ** FAME_CURVE
}

/**
 * Share of the fame height applied at a zoom: full over the whole-globe view, easing
 * to zero by FAME_FADE_LEVELS zoom levels closer. deck.gl sizes "pixels" by
 * perspective relative to the surface, so lifted artists near a close camera would be
 * magnified (huge labels and dots); flattening on approach keeps zoomed-in reading
 * exact while the overview shows the fame structure.
 */
const FAME_FADE_START = 0.75 // zoom levels above the whole-globe view
const FAME_FADE_LEVELS = 3

export function fameLiftScale(zoom: number, wholeGlobeZoom: number): number {
  const progress = (zoom - wholeGlobeZoom - FAME_FADE_START) / FAME_FADE_LEVELS
  const clamped = Math.min(1, Math.max(0, progress))
  // Smoothstep, so the flattening starts and ends gently.
  return 1 - clamped * clamped * (3 - 2 * clamped)
}

/**
 * Zoom at which an artist's surroundings read as separate dots. Positions are at
 * least 6e-4 rad apart (build_musicbrainz_map.py SPHERE_MIN_SEPARATION); at zoom z
 * one radian spans about 81.5·2^z px, so zoom 8.3 puts neighbours ≥ 15 px apart.
 */
export const GLOBE_FOCUS_ZOOM = 8.3
export const GLOBE_MAX_ZOOM = 12

/** Pixels per radian of great-circle distance at a given globe zoom. */
export function pixelsPerRadian(zoom: number): number {
  return (512 * 2 ** zoom) / (2 * Math.PI)
}

/** Zoom at which the whole globe fills about 85% of the stage height. */
export function globeFitZoom(stageHeight: number): number {
  return Math.log2((0.425 * Math.max(stageHeight, 200)) / pixelsPerRadian(0))
}

/**
 * Globe zoom → the 2D map zoom that gives the same dot sizes. Calibrated so the
 * whole-globe view matches the 2D overview and dots then grow at the same rate.
 */
export function sizeZoomForGlobe(globeZoom: number, stageHeight: number, overviewZoom2d: number) {
  return overviewZoom2d + (globeZoom - globeFitZoom(stageHeight))
}

export function unitVector(lon: number, lat: number): [number, number, number] {
  const phi = (lat * Math.PI) / 180
  const lambda = (lon * Math.PI) / 180
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)]
}

export function angularDistance(a: [number, number], b: [number, number]): number {
  const [ax, ay, az] = unitVector(a[0], a[1])
  const [bx, by, bz] = unitVector(b[0], b[1])
  return Math.acos(Math.min(1, Math.max(-1, ax * bx + ay * by + az * bz)))
}

/** Normalised mean direction of several [lon, lat] points, as [lon, lat]. */
export function centroid(points: Array<[number, number]>): [number, number] {
  let x = 0
  let y = 0
  let z = 0
  for (const [lon, lat] of points) {
    const [px, py, pz] = unitVector(lon, lat)
    x += px
    y += py
    z += pz
  }
  const length = Math.hypot(x, y, z) || 1
  return [(Math.atan2(y, x) * 180) / Math.PI, (Math.asin(z / length) * 180) / Math.PI]
}

/**
 * Screen position of a point, or null when it is on (or too close to) the far side
 * of the globe. `minFacing` is the minimum cosine between the point and the view
 * centre; a little above 0 keeps labels off the crowded rim. `extraAltitude` is the
 * artist's fame height, if any.
 */
export function makeGlobeProjector(
  state: GlobeState,
  width: number,
  height: number,
  minFacing = 0.15,
) {
  const viewport = new GlobeViewport({
    width,
    height,
    longitude: state.longitude,
    latitude: state.latitude,
    zoom: state.zoom,
    bearing: state.bearing ?? 0,
  })
  const [cx, cy, cz] = unitVector(state.longitude, state.latitude)
  const altitude = globeAltitude(effectiveZoom(state))
  return (lon: number, lat: number, extraAltitude = 0): [number, number] | null => {
    const [px, py, pz] = unitVector(lon, lat)
    if (px * cx + py * cy + pz * cz < minFacing) return null
    const [x, y] = viewport.project([lon, lat, altitude + extraAltitude])
    return [x, y]
  }
}

/** deck.gl's globe world radius (GlobeViewport GLOBE_RADIUS). */
const DECK_GLOBE_RADIUS = 256

/**
 * deck.gl globe world-space direction of (lon, lat): GlobeViewport.projectPosition
 * without the radius, so it can be precomputed once per artist.
 */
export function deckGlobeDirection(lon: number, lat: number): [number, number, number] {
  const lambda = (lon * Math.PI) / 180
  const phi = (lat * Math.PI) / 180
  const cosPhi = Math.cos(phi)
  return [Math.sin(lambda) * cosPhi, -Math.cos(lambda) * cosPhi, Math.sin(phi)]
}

function estimateLabelWidth(name: string): number {
  return Math.max(26, labelTextWidth(name))
}

/** Per-artist numbers for the label fast path, aligned with the ordered artists. */
export type OrderedLabelTraits = {
  /** fameLiftMeters at full fame height. */
  lift: Float32Array
  /** Dot radius before zoom scaling (baseDotRadius). */
  radius: Float32Array
  /** Estimated label width in pixels. */
  width: Float32Array
}

/**
 * Worked out once per artist list, so placing labels while the globe turns is
 * array reads instead of powers and name lookups for tens of thousands of artists.
 */
export function orderedLabelTraits(
  ordered: MapPoint[],
  baseRadius: (band: MapPoint) => number,
): OrderedLabelTraits {
  const lift = new Float32Array(ordered.length)
  const radius = new Float32Array(ordered.length)
  const width = new Float32Array(ordered.length)
  ordered.forEach((band, index) => {
    lift[index] = fameLiftMeters(band.s)
    radius[index] = baseRadius(band)
    width[index] = estimateLabelWidth(band.name)
  })
  return { lift, radius, width }
}

/**
 * Overlap-free label placement for the globe: same rules as the 2D map (priority
 * artists first, then by size score; never under the floating panels), using the
 * globe projection and skipping the far side.
 */
export function placeGlobeLabels({
  priority,
  ordered,
  orderedUnits,
  orderedWorld,
  orderedTraits,
  position,
  view,
  project,
  liftScale,
  baseRadiusOf,
  radiusAt,
  width,
  height,
  obstacles,
  include,
  maxLabels,
}: {
  /** Labelled first, regardless of the filter (selection and its similar artists). */
  priority: MapPoint[]
  /** Everyone else, most prominent first. */
  ordered: MapPoint[]
  /**
   * Unit vectors aligned with `ordered` (x, y, z per artist; NaN when unplaced). A flat
   * typed array keeps the per-frame visibility pre-check over 155k artists cheap enough
   * for phones while the globe rotates.
   */
  orderedUnits: Float32Array
  /** deck.gl world directions aligned with `ordered` (see deckGlobeDirection). */
  orderedWorld: Float64Array
  /** Lift, base radius and label width aligned with `ordered` (orderedLabelTraits). */
  orderedTraits: OrderedLabelTraits
  position: (band: MapPoint) => [number, number] | undefined
  view: GlobeState
  project: (lon: number, lat: number, extraAltitude?: number) => [number, number] | null
  /** Share of fameLiftMeters applied (0 when fame height is off). */
  liftScale: number
  /** Dot radius before zoom scaling (baseDotRadius), for the priority artists. */
  baseRadiusOf: (band: MapPoint) => number
  /** On-screen dot radius for a base radius (dotRadiusAt). */
  radiusAt: (base: number) => number
  width: number
  height: number
  obstacles: Rect[]
  include: (band: MapPoint) => boolean
  maxLabels: number
}): PlacedLabels<MapPoint> {
  const grid = new LabelGrid(obstacles)
  const labels: MapPoint[] = []
  const left = new Set<string>()
  // Anything further from the view centre than the screen's half-diagonal (plus a
  // margin) cannot be on screen: skip it with one dot product instead of projecting.
  const [cx, cy, cz] = unitVector(view.longitude, view.latitude)
  const reach = Math.min(
    Math.PI / 2,
    (1.2 * Math.hypot(width, height)) / 2 / pixelsPerRadian(effectiveZoom(view)),
  )
  const minDot = Math.cos(reach)

  const tryPlace = (band: MapPoint) => {
    const lonLat = position(band)
    if (!lonLat) return
    const screen = project(lonLat[0], lonLat[1], fameLiftMeters(band.s) * liftScale)
    if (!screen) return
    const [x, y] = screen
    if (x < 0 || y < 9 || x > width || y > height - 9) return
    const slot = besideBox(grid, x, y, radiusAt(baseRadiusOf(band)) + 4, estimateLabelWidth(band.name), width)
    if (!slot) return
    grid.add(slot.box)
    labels.push(band)
    if (slot.onLeft) left.add(band.id)
  }

  const priorityIds = new Set(priority.map((band) => band.id))
  for (const band of priority) {
    if (labels.length >= maxLabels) break
    tryPlace(band)
  }

  // Fast path for everyone else: the same maths as GlobeViewport.project (world
  // position = direction × radius, then the pixel projection matrix), inlined with
  // no allocations — this runs for tens of thousands of artists per frame.
  const viewport = new GlobeViewport({
    width,
    height,
    longitude: view.longitude,
    latitude: view.latitude,
    zoom: view.zoom,
    bearing: view.bearing ?? 0,
  })
  const m = viewport.pixelProjectionMatrix as unknown as ArrayLike<number>
  const baseAltitude = globeAltitude(effectiveZoom(view))
  // Same facing cut-off as makeGlobeProjector (minFacing 0.15) and the reach test.
  const threshold = Math.max(minDot, 0.15)
  const { lift, radius: baseRadius, width: labelWidth } = orderedTraits
  for (let index = 0; index < ordered.length; index += 1) {
    if (labels.length >= maxLabels) break
    const k = index * 3
    // NaN (unplaced) fails the comparison and is skipped too.
    if (!(orderedUnits[k] * cx + orderedUnits[k + 1] * cy + orderedUnits[k + 2] * cz >= threshold)) {
      continue
    }
    const radius = ((baseAltitude + lift[index] * liftScale) / EARTH_RADIUS_METERS + 1) * DECK_GLOBE_RADIUS
    const wx = orderedWorld[k] * radius
    const wy = orderedWorld[k + 1] * radius
    const wz = orderedWorld[k + 2] * radius
    const w = m[3] * wx + m[7] * wy + m[11] * wz + m[15]
    if (!(w > 0)) continue // behind the camera
    const x = (m[0] * wx + m[4] * wy + m[8] * wz + m[12]) / w
    const y = (m[1] * wx + m[5] * wy + m[9] * wz + m[13]) / w
    if (x < 0 || y < 9 || x > width || y > height - 9) continue
    // Cheapest tests first: this runs for every artist facing the camera.
    const slot = besideBox(grid, x, y, radiusAt(baseRadius[index]) + 4, labelWidth[index], width)
    if (!slot) continue
    const band = ordered[index]
    if (priorityIds.has(band.id) || !include(band)) continue
    grid.add(slot.box)
    labels.push(band)
    if (slot.onLeft) left.add(band.id)
  }
  return { labels, left }
}

/**
 * Globe centre that puts (lon, lat) at `dx, dy` pixels from the screen centre, so a
 * focused artist can sit in the middle of the *visible* area (beside a side panel or
 * above a bottom sheet). `zoom` is deck.gl's zoom at the target latitude.
 */
export function offsetGlobeCenter(
  lon: number,
  lat: number,
  zoom: number,
  bearing: number,
  width: number,
  height: number,
  dx: number,
  dy: number,
): [number, number] {
  if (!dx && !dy) return [lon, lat]
  const viewport = new GlobeViewport({ width, height, longitude: lon, latitude: lat, zoom, bearing })
  const point = viewport.unproject([width / 2 - dx, height / 2 - dy])
  return Number.isFinite(point[0]) && Number.isFinite(point[1])
    ? [point[0], point[1]]
    : [lon, lat]
}
