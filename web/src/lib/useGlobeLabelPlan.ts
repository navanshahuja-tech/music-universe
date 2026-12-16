import { useEffect, useState } from 'react'
import type { PlacedLabels } from './labelGrid'
import { createLabelPlanner, nextLabelRegion, type LabelRegion, type PlanInput } from './globeLabelPlan'

/** Longest stretch of label planning between two frames, in milliseconds. */
const SLICE_MS = 6

/**
 * The region globe labels are planned for (lib/globeLabelPlan). Keeps the same object
 * while the view stays inside it at the same zoom step, so turning the globe does not
 * start a new plan.
 */
export function useLabelRegion(
  view: { centre: [number, number, number]; effectiveZoom: number; pixelsPerRadian: number } | null,
  width: number,
  height: number,
): LabelRegion | null {
  const [region, setRegion] = useState<LabelRegion | null>(null)
  if (!view || !width || !height) return region
  const next = nextLabelRegion(region, view.centre, view.effectiveZoom, view.pixelsPerRadian, width, height)
  // Stored during render (React's pattern for state derived from earlier state): only
  // when the region really changes, which re-renders once with the new one.
  if (next !== region) setRegion(next)
  return next
}

/**
 * Plans labels in slices of a few milliseconds between frames. Until a new plan is
 * finished the previous one stays on screen, so the globe keeps turning smoothly
 * while names for a new zoom step or region are worked out.
 */
export function useGlobeLabelPlan<T extends { id: string }>(
  input: PlanInput<T> | null,
): PlacedLabels<T> | null {
  const [plan, setPlan] = useState<PlacedLabels<T> | null>(null)

  useEffect(() => {
    if (!input) return
    const planner = createLabelPlanner(input)
    let timer = 0
    let cancelled = false
    const run = () => {
      if (cancelled) return
      if (planner.step(performance.now() + SLICE_MS)) {
        setPlan(planner.result())
        return
      }
      timer = window.setTimeout(run, 0)
    }
    run()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [input])

  return input ? plan : null
}
