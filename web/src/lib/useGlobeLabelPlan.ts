import { useEffect, useMemo, useRef, useState } from 'react'
import type { PlacedLabels } from './labelGrid'
import { nextLabelRegion, type LabelRegion } from './globeLabelPlan'
import { startLabelPlan, type LabelPlanData, type LabelPlanJob, type LabelPlanResult } from './labelPlanJob'

/** Longest stretch of label planning between two frames when no worker is available. */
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

function createWorker(): Worker | null {
  try {
    return typeof Worker === 'undefined'
      ? null
      : new Worker(new URL('./labelPlan.worker.ts', import.meta.url), { type: 'module' })
  } catch {
    return null
  }
}

/**
 * Plans labels in a Web Worker, so drawing the globe never waits for it (or, without
 * workers, in slices of a few milliseconds between frames). Until a new plan is
 * finished the previous one stays on screen.
 *
 * `ordered` are the artists `data` is aligned with; `byId` finds the priority artists.
 */
export function useGlobeLabelPlan<T extends { id: string }>(
  data: LabelPlanData | null,
  job: LabelPlanJob | null,
  ordered: readonly T[],
  byId: (id: string) => T | undefined,
): PlacedLabels<T> | null {
  const [result, setResult] = useState<{ job: LabelPlanJob; plan: LabelPlanResult } | null>(null)
  const workerRef = useRef<Worker | null | undefined>(undefined)
  const sentData = useRef<LabelPlanData | null>(null)
  const jobId = useRef(0)
  // A worker that fails to start (an older browser) is dropped for the slices below.
  const [workerFailed, setWorkerFailed] = useState(false)

  useEffect(() => {
    if (workerFailed) return
    const worker = createWorker()
    workerRef.current = worker
    const onError = () => setWorkerFailed(true)
    worker?.addEventListener('error', onError)
    return () => {
      worker?.removeEventListener('error', onError)
      worker?.terminate()
      workerRef.current = undefined
      sentData.current = null
    }
  }, [workerFailed])

  useEffect(() => {
    if (!data || !job) return
    const id = ++jobId.current
    const worker = workerRef.current
    if (worker) {
      if (sentData.current !== data) {
        worker.postMessage({ type: 'data', data })
        sentData.current = data
      }
      const onMessage = (event: MessageEvent<{ id: number; result: LabelPlanResult }>) => {
        if (event.data.id === id) setResult({ job, plan: event.data.result })
      }
      worker.addEventListener('message', onMessage)
      worker.postMessage({ type: 'plan', id, job })
      return () => worker.removeEventListener('message', onMessage)
    }
    // No worker: the same plan in short slices on this thread.
    const plan = startLabelPlan(data, job)
    let timer = 0
    const run = () => {
      if (plan.step(performance.now() + SLICE_MS)) setResult({ job, plan: plan.result() })
      else timer = window.setTimeout(run, 0)
    }
    run()
    return () => window.clearTimeout(timer)
  }, [data, job, workerFailed])

  // The result as artists, once per plan.
  return useMemo(() => {
    if (!result) return null
    const labels: T[] = []
    const left = new Set<string>()
    for (const id of result.plan.priority) {
      const band = byId(id)
      if (band) labels.push(band)
    }
    for (const id of result.plan.priorityLeft) left.add(id)
    result.plan.ordered.forEach((index, position) => {
      const band = ordered[index]
      if (!band) return
      labels.push(band)
      if (result.plan.orderedLeft[position]) left.add(band.id)
    })
    return { labels, left }
  }, [byId, ordered, result])
}
