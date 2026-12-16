import { createLabelPlanner, type LabelRegion } from './globeLabelPlan'

/**
 * Globe label planning (lib/globeLabelPlan) as plain data, so it can run in a Web
 * Worker (lib/labelPlan.worker) and never take time from drawing the globe.
 */

/** Per-artist numbers, aligned with the artists ordered most prominent first. Sent once. */
export type LabelPlanData = {
  /** Unit vectors, x, y, z per artist (NaN when unplaced). */
  units: Float32Array
  /** Base dot radius. */
  radius: Float32Array
  /** Label width in pixels. */
  width: Float32Array
  /** Fame height at full strength, as a share of the globe radius. */
  lift: Float32Array
}

export type LabelPlanJob = {
  /** Labelled first, wherever they are (selection, its similar artists, taste picks). */
  priority: { id: string; unit: [number, number, number]; radius: number; width: number; lift: number }[]
  /** 1 for artists the filters let through, aligned with the data. */
  include: Uint8Array
  region: LabelRegion
  pixelsPerRadian: number
  /** On-screen dot radius: base × scale, kept between min and max (mapLayers dotRadiusAt). */
  dot: { scale: number; min: number; max: number }
  /** Pixels of possible shift per unit of lift (PlanInput.liftPixels). */
  liftPixels: number
  obstacles: { unit: [number, number, number]; left: number; top: number; right: number; bottom: number }[]
  maxLabels: number
}

export type LabelPlanResult = {
  /** Ids of the priority artists that got a name, and those of them on the left. */
  priority: string[]
  priorityLeft: string[]
  /** Positions in the ordered artists that got a name, and whether each is on the left. */
  ordered: Int32Array
  orderedLeft: Uint8Array
}

type Item = { id: string; index: number }

/** Runs a job in slices: `step(deadline)` returns true once `result()` is complete. */
export function startLabelPlan(data: LabelPlanData, job: LabelPlanJob) {
  const count = data.radius.length
  const ordered: Item[] = new Array(count)
  for (let index = 0; index < count; index += 1) ordered[index] = { id: `#${index}`, index }
  const priority = job.priority.map((item, index) => ({ id: item.id, index: -1 - index }))
  const { scale, min, max } = job.dot
  const planner = createLabelPlanner<Item>({
    priority,
    unitOf: (item) => job.priority[-1 - item.index].unit,
    baseRadiusOf: (item) => job.priority[-1 - item.index].radius,
    labelWidthOf: (item) => job.priority[-1 - item.index].width,
    liftOf: (item) => job.priority[-1 - item.index].lift,
    ordered,
    orderedUnits: data.units,
    orderedRadius: data.radius,
    orderedWidth: data.width,
    orderedLift: data.lift,
    liftPixels: job.liftPixels,
    include: (item) => job.include[item.index] === 1,
    region: job.region,
    pixelsPerRadian: job.pixelsPerRadian,
    radiusAt: (base) => Math.min(max, Math.max(min, base * scale)),
    obstacles: job.obstacles,
    maxLabels: job.maxLabels,
  })

  const result = (): LabelPlanResult => {
    const { labels, left } = planner.result()
    const priorityIds: string[] = []
    const priorityLeft: string[] = []
    const indices: number[] = []
    const leftFlags: number[] = []
    for (const item of labels) {
      if (item.index < 0) {
        priorityIds.push(item.id)
        if (left.has(item.id)) priorityLeft.push(item.id)
      } else {
        indices.push(item.index)
        leftFlags.push(left.has(item.id) ? 1 : 0)
      }
    }
    return {
      priority: priorityIds,
      priorityLeft,
      ordered: Int32Array.from(indices),
      orderedLeft: Uint8Array.from(leftFlags),
    }
  }

  return { step: planner.step, result }
}
