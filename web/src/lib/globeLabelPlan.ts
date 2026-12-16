import type { PlacedLabels } from './labelGrid'

/**
 * Globe labels that depend on the zoom, not on where the globe is turned.
 *
 * The old placement worked in screen space: while the globe moved it re-ran an overlap
 * check over every artist several times a second and swapped the labels, which made
 * fast swings hitch. Here labels are spaced out on the sphere itself, at the pixel
 * scale of a zoom step, so a swing at the same zoom needs no new work: the labels turn
 * with the globe (deck.gl projects them every frame and hides the far side). Zoomed
 * out, one plan covers the whole globe; zoomed in, it covers a region a few screens
 * wide and is only redone when the view nears its edge. Because the spacing is in
 * pixels, the number of names on screen stays about the same as you zoom: zooming in
 * opens gaps that new names fill.
 *
 * Collisions are tested in each label's local tangent plane (east = screen right,
 * north = screen up), which matches the screen near the middle of the view; toward
 * the rim the globe curves away and labels there are dimmed by the depth fade anyway.
 */

/** Zoom steps at which labels are re-planned. */
export const LABEL_ZOOM_STEP = 0.25
/** Bucket size for the overlap check, in pixels at a cube face's centre. */
const CELL_PIXELS = 48
/** Label box height in pixels (as besideBox). */
const LABEL_HALF_HEIGHT = 9
/** Above this many radians from the view centre to a screen corner, plan the whole globe. */
const WHOLE_GLOBE_REACH = 0.5
/** A zoomed-in plan covers this many times the screen's reach around its centre. */
const REGION_REACH_FACTOR = 3

export type LabelRegion = {
  /** Zoom step the plan is spaced for (effective zoom rounded down to LABEL_ZOOM_STEP). */
  step: number
  /** Unit vector of the region centre. */
  centre: [number, number, number]
  /** Cosine of the region's angular radius; -1 for the whole globe. */
  minDot: number
  /** Angular radius in radians (π for the whole globe). */
  radius: number
}

export function labelZoomStep(effectiveZoom: number): number {
  return Math.floor(effectiveZoom / LABEL_ZOOM_STEP) * LABEL_ZOOM_STEP
}

/**
 * The region labels are planned for. Returns `previous` itself while it still covers
 * the screen at the same zoom step, so callers can memoise on its identity.
 */
export function nextLabelRegion(
  previous: LabelRegion | null,
  centre: [number, number, number],
  effectiveZoom: number,
  pixelsPerRadian: number,
  width: number,
  height: number,
): LabelRegion {
  const step = labelZoomStep(effectiveZoom)
  // Angle from the view centre to beyond a screen corner.
  const reach = (1.2 * Math.hypot(width, height)) / 2 / pixelsPerRadian
  if (reach >= WHOLE_GLOBE_REACH) {
    if (previous && previous.step === step && previous.minDot === -1) return previous
    return { step, centre: [0, 0, 1], minDot: -1, radius: Math.PI }
  }
  if (previous && previous.step === step && previous.minDot > -1) {
    const [px, py, pz] = previous.centre
    const dot = Math.min(1, Math.max(-1, px * centre[0] + py * centre[1] + pz * centre[2]))
    // Still covered: the screen's reach around the view centre stays inside the region.
    if (Math.acos(dot) + reach <= previous.radius) return previous
  }
  const radius = Math.min(Math.PI / 2, REGION_REACH_FACTOR * reach)
  return { step, centre, minDot: Math.cos(radius), radius }
}

