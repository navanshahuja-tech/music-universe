import { describe, expect, it } from 'vitest'
import {
  createLabelPlanner,
  labelZoomStep,
  nextLabelRegion,
  planGlobeLabels,
  type LabelRegion,
  type PlanInput,
} from '../src/lib/globeLabelPlan'
import { GLIDE_TIME_CONSTANT, glideDistance, glideSpeed, pixelsPerRadian, releaseVelocity, unitVector } from '../src/globe'
import { startLabelPlan } from '../src/lib/labelPlanJob'

type Artist = { id: string; lon: number; lat: number }

const WIDTH = 1440
const HEIGHT = 900
const WHOLE: LabelRegion = { step: 2, centre: [0, 0, 1], minDot: -1, radius: Math.PI }

function input(artists: Artist[], overrides: Partial<PlanInput<Artist>> = {}): PlanInput<Artist> {
  const units = new Float32Array(artists.length * 3)
  artists.forEach((artist, index) => units.set(unitVector(artist.lon, artist.lat), index * 3))
  return {
    priority: [],
    unitOf: (artist) => unitVector(artist.lon, artist.lat),
    baseRadiusOf: () => 2,
    labelWidthOf: () => 60,
    ordered: artists,
    orderedUnits: units,
    orderedRadius: new Float32Array(artists.length).fill(2),
    orderedWidth: new Float32Array(artists.length).fill(60),
    include: () => true,
    region: WHOLE,
    pixelsPerRadian: pixelsPerRadian(2),
    radiusAt: (base) => base,
    maxLabels: 10_000,
    ...overrides,
  }
}

/** A seeded spread of artists over the globe. */
function scatter(count: number): Artist[] {
  let seed = 7
  const random = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  return Array.from({ length: count }, (_, index) => ({
    id: `a${index}`,
    lon: random() * 360 - 180,
    lat: (Math.asin(random() * 2 - 1) * 180) / Math.PI,
  }))
}

describe('nextLabelRegion', () => {
  const zoomedOut = 1.5
  const zoomedIn = 7

  it('plans the whole globe when zoomed out, and keeps it while the globe turns', () => {
    const first = nextLabelRegion(null, unitVector(0, 0), zoomedOut, pixelsPerRadian(zoomedOut), WIDTH, HEIGHT)
    expect(first.minDot).toBe(-1)
    const turned = nextLabelRegion(first, unitVector(120, -40), zoomedOut + 0.1, pixelsPerRadian(zoomedOut + 0.1), WIDTH, HEIGHT)
    expect(turned).toBe(first)
  })

  it('starts a new plan at the next zoom step', () => {
    const first = nextLabelRegion(null, unitVector(0, 0), zoomedOut, pixelsPerRadian(zoomedOut), WIDTH, HEIGHT)
    const closer = nextLabelRegion(first, unitVector(0, 0), zoomedOut + 0.3, pixelsPerRadian(zoomedOut + 0.3), WIDTH, HEIGHT)
    expect(closer).not.toBe(first)
    expect(closer.step).toBe(labelZoomStep(zoomedOut + 0.3))
  })

  it('zoomed in, keeps the region for small moves and replaces it near its edge', () => {
    const scale = pixelsPerRadian(zoomedIn)
    const first = nextLabelRegion(null, unitVector(10, 20), zoomedIn, scale, WIDTH, HEIGHT)
    expect(first.minDot).toBeGreaterThan(-1)
    const nudged = nextLabelRegion(first, unitVector(10.3, 20), zoomedIn, scale, WIDTH, HEIGHT)
    expect(nudged).toBe(first)
    const far = nextLabelRegion(first, unitVector(25, 20), zoomedIn, scale, WIDTH, HEIGHT)
    expect(far).not.toBe(first)
  })
})

