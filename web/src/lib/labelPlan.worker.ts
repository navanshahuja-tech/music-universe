/// <reference lib="webworker" />
import { startLabelPlan, type LabelPlanData, type LabelPlanJob } from './labelPlanJob'

/**
 * Plans globe labels off the main thread. The artists' numbers arrive once ('data');
 * each 'plan' replaces any plan still running, and its result is posted back with its id.
 */
type Message = { type: 'data'; data: LabelPlanData } | { type: 'plan'; id: number; job: LabelPlanJob }

let data: LabelPlanData | null = null
let latest = 0

self.onmessage = (event: MessageEvent<Message>) => {
  const message = event.data
  if (message.type === 'data') {
    data = message.data
    return
  }
  if (!data) return
  const { id, job } = message
  latest = id
  const plan = startLabelPlan(data, job)
  // Work in slices so a newer job (the user zoomed on) can take over.
  const run = () => {
    if (latest !== id) return
    if (plan.step(performance.now() + 40)) {
      const result = plan.result()
      self.postMessage({ id, result }, [result.ordered.buffer, result.orderedLeft.buffer])
    } else {
      setTimeout(run, 0)
    }
  }
  run()
}
