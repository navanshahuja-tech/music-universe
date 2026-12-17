import { labelTextWidth } from './lib/labelWidth'
import { besideBox, LabelGrid, type PlacedLabels } from './lib/labelGrid'
import {
  _GlobeController as GlobeController,
  _GlobeView as GlobeView,
  _GlobeViewport as GlobeViewport,
  LayerExtension,
  type Layer,
} from '@deck.gl/core'
import { LABEL_FADE_MS } from './lib/labelFades'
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
 *
 * With the controller option `northUp` (GLOBE_VIEW_NORTH_UP) deck.gl's lock is kept
 * instead: north stays up and the globe turns on its own axis.
 */
/** Controllers whose globe is still gliding after a release, or may start to (stopGlobeGlides). */
const gliding = new Set<FreeGlobeController>()

/**
 * Stops any glide where it is, and any lift-off about to start one. A glide's slow tail
 * looks still but keeps turning the globe, and its frames count as the user's own
 * panning: a camera move started meanwhile (the compass) would be cancelled at once.
 */
export function stopGlobeGlides() {
  for (const controller of [...gliding]) controller.halt()
}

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

  /** The pinch's start: finger angle and bearing, for the two-finger twist. */
  private twist: { rotation: number; bearing: number } | null = null
  /** Bearing to apply to the pinch's next view state, while twisting. */
  private twistBearing: number | null = null

  get options(): { northUp?: boolean; twist?: boolean } {
    return (this as unknown as { props?: { northUp?: boolean; twist?: boolean } }).props ?? {}
  }

  protected _onPinchStart(event: Parameters<GlobeController['_onPinchStart']>[0]) {
    const started = super._onPinchStart(event)
    const bearing = (this as unknown as { props: { bearing?: number } }).props.bearing ?? 0
    this.twist = started && this.options.twist ? { rotation: event.rotation, bearing } : null
    return started
  }

  /**
   * Two-finger twist turns the globe about the centre of the view (free rotation only).
   * deck.gl's own touchRotate pivots about the fingers, which on a globe also drags the
   * centre sideways; here only the bearing changes.
   */
  protected _onPinch(event: Parameters<GlobeController['_onPinch']>[0]) {
    const twist = this.twist
    this.twistBearing = twist ? twist.bearing + (twist.rotation - event.rotation) : null
    try {
      return super._onPinch(event)
    } finally {
      this.twistBearing = null
    }
  }

  updateViewport(...args: Parameters<GlobeController['updateViewport']>) {
    if (this.twistBearing !== null) {
      const state = args[0] as unknown as { _getUpdatedState: (props: { bearing: number }) => unknown }
      args[0] = state._getUpdatedState({ bearing: this.twistBearing }) as typeof args[0]
    }
    return super.updateViewport(...args)
  }

  /** Recent pointer positions during a drag, for the release speed. */
  private dragSamples: { time: number; x: number; y: number }[] = []
  /** The running glide after a flick, if any. */
  private glideFrame = 0
  /** Between a drag's press and its release (the button may still be down mid-glide). */
  private pressed = false
  /** Fires when a trackpad drag's movement stops while its button is still held. */
  private liftTimer: ReturnType<typeof setTimeout> | undefined

  protected _onPanStart(event: Parameters<GlobeController['_onPanStart']>[0]) {
    this.stopGlide()
    this.clearLiftTimer()
    this.dragSamples = []
    const started = super._onPanStart(event)
    this.pressed = started
    return started
  }

  protected _onPan(event: Parameters<GlobeController['_onPan']>[0]) {
    // The fingers came back after a lift-off glide began while macOS still held the
    // button: carry on dragging from here.
    if (this.pressed && !this.isDragging()) return this._onPanStart(event)
    const [x, y] = this.getCenter(event)
    const time = inputTime(event)
    const samples = this.dragSamples
    const last = samples[samples.length - 1]
    // Only real movement counts: holding still must not refresh the last move's time.
    if (!last || last.x !== x || last.y !== y) samples.push({ time, x, y })
    // Drop old samples, but keep the last one from before the window: after holding
    // still it is where the pointer has been all along.
    while (samples.length > 1 && time - samples[1].time > RELEASE_WINDOW_MS) samples.shift()
    if (holdsButtonAfterLift(event)) this.armLiftTimer()
    return super._onPan(event)
  }

  /**
   * macOS three-finger drag keeps the button down for about half a second after the
   * fingers leave the trackpad, so the release always looks like a held stop. A fast
   * drag whose movement suddenly ends is a lift-off instead: glide from there.
   */
  private armLiftTimer() {
    this.clearLiftTimer()
    gliding.add(this)
    this.liftTimer = setTimeout(() => {
      this.liftTimer = undefined
      if (!this.pressed || !this.isDragging() || !(this as unknown as { _panMove: boolean })._panMove || !this.dragPan || !this.inertia) return
      const samples = this.dragSamples
      const last = samples[samples.length - 1]
      if (!last) return
      const [vx, vy] = liftOffVelocity(samples)
      if (vx !== 0 || vy !== 0) this.glide(last.x, last.y, vx, vy)
    }, LIFT_IDLE_MS)
  }

  private clearLiftTimer() {
    if (this.liftTimer !== undefined) clearTimeout(this.liftTimer)
    this.liftTimer = undefined
  }

  /**
   * Release of a drag: the globe keeps turning at the pointer's own release speed and
   * slows down smoothly to a stop, like a flicked list on a phone. deck.gl's globe
   * inertia instead measured the speed over the drag's last five moves, however long
   * ago they were, so a globe that had been stopped drifted on after the finger left.
   */
  protected _onPanMoveEnd(event: Parameters<GlobeController['_onPanEnd']>[0]) {
    const samples = this.dragSamples
    this.dragSamples = []
    const last = samples[samples.length - 1]
    const [vx, vy] = releaseVelocity(samples, inputTime(event))
    if (!this.dragPan || !this.inertia || !last || (vx === 0 && vy === 0)) {
      return this.endPan()
    }
    this.glide(last.x, last.y, vx, vy)
    return true
  }

  /** Keeps the drag going from (x, y) at (vx, vy) pixels per ms, slowing to a stop. */
  private glide(x: number, y: number, vx: number, vy: number) {
    this.stopGlide()
    const start = performance.now()
    const speed = Math.hypot(vx, vy)
    const step = () => {
      const elapsed = performance.now() - start
      // The glide's position follows from time alone, so an uneven frame rate cannot
      // make it stutter or travel further.
      const distance = glideDistance(speed, elapsed)
      const pos: [number, number] = [x + (vx / speed) * distance, y + (vy / speed) * distance]
      // As in handleEvent: rebuild the state from the latest props.
      ;(this as unknown as { _controllerState?: unknown })._controllerState = undefined
      this.updateViewport(this.controllerState.pan({ pos }), { transitionDuration: 0 }, {
        isDragging: false,
        isPanning: true,
      })
      if (glideSpeed(speed, elapsed) < GLIDE_STOP_SPEED) {
        this.glideFrame = 0
        gliding.delete(this)
        this.endPan()
      } else {
        this.glideFrame = requestAnimationFrame(step)
      }
    }
    gliding.add(this)
    this.glideFrame = requestAnimationFrame(step)
  }

  /** Ends any glide, and drops the drag so far so its release cannot start a new one. */
  halt() {
    gliding.delete(this)
    this.clearLiftTimer()
    this.dragSamples = []
    this.stopGlide()
  }

  private endPan() {
    ;(this as unknown as { _controllerState?: unknown })._controllerState = undefined
    this.updateViewport(this.controllerState.panEnd(), { transitionDuration: 0 }, {
      isDragging: false,
      isPanning: false,
    })
    return true
  }

  /** Stops a running glide where it is (a new touch, wheel or key takes over). */
  private stopGlide() {
    if (!this.glideFrame) return
    cancelAnimationFrame(this.glideFrame)
    this.glideFrame = 0
    this.endPan()
  }

  handleEvent(event: Parameters<GlobeController['handleEvent']>[0]) {
    if (event.type === 'panend') {
      this.pressed = false
      this.clearLiftTimer()
    }
    // Any other input stops the glide first; a new drag does so in _onPanStart.
    if (this.glideFrame && event.type !== 'panstart' && event.type !== 'panmove' && event.type !== 'panend') {
      this.stopGlide()
    }
    return super.handleEvent(event)
  }

  finalize() {
    this.clearLiftTimer()
    if (this.glideFrame) cancelAnimationFrame(this.glideFrame)
    this.glideFrame = 0
    super.finalize()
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
        if (!state.startPanLockBearing || (self as unknown as FreeGlobeController).options.northUp) return next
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

/**
 * When an input happened (the browser's own timestamp, on performance.now()'s clock),
 * not when it was handled: after a slow frame the release is handled late, and timing
 * it then made a flick look like a hold.
 */
function inputTime(event: { srcEvent?: Event }) {
  const stamp = event.srcEvent?.timeStamp
  return typeof stamp === 'number' && stamp > 0 ? stamp : performance.now()
}

/** A trackpad drag still for this long after moving fast counts as a lift-off. */
const LIFT_IDLE_MS = 50

/**
 * Whether this drag may outlast the fingers: a mouse-type drag on a Mac, where
 * three-finger drag releases the button only after a delay. Touch screens release at
 * once, so their glide waits for the real release.
 */
function holdsButtonAfterLift(event: { srcEvent?: Event }) {
  const pointer = event.srcEvent as PointerEvent | undefined
  return pointer?.pointerType === 'mouse' && typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
}

/**
 * Release speed of a drag whose movement stopped LIFT_IDLE_MS ago with the button held:
 * the still time counts in, so only a drag that was fast right up to the end glides.
 */
export function liftOffVelocity(samples: readonly { time: number; x: number; y: number }[]) {
  const last = samples[samples.length - 1]
  return last ? releaseVelocity(samples, last.time + LIFT_IDLE_MS) : ([0, 0] as [number, number])
}

/** The release speed is the pointer's movement over this last stretch of the drag. */
const RELEASE_WINDOW_MS = 100
/** Slower than this at release (pixels per ms) is a stop, not a flick: no glide. */
const MIN_FLICK_SPEED = 0.1
/** Fastest glide start, pixels per ms, so a wild flick does not spin the globe away. */
const MAX_GLIDE_SPEED = 5
/**
 * How quickly a glide slows: its speed falls by e every GLIDE_TIME_CONSTANT ms, and it
 * travels speed × this in all (iOS lists use about 325–500 ms).
 */
export const GLIDE_TIME_CONSTANT = 400
/** A glide ends once it is slower than this (pixels per ms). */
const GLIDE_STOP_SPEED = 0.01

/** Speed of a glide `elapsed` ms after a release at `speed` (pixels per ms). */
export function glideSpeed(speed: number, elapsed: number) {
  return Math.min(speed, MAX_GLIDE_SPEED) * Math.exp(-elapsed / GLIDE_TIME_CONSTANT)
}

/** Distance a glide has covered `elapsed` ms after a release at `speed` (pixels). */
export function glideDistance(speed: number, elapsed: number) {
  return Math.min(speed, MAX_GLIDE_SPEED) * GLIDE_TIME_CONSTANT * (1 - Math.exp(-elapsed / GLIDE_TIME_CONSTANT))
}

/**
 * Release speed of a drag, in pixels per ms: the pointer's movement over the last
 * RELEASE_WINDOW_MS, or nothing when that is slower than a flick. deck.gl's gesture
 * library measures it over the last ~25 ms instead, so holding still and then lifting
 * a finger (which shifts a pixel or two as it leaves the glass) read as a fast flick
 * and the globe drifted on by itself.
 */
export function releaseVelocity(
  samples: readonly { time: number; x: number; y: number }[],
  now: number,
): [number, number] {
  const last = samples[samples.length - 1]
  if (!last) return [0, 0]
  const from = now - RELEASE_WINDOW_MS
  // Where the pointer was at the start of the window: the last sample at or before it
  // (or the drag's first, for a drag shorter than the window).
  let start = samples[0]
  for (const sample of samples) {
    if (sample.time > from) break
    start = sample
  }
  const elapsed = now - Math.max(start.time, from)
  if (elapsed <= 0) return [0, 0]
  const velocityX = (last.x - start.x) / elapsed
  const velocityY = (last.y - start.y) / elapsed
  return Math.hypot(velocityX, velocityY) < MIN_FLICK_SPEED ? [0, 0] : [velocityX, velocityY]
}

// farZMultiplier: artists lifted by fame can sit beyond the default far plane near the rim.
// Free rotation: drag rolls the globe any way, and a two-finger twist turns it.
/** FreeGlobeController's own options, next to deck.gl's. */
type ViewController = NonNullable<ConstructorParameters<typeof GlobeView>[0]>['controller']
type FreeGlobeOptions = Extract<ViewController, { type?: unknown }> & { northUp?: boolean; twist?: boolean }

export const GLOBE_VIEW = new GlobeView({
  id: 'globe',
  controller: { type: FreeGlobeController, inertia: 400, twist: true } as FreeGlobeOptions,
  resolution: 5,
  farZMultiplier: 2,
})

// North up: the globe turns on its axis and never rolls (the compass toggles this).
export const GLOBE_VIEW_NORTH_UP = new GlobeView({
  id: 'globe',
  controller: { type: FreeGlobeController, inertia: 400, northUp: true, dragRotate: false } as FreeGlobeOptions,
  resolution: 5,
  farZMultiplier: 2,
})

/**
 * Screen angle of north at the centre of the view, in degrees clockwise from straight
 * up: what the compass needle shows.
 */
export function northAngle(state: { longitude: number; latitude: number; zoom: number; bearing?: number }, width: number, height: number): number {
  if (!width || !height) return 0
  const viewport = new GlobeViewport({ ...state, bearing: state.bearing ?? 0, width, height })
  const latitude = Math.max(-89, Math.min(89, state.latitude))
  const step = latitude > 88 ? -0.5 : 0.5
  const [x0, y0] = viewport.project([state.longitude, latitude])
  const [x1, y1] = viewport.project([state.longitude, latitude + step])
  const angle = (Math.atan2(x1 - x0, -(y1 - y0)) * 180) / Math.PI
  return step < 0 ? angle + 180 : angle
}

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
export class GlobeShading extends LayerExtension<{ mode: 'surface' | 'atmosphere' }> {
  static extensionName = 'GlobeShading'

  getShaders(this: unknown, extension: GlobeShading) {
    const color =
      extension.opts.mode === 'surface'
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

/** Names fade out between these facings (1: face-on, 0: at the rim). */
const LABEL_RIM_FADE_FROM = 0.05
const LABEL_RIM_FADE_TO = 0.3

const labelFadeModule = {
  name: 'globeLabelFade',
  vs: `
layout(std140) uniform globeLabelFadeUniforms {
  float now;
  float duration;
} globeLabelFade;
`,
  fs: `
layout(std140) uniform globeLabelFadeUniforms {
  float now;
  float duration;
} globeLabelFade;
`,
  uniformTypes: { now: 'f32', duration: 'f32' },
} as const

type GlobeLabelFadeProps = {
  /** Per name: [fade start in seconds on the performance.now clock, 1 in or -1 out]. */
  getLabelFade: (item: unknown) => [number, number]
  /** performance.now() time when the last fade ends: redraw every frame until then. */
  labelFadeUntil: number
}

/**
 * Fades artist names smoothly instead of popping them:
 * - in time: a name that joins fades in and one that leaves fades out
 *   (lib/labelFades records when; this animates it);
 * - toward the rim: a name turning to the back of the globe fades out before the
 *   globe hides it.
 */
export class GlobeLabelFade extends LayerExtension {
  static extensionName = 'GlobeLabelFade'
  static defaultProps = {
    getLabelFade: { type: 'accessor', value: [0, 1] },
    labelFadeUntil: 0,
  }

  getShaders() {
    return {
      modules: [labelFadeModule],
      inject: {
        'vs:#decl': 'in vec2 instanceLabelFade;\nout float vGlobeLabelFade;',
        'vs:DECKGL_FILTER_GL_POSITION': `
          {
            vec3 p = geometry.position.xyz;
            float facing = dot(normalize(p), normalize(project.cameraPosition - p));
            float rim = smoothstep(${LABEL_RIM_FADE_FROM.toFixed(2)}, ${LABEL_RIM_FADE_TO.toFixed(2)}, facing);
            float t = clamp((globeLabelFade.now - instanceLabelFade.x) / globeLabelFade.duration, 0.0, 1.0);
            float timed = instanceLabelFade.y > 0.0 ? t : 1.0 - t;
            // Ease the timed fade so it starts and ends gently.
            vGlobeLabelFade = rim * timed * timed * (3.0 - 2.0 * timed);
          }
        `,
        'fs:#decl': 'in float vGlobeLabelFade;',
        'fs:DECKGL_FILTER_COLOR': `
          if (vGlobeLabelFade < 0.01) discard;
          color.a *= vGlobeLabelFade;
        `,
      },
    }
  }

  initializeState(this: Layer<GlobeLabelFadeProps>) {
    this.getAttributeManager()?.addInstanced({
      instanceLabelFade: { size: 2, accessor: 'getLabelFade' },
    })
  }

  draw(this: Layer<GlobeLabelFadeProps>) {
    this.setShaderModuleProps({
      globeLabelFade: { now: performance.now() / 1000, duration: LABEL_FADE_MS / 1000 },
    })
    // Keep drawing frames while a fade runs, even when nothing else moves.
    if (performance.now() < this.props.labelFadeUntil) this.setNeedsRedraw()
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

/**
 * On-screen radius in pixels of the globe's outline (its limb) for a view. The camera
 * sees the globe in perspective, so this is less than pixelsPerRadian and the gap
 * changes with zoom: walk out from the view centre along the ground and keep the
 * farthest point that still projects outward.
 */
export function globeLimbRadius(state: GlobeState, width: number, height: number): number {
  const viewport = new GlobeViewport({
    width,
    height,
    longitude: state.longitude,
    latitude: state.latitude,
    zoom: state.zoom,
    bearing: state.bearing ?? 0,
  })
  const [cx, cy] = viewport.project([state.longitude, state.latitude, 0])
  const lat0 = (state.latitude * Math.PI) / 180
  // Distance on screen of the ground point `angle` degrees east of the centre.
  const reach = (angle: number) => {
    const d = (angle * Math.PI) / 180
    const lat = Math.asin(Math.sin(lat0) * Math.cos(d))
    const lon = state.longitude + (Math.atan2(Math.sin(d) * Math.cos(lat0), Math.cos(d) - Math.sin(lat0) * Math.sin(lat)) * 180) / Math.PI
    const [x, y] = viewport.project([lon, (lat * 180) / Math.PI, 0])
    return Math.hypot(x - cx, y - cy)
  }
  let best = 0
  let bestAngle = 0
  for (let angle = 2; angle <= 90; angle += 2) {
    const r = reach(angle)
    if (r > best) [best, bestAngle] = [r, angle]
  }
  for (let angle = bestAngle - 2; angle <= bestAngle + 2; angle += 0.1) best = Math.max(best, reach(angle))
  return best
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
 * Remembers the names placed last time, for the next placement (sticky names). Kept
 * outside React's state on purpose: a new placement must not trigger another render.
 */
export function labelMemory<T>() {
  let last: PlacedLabels<T> = { labels: [], left: new Set() }
  return {
    previous: () => last,
    remember: (placed: PlacedLabels<T>) => {
      last = placed
      return placed
    },
  }
}

/** A name already shown competes as if it ranked this many times higher (sticky names). */
const STICKY_BOOST = 16
/** Overlap a name already shown may have, in pixels on each edge, before it is dropped. */
const STICKY_LEEWAY = 4

/**
 * Overlap-free label placement for the globe: same rules as the 2D map (priority
 * artists first, then by size score; never under the floating panels), using the
 * globe projection and skipping the far side. Names shown last time (`previous`) are
 * sticky: they keep their place while they fit.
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
  previous,
  orderIndex,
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
  /** The names shown last time: they stay while they fit (sticky names). */
  previous?: PlacedLabels<MapPoint>
  /** Index of each artist in `ordered`, for the names in `previous`. */
  orderIndex?: Map<string, number>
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
  // Screen position of ordered[index] into `screen`, or false when it cannot be seen.
  const screen = new Float64Array(2)
  const toScreen = (index: number) => {
    const k = index * 3
    // NaN (unplaced) fails the comparison and is skipped too.
    if (!(orderedUnits[k] * cx + orderedUnits[k + 1] * cy + orderedUnits[k + 2] * cz >= threshold)) return false
    const radius = ((baseAltitude + lift[index] * liftScale) / EARTH_RADIUS_METERS + 1) * DECK_GLOBE_RADIUS
    const wx = orderedWorld[k] * radius
    const wy = orderedWorld[k + 1] * radius
    const wz = orderedWorld[k + 2] * radius
    const w = m[3] * wx + m[7] * wy + m[11] * wz + m[15]
    if (!(w > 0)) return false // behind the camera
    const x = (m[0] * wx + m[4] * wy + m[8] * wz + m[12]) / w
    const y = (m[1] * wx + m[5] * wy + m[9] * wz + m[13]) / w
    if (x < 0 || y < 9 || x > width || y > height - 9) return false
    screen[0] = x
    screen[1] = y
    return true
  }

  // Sticky names: a name already on screen is tried as if it ranked STICKY_BOOST times
  // higher, on the side it was on and with some leeway for overlaps. It stays while it
  // is on screen and fits, and new names only fill the space around it, so turning or
  // zooming the globe no longer reshuffles which names are shown.
  const sticky: number[] = []
  if (previous && orderIndex) {
    for (const band of previous.labels) {
      const index = orderIndex.get(band.id)
      if (index !== undefined && !priorityIds.has(band.id)) sticky.push(index)
    }
    sticky.sort((a, b) => a - b)
  }
  const stickyIds = new Set(sticky.map((index) => ordered[index].id))
  const placeSticky = (index: number) => {
    const band = ordered[index]
    if (!toScreen(index) || !include(band)) return
    const keep = { onLeft: previous?.left.has(band.id) ?? false, leeway: STICKY_LEEWAY }
    const slot = besideBox(grid, screen[0], screen[1], radiusAt(baseRadius[index]) + 4, labelWidth[index], width, keep)
    if (!slot) return
    grid.add(slot.box)
    labels.push(band)
    if (slot.onLeft) left.add(band.id)
  }
  let next = 0
  for (let index = 0; index < ordered.length; index += 1) {
    while (next < sticky.length && sticky[next] / STICKY_BOOST <= index && labels.length < maxLabels) {
      placeSticky(sticky[next])
      next += 1
    }
    if (labels.length >= maxLabels) break
    if (!toScreen(index)) continue
    // Cheapest tests first: this runs for every artist facing the camera.
    const slot = besideBox(grid, screen[0], screen[1], radiusAt(baseRadius[index]) + 4, labelWidth[index], width)
    if (!slot) continue
    const band = ordered[index]
    if (priorityIds.has(band.id) || stickyIds.has(band.id) || !include(band)) continue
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