describe('planGlobeLabels', () => {
  it('on a crowded spot, names the most prominent artists, the second on the left', () => {
    const artists = [
      { id: 'big', lon: 0, lat: 0 },
      { id: 'small', lon: 0.01, lat: 0 },
      { id: 'smallest', lon: 0.02, lat: 0 },
    ]
    const plan = planGlobeLabels(input(artists))
    expect(plan.labels.map((artist) => artist.id)).toEqual(['big', 'small'])
    expect(plan.left.has('small')).toBe(true)
  })

  it('puts a name on the left when the right is taken', () => {
    // 'third' sits 40 px left of 'first': a name on its right would run into 'first''s.
    const scale = pixelsPerRadian(2)
    const degreesPerPixel = 180 / Math.PI / scale
    const artists = [
      { id: 'first', lon: 0, lat: 0 },
      { id: 'third', lon: -40 * degreesPerPixel, lat: 0 },
    ]
    const plan = planGlobeLabels(input(artists))
    expect(plan.labels.map((artist) => artist.id)).toEqual(['first', 'third'])
    expect(plan.left.has('third')).toBe(true)
  })

  it('places priority artists first and skips filtered-out ones', () => {
    const artists = [
      { id: 'a', lon: 0, lat: 0 },
      { id: 'b', lon: 0.01, lat: 0 },
      { id: 'c', lon: 90, lat: 0 },
    ]
    const plan = planGlobeLabels(
      input(artists, { priority: [artists[1]], include: (artist) => artist.id !== 'c' }),
    )
    expect(plan.labels.map((artist) => artist.id)).toEqual(['b', 'a'])
  })

  it('only labels artists inside a zoomed-in region', () => {
    const artists = [
      { id: 'inside', lon: 10, lat: 0 },
      { id: 'outside', lon: 60, lat: 0 },
    ]
    const region: LabelRegion = { step: 7, centre: unitVector(10, 0), minDot: Math.cos(0.1), radius: 0.1 }
    const plan = planGlobeLabels(input(artists, { region, pixelsPerRadian: pixelsPerRadian(7) }))
    expect(plan.labels.map((artist) => artist.id)).toEqual(['inside'])
  })

  it('never lets two names overlap near each other', () => {
    const artists = scatter(4000)
    const scale = pixelsPerRadian(3)
    const plan = planGlobeLabels(input(artists, { pixelsPerRadian: scale }))
    expect(plan.labels.length).toBeGreaterThan(100)
    // Brute force: anchors closer than a label's length must be far enough apart on
    // screen near the view of either (both boxes are 60 px wide, 18 px tall).
    const units = plan.labels.map((artist) => unitVector(artist.lon, artist.lat))
    const boxOf = (index: number) => {
      const offset = 2 + 4
      return plan.left.has(plan.labels[index].id) ? [-offset - 60, -offset] : [offset, offset + 60]
    }
    for (let a = 0; a < units.length; a += 1) {
      for (let b = a + 1; b < units.length; b += 1) {
        const [x, y, z] = units[a]
        const [px, py, pz] = units[b]
        const chord = Math.hypot(px - x, py - y, pz - z)
        if (chord * scale > 140) continue
        // Small separations near the equator-ish: the local frames agree, so compare
        // the boxes in a's frame.
        const length = Math.hypot(x, y)
        const ex = -y / length
        const ey = x / length
        const nx = -z * ey
        const ny = z * ex
        const nz = x * ey - y * ex
        const dx = ((px - x) * ex + (py - y) * ey) * scale
        const dy = -((px - x) * nx + (py - y) * ny + (pz - z) * nz) * scale
        if (Math.abs(z) > 0.5) continue // frames rotate near the poles; skip there
        const [al, ar] = boxOf(a)
        const [bl, br] = boxOf(b)
        // 4 px slack: the planner measures from b's side, whose frame is turned slightly.
        const overlaps = dx + bl < ar - 4 && dx + br > al + 4 && Math.abs(dy) < 18 - 4
        expect(overlaps, `${plan.labels[a].id} / ${plan.labels[b].id} dx=${dx.toFixed(1)} dy=${dy.toFixed(1)} a=[${boxOf(a)}] b=[${boxOf(b)}] z=${z.toFixed(2)}`).toBe(false)
      }
    }
  })

  it('keeps more room between names at different fame heights', () => {
    // Two names one above the other, 24 px apart: free when flat, but a famous dot lifted
    // 40 px can slide onto its neighbour when the globe is seen at an angle.
    const degreesPerPixel = 180 / Math.PI / pixelsPerRadian(2)
    const artists = [
      { id: 'famous', lon: 0, lat: 0 },
      { id: 'neighbour', lon: 0, lat: -24 * degreesPerPixel },
    ]
    const flat = planGlobeLabels(input(artists))
    expect(flat.labels.map((artist) => artist.id)).toEqual(['famous', 'neighbour'])
    const lifted = planGlobeLabels(
      input(artists, {
        orderedLift: Float32Array.from([0.4, 0]),
        liftPixels: 100,
      }),
    )
    expect(lifted.labels.map((artist) => artist.id)).toEqual(['famous'])
  })

  it('gives the same plan in slices as in one go', () => {
    const artists = scatter(3000)
    const whole = planGlobeLabels(input(artists))
    const planner = createLabelPlanner(input(artists))
    let slices = 0
    while (!planner.step(-Infinity)) slices += 1
    expect(slices).toBeGreaterThan(0)
    expect(planner.result().labels.map((artist) => artist.id)).toEqual(whole.labels.map((artist) => artist.id))
  })

  it('stops at the label limit', () => {
    const plan = planGlobeLabels(input(scatter(3000), { maxLabels: 25 }))
    expect(plan.labels).toHaveLength(25)
  })
})