export type PlanInput<T extends { id: string }> = {
  /** Labelled first, wherever they are (selection, its similar artists, taste picks). */
  priority: T[]
  /** Unit vector of a priority artist, or null when it has no place. */
  unitOf: (band: T) => [number, number, number] | null
  /** Base dot radius of a priority artist. */
  baseRadiusOf: (band: T) => number
  /** Label width of a priority artist, in pixels. */
  labelWidthOf: (band: T) => number
  /** Everyone else, most prominent first. */
  ordered: T[]
  /** Unit vectors aligned with `ordered` (NaN when unplaced). */
  orderedUnits: Float32Array
  /** Base dot radius aligned with `ordered`. */
  orderedRadius: Float32Array
  /** Label width aligned with `ordered`. */
  orderedWidth: Float32Array
  /**
   * Fame height (lib/globe fameLiftMeters, as a share of the globe radius) aligned with
   * `ordered`, and of a priority artist. Omit when the globe is flat.
   */
  orderedLift?: Float32Array
  liftOf?: (band: T) => number
  /**
   * Fame height in pixels of screen shift per unit of `orderedLift`, at the plan's zoom
   * step (0 when fame height is off). Seen from the side, a lifted dot shifts outward by
   * up to its height, so neighbours at different heights keep that much more space.
   */
  liftPixels?: number
  include: (band: T) => boolean
  region: LabelRegion
  /** Pixels per radian at the plan's zoom step. */
  pixelsPerRadian: number
  /** On-screen dot radius for a base radius at the plan's zoom step. */
  radiusAt: (base: number) => number
  /** Fixed spots to keep free (taste markers): unit vector and a box around it in pixels. */
  obstacles?: { unit: [number, number, number]; left: number; top: number; right: number; bottom: number }[]
  /** Most labels in the plan. */
  maxLabels: number
}

export type LabelPlanner<T> = {
  /** Places more labels until `deadline` (performance.now() time); true once finished. */
  step: (deadline: number) => boolean
  /** The labels placed so far (all of them once `step` returned true). */
  result: () => PlacedLabels<T>
}

/** Places labels for a region in one go; see the module comment. */
export function planGlobeLabels<T extends { id: string }>(input: PlanInput<T>): PlacedLabels<T> {
  const planner = createLabelPlanner(input)
  planner.step(Infinity)
  return planner.result()
}

/**
 * The same placement, run a slice at a time, so a whole-globe plan (some 150k artists
 * to check) can be spread over several frames instead of stalling one.
 */
