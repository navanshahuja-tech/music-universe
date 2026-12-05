/**
 * Visit bookkeeping for anonymous analytics. Nothing here identifies a person: the
 * browser keeps only the time of its own last visit, and events carry whether this
 * is a return visit and how many days it has been.
 */

const LAST_VISIT_KEY = 'mu-last-visit'
const VISIT_STARTED_KEY = 'mu-visit-started'
const DAY_MS = 24 * 60 * 60 * 1000

export type VisitProps = { returning: boolean; days_since_last?: number }

/** Props for `visit_started`, from the stored time of the last visit (ms) and now. */
export function visitProps(lastVisit: number | null, now: number): VisitProps {
  if (lastVisit === null || !Number.isFinite(lastVisit) || lastVisit > now) {
    return { returning: false }
  }
  return { returning: true, days_since_last: Math.floor((now - lastVisit) / DAY_MS) }
}

/**
 * Starts a visit once per browser tab session (reloads and in-tab navigation are the
 * same visit). Returns the event props, or null when this tab already started one.
 */
export function startVisit(now = Date.now()): VisitProps | null {
  try {
    if (window.sessionStorage.getItem(VISIT_STARTED_KEY)) return null
    window.sessionStorage.setItem(VISIT_STARTED_KEY, '1')
    const stored = window.localStorage.getItem(LAST_VISIT_KEY)
    window.localStorage.setItem(LAST_VISIT_KEY, String(now))
    return visitProps(stored === null ? null : Number(stored), now)
  } catch {
    // Storage blocked: every visit looks new, which is the safe undercount.
    return { returning: false }
  }
}

/** True when this page load is a reload or a back/forward step, not a fresh open. */
export function isRepeatLoad(): boolean {
  try {
    const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
    return entry?.type === 'reload' || entry?.type === 'back_forward'
  } catch {
    return false
  }
}