describe('startLabelPlan (the worker job)', () => {
  it('gives the same names as planning directly, and leaves priority artists out of the rest', () => {
    const artists = scatter(2000)
    const direct = planGlobeLabels(input(artists, { radiusAt: (base) => Math.min(15, Math.max(0.7, base * 1.5)) }))
    const data = {
      units: input(artists).orderedUnits,
      radius: new Float32Array(artists.length).fill(2),
      width: new Float32Array(artists.length).fill(60),
      lift: new Float32Array(artists.length),
    }
    const job = {
      priority: [],
      include: new Uint8Array(artists.length).fill(1),
      region: WHOLE,
      pixelsPerRadian: pixelsPerRadian(2),
      dot: { scale: 1.5, min: 0.7, max: 15 },
      liftPixels: 0,
      obstacles: [],
      maxLabels: 10_000,
    }
    const plan = startLabelPlan(data, job)
    while (!plan.step(-Infinity));
    const result = plan.result()
    expect([...result.ordered].map((index) => artists[index].id)).toEqual(direct.labels.map((artist) => artist.id))
    expect(
      [...result.ordered].filter((_, position) => result.orderedLeft[position]).map((index) => artists[index].id),
    ).toEqual(direct.labels.filter((artist) => direct.left.has(artist.id)).map((artist) => artist.id))

    // A priority artist is named by id, first, and (left out by `include`) only once.
    const include = job.include.slice()
    include[5] = 0
    const withPriority = startLabelPlan(data, {
      ...job,
      include,
      priority: [{ id: artists[5].id, unit: unitVector(artists[5].lon, artists[5].lat), radius: 2, width: 60, lift: 0 }],
    })
    withPriority.step(Infinity)
    const second = withPriority.result()
    expect(second.priority).toEqual([artists[5].id])
    expect([...second.ordered]).not.toContain(5)
  })
})

describe('releaseVelocity', () => {
  it('keeps a flick', () => {
    const samples = Array.from({ length: 10 }, (_, index) => ({ time: index * 16, x: index * 30, y: 0 }))
    const [x, y] = releaseVelocity(samples, 150)
    expect(x).toBeGreaterThan(1.5)
    expect(y).toBe(0)
  })

  it('has no inertia after holding still', () => {
    const samples = [
      { time: 0, x: 0, y: 0 },
      { time: 16, x: 30, y: 0 },
      { time: 32, x: 60, y: 0 },
    ]
    expect(releaseVelocity(samples, 400)).toEqual([0, 0])
  })

  it('ignores a finger shifting as it lifts off after a hold', () => {
    // Held at x = 60 from 32 ms; two tiny moves just before release.
    const samples = [
      { time: 32, x: 60, y: 0 },
      { time: 392, x: 62, y: 1 },
      { time: 400, x: 65, y: 1 },
    ]
    expect(releaseVelocity(samples, 401)).toEqual([0, 0])
  })

  it('has none for no movement', () => {
    expect(releaseVelocity([], 100)).toEqual([0, 0])
  })
})

describe('glide after a flick', () => {
  it('starts at the release speed and slows smoothly to a stop', () => {
    expect(glideSpeed(2, 0)).toBe(2)
    const speeds = [0, 100, 200, 400, 800, 1600].map((elapsed) => glideSpeed(2, elapsed))
    for (let i = 1; i < speeds.length; i++) expect(speeds[i]).toBeLessThan(speeds[i - 1])
    expect(glideSpeed(2, GLIDE_TIME_CONSTANT)).toBeCloseTo(2 / Math.E)
    expect(glideSpeed(2, 3000)).toBeLessThan(0.01)
  })

  it('travels further for a faster flick, and no further than its limit', () => {
    expect(glideDistance(2, 0)).toBe(0)
    expect(glideDistance(1, 5000)).toBeLessThan(glideDistance(2, 5000))
    expect(glideDistance(2, 1e6)).toBeCloseTo(2 * GLIDE_TIME_CONSTANT)
    // A wild flick is capped.
    expect(glideDistance(100, 1e6)).toBe(glideDistance(5, 1e6))
  })

  it('moves at the glide speed', () => {
    const elapsed = 300
    const rate = (glideDistance(2, elapsed + 0.01) - glideDistance(2, elapsed)) / 0.01
    expect(rate).toBeCloseTo(glideSpeed(2, elapsed), 3)
  })
})