export function createLabelPlanner<T extends { id: string }>(input: PlanInput<T>): LabelPlanner<T> {
  const { region, pixelsPerRadian: scale, radiusAt, maxLabels } = input
  const [cx, cy, cz] = region.centre
  const labels: T[] = []
  const left = new Set<string>()

  // Corners of the placed boxes on the sphere's tangent planes: 4 × (x, y, z) per box.
  const placedCorners: number[] = []
  // Each placed box's fame-height slack in pixels (see PlanInput.liftPixels).
  const placedSlack: number[] = []
  const liftPixels = input.liftPixels ?? 0

  // Boxes are bucketed on a cube map: a point belongs to the cube face of its largest
  // axis, and its gnomonic projection onto that face gives flat coordinates in which
  // the cells are small (about CELL_PIXELS at the face centre). A box is entered on every
  // face one of its corners falls on, so boxes meeting across a face edge still find each other.
  const cell = CELL_PIXELS / scale
  const span = Math.ceil(1.5 / cell) + 2
  const side = 2 * span + 1
  const cells = new Map<number, number[]>()

  // East and north at the anchor, set by `frame` before `corners`.
  let ex = 0
  let ey = 0
  let nx = 0
  let ny = 0
  let nz = 0
  const frame = (x: number, y: number, z: number) => {
    // East = ẑ × u (normalised); north = u × east. Undefined at the poles: pick any.
    const length = Math.hypot(x, y)
    if (length < 1e-9) {
      ex = 0
      ey = 1
    } else {
      ex = -y / length
      ey = x / length
    }
    nx = -z * ey
    ny = z * ex
    nz = x * ey - y * ex
  }

  // The box's four corners as points on the unit sphere's tangent plane (close enough
  // for bucketing); filled by `corners`.
  const cornerX = [0, 0, 0, 0]
  const cornerY = [0, 0, 0, 0]
  const cornerZ = [0, 0, 0, 0]
  const corners = (x: number, y: number, z: number, l: number, r: number, t: number, b: number) => {
    const across = [l, r, r, l]
    const down = [t, t, b, b]
    for (let index = 0; index < 4; index += 1) {
      const e = across[index] / scale
      const n = -down[index] / scale
      cornerX[index] = x + e * ex + n * nx
      cornerY[index] = y + e * ey + n * ny
      cornerZ[index] = z + n * nz
    }
  }
  /** Face (0-5) of a point: its largest axis and that axis's sign. */
  const faceOf = (x: number, y: number, z: number) => {
    const ax = Math.abs(x)
    const ay = Math.abs(y)
    const az = Math.abs(z)
    if (ax >= ay && ax >= az) return x > 0 ? 0 : 1
    if (ay >= az) return y > 0 ? 2 : 3
    return z > 0 ? 4 : 5
  }
  /** Calls `visit` with every cell key the current corners' box covers on `face`. */
  const forCells = (face: number, visit: (key: number) => boolean | void): boolean => {
    let minA = Infinity
    let maxA = -Infinity
    let minB = Infinity
    let maxB = -Infinity
    for (let index = 0; index < 4; index += 1) {
      const x = cornerX[index]
      const y = cornerY[index]
      const z = cornerZ[index]
      const axis = face < 2 ? x : face < 4 ? y : z
      const depth = face % 2 === 0 ? axis : -axis
      if (depth <= 1e-6) return false // this face cannot see the corner: skip it
      const a = (face < 2 ? y : x) / depth
      const b = (face < 4 ? z : y) / depth
      if (a < minA) minA = a
      if (a > maxA) maxA = a
      if (b < minB) minB = b
      if (b > maxB) maxB = b
    }
    // Far past a face's edge the coordinates grow without bound: pin them to the
    // outermost cells (the same for entering and asking, so nothing is missed).
    const pin = (value: number) => Math.max(-span, Math.min(span - 1, Math.floor(value / cell)))
    const i0 = pin(minA)
    const i1 = pin(maxA)
    const j0 = pin(minB)
    const j1 = pin(maxB)
    for (let i = i0; i <= i1; i += 1) {
      for (let j = j0; j <= j1; j += 1) {
        if (visit((face * side + (i + span)) * side + (j + span))) return true
      }
    }
    return false
  }
  /** The faces the current corners fall on (at most a few). */
  const facesOfCorners = (anchorFace: number) => {
    let mask = 1 << anchorFace
    for (let index = 0; index < 4; index += 1) {
      mask |= 1 << faceOf(cornerX[index], cornerY[index], cornerZ[index])
    }
    return mask
  }

  const add = (x: number, y: number, z: number, l: number, r: number, t: number, b: number, slack: number) => {
    const slot = placedCorners.length / 12
    frame(x, y, z)
    corners(x, y, z, l, r, t, b)
    for (let index = 0; index < 4; index += 1) {
      placedCorners.push(cornerX[index], cornerY[index], cornerZ[index])
    }
    placedSlack.push(slack)
    // Entered in the cells of the box grown by its slack, so a neighbour at another
    // height (which asks with its own slack) still finds it.
    if (slack > 0) corners(x, y, z, l - slack, r + slack, t - slack, b + slack)
    const mask = facesOfCorners(faceOf(x, y, z))
    for (let face = 0; face < 6; face += 1) {
      if (!(mask & (1 << face))) continue
      forCells(face, (key) => {
        const list = cells.get(key)
        if (list) {
          if (list[list.length - 1] !== slot) list.push(slot)
        } else cells.set(key, [slot])
      })
    }
  }

  /**
   * Does a box (pixels, relative to the anchor at x, y, z; y down) hit a placed one?
   * Expects `frame(x, y, z)` to have been called.
   */
  const collides = (
    x: number,
    y: number,
    z: number,
    l: number,
    r: number,
    t: number,
    b: number,
    slack: number,
  ) => {
    corners(x, y, z, l - slack, r + slack, t - slack, b + slack)
    const mask = facesOfCorners(faceOf(x, y, z))
    const hits = (key: number) => {
      const list = cells.get(key)
      if (!list) return false
      placed: for (const slot of list) {
        // The placed box's corners in this anchor's screen-like frame (y down): each
        // box keeps its own orientation, in the same geometry the cells are built from.
        let minX = Infinity
        let maxX = -Infinity
        let minY = Infinity
        let maxY = -Infinity
        for (let corner = slot * 12; corner < slot * 12 + 12; corner += 3) {
          // Radially onto this anchor's tangent plane (as the cube cells project).
          const qx = placedCorners[corner]
          const qy = placedCorners[corner + 1]
          const qz = placedCorners[corner + 2]
          const depth = qx * x + qy * y + qz * z
          // A corner a quarter of the globe away: that box is nowhere near this one.
          if (depth <= 1e-6) continue placed
          const ox = qx / depth - x
          const oy = qy / depth - y
          const oz = qz / depth - z
          const px = (ox * ex + oy * ey) * scale
          const py = -(ox * nx + oy * ny + oz * nz) * scale
          if (px < minX) minX = px
          if (px > maxX) maxX = px
          if (py < minY) minY = py
          if (py > maxY) maxY = py
        }
        // Two names at different fame heights move apart or together as the view tilts.
        const gap = Math.abs(placedSlack[slot] - slack)
        if (minX < r + gap && maxX > l - gap && minY < b + gap && maxY > t - gap) return true
      }
      return false
    }
    for (let face = 0; face < 6; face += 1) {
      if (mask & (1 << face) && forCells(face, hits)) return true
    }
    return false
  }

  for (const obstacle of input.obstacles ?? []) {
    const [x, y, z] = obstacle.unit
    add(x, y, z, obstacle.left, obstacle.right, obstacle.top, obstacle.bottom, 0)
  }

  /** Right of the dot if free, else left; records the label. */
  const tryPlace = (
    band: T,
    x: number,
    y: number,
    z: number,
    offset: number,
    width: number,
    lift: number,
  ) => {
    const slack = lift * liftPixels
    frame(x, y, z)
    const t = -LABEL_HALF_HEIGHT
    const b = LABEL_HALF_HEIGHT
    if (!collides(x, y, z, offset, offset + width, t, b, slack)) {
      add(x, y, z, offset, offset + width, t, b, slack)
      labels.push(band)
      return
    }
    // `collides` left the frame as it was, and `add` was not called: still this anchor's.
    if (!collides(x, y, z, -offset - width, -offset, t, b, slack)) {
      add(x, y, z, -offset - width, -offset, t, b, slack)
      labels.push(band)
      left.add(band.id)
    }
  }

  const priorityIds = new Set<string>()
  for (const band of input.priority) priorityIds.add(band.id)
  const { ordered, orderedUnits, orderedRadius, orderedWidth, orderedLift, include } = input
  const minDot = region.minDot
  let next = -1 // -1: the priority artists are still to place
  /** How many artists to check between clock reads. */
  const BATCH = 2048

  const step = (deadline: number) => {
    if (next === -1) {
      for (const band of input.priority) {
        if (labels.length >= maxLabels) break
        const unit = input.unitOf(band)
        if (!unit) continue
        const offset = radiusAt(input.baseRadiusOf(band)) + 4
        tryPlace(band, unit[0], unit[1], unit[2], offset, input.labelWidthOf(band), input.liftOf?.(band) ?? 0)
      }
      next = 0
    }
    while (next < ordered.length && labels.length < maxLabels) {
      const end = Math.min(ordered.length, next + BATCH)
      for (let index = next; index < end; index += 1) {
        if (labels.length >= maxLabels) break
        const k = index * 3
        const x = orderedUnits[k]
        const y = orderedUnits[k + 1]
        const z = orderedUnits[k + 2]
        // Outside the region (NaN, unplaced, fails too).
        if (!(x * cx + y * cy + z * cz >= minDot)) continue
        const band = ordered[index]
        if (priorityIds.has(band.id) || !include(band)) continue
        tryPlace(band, x, y, z, radiusAt(orderedRadius[index]) + 4, orderedWidth[index], orderedLift?.[index] ?? 0)
      }
      next = end
      if (performance.now() >= deadline) break
    }
    return next >= ordered.length || labels.length >= maxLabels
  }

  return { step, result: () => ({ labels, left }) }
}
