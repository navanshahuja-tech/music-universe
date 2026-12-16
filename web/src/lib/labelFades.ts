import { useEffect, useState } from 'react'

/** How long a name takes to fade in or out, in ms. */
export const LABEL_FADE_MS = 250

/** A shown name's fade: when it started (ms, performance.now clock) and its way. */
export type LabelFade<T> = { item: T; left: boolean; start: number; direction: 1 | -1 }

/** Opacity of a fade at `now`, from 0 to 1. */
export function fadeOpacity(fade: { start: number; direction: 1 | -1 }, now: number, duration = LABEL_FADE_MS) {
  const t = Math.min(1, Math.max(0, (now - fade.start) / duration))
  return fade.direction === 1 ? t : 1 - t
}

/**
 * The names to draw after the placed names change at `now`: new names fade in, names
 * no longer placed fade out (and are dropped once gone), and a name that comes back
 * mid-fade turns round from the opacity it has, so nothing ever pops.
 */
export function nextLabelFades<T>(
  previous: ReadonlyMap<string, LabelFade<T>>,
  labels: readonly T[],
  left: ReadonlySet<string>,
  idOf: (item: T) => string,
  now: number,
  duration = LABEL_FADE_MS,
): Map<string, LabelFade<T>> {
  const next = new Map<string, LabelFade<T>>()
  const placed = new Set<string>()
  for (const item of labels) placed.add(idOf(item))
  // Names on their way out first, so they draw under the names that stay.
  for (const [id, fade] of previous) {
    if (placed.has(id)) continue
    if (fade.direction === -1) {
      if (now - fade.start < duration) next.set(id, fade)
      continue
    }
    const opacity = fadeOpacity(fade, now, duration)
    if (opacity > 0) next.set(id, { ...fade, direction: -1, start: now - (1 - opacity) * duration })
  }
  for (const item of labels) {
    const id = idOf(item)
    const fade = previous.get(id)
    const onLeft = left.has(id)
    if (fade?.direction === 1) {
      next.set(id, fade.left === onLeft && fade.item === item ? fade : { ...fade, item, left: onLeft })
    } else {
      const opacity = fade ? fadeOpacity(fade, now, duration) : 0
      next.set(id, { item, left: onLeft, direction: 1, start: now - opacity * duration })
    }
  }
  return next
}

export type FadingLabels<T> = {
  labels: T[]
  left: Set<string>
  /** Per name: [fade start in seconds on the performance.now clock, 1 in or -1 out]. */
  fades: Map<string, [number, number]>
  /** performance.now() time when the last fade ends. */
  until: number
}

function summarise<T>(fades: Map<string, LabelFade<T>>, duration: number): FadingLabels<T> {
  const labels: T[] = []
  const left = new Set<string>()
  const timings = new Map<string, [number, number]>()
  let until = 0
  for (const [id, fade] of fades) {
    labels.push(fade.item)
    if (fade.left) left.add(id)
    timings.set(id, [fade.start / 1000, fade.direction])
    until = Math.max(until, fade.start + duration)
  }
  return { labels, left, fades: timings, until }
}

/**
 * Placed names with fades: names that join fade in and names that leave fade out over
 * LABEL_FADE_MS instead of appearing or vanishing at once. The fade itself runs on the
 * GPU (GlobeLabelFade); this only records when each started.
 */
export function useLabelFades<T>(
  placed: { labels: T[]; left: ReadonlySet<string> },
  idOf: (item: T) => string,
  duration = LABEL_FADE_MS,
): FadingLabels<T> {
  const [state, setState] = useState(() => {
    const fades = nextLabelFades(new Map(), placed.labels, placed.left, idOf, performance.now(), duration)
    return { source: placed, fades, shown: summarise(fades, duration) }
  })
  // The fades start when the new names are committed: the time is read in an effect,
  // as reading the clock during render is not allowed.
  useEffect(() => {
    // Syncs with the clock (an outside system), once per change of placed names.
    // eslint-disable-next-line react/set-state-in-effect
    setState((current) => {
      if (current.source === placed) return current
      const fades = nextLabelFades(current.fades, placed.labels, placed.left, idOf, performance.now(), duration)
      return { source: placed, fades, shown: summarise(fades, duration) }
    })
  }, [duration, idOf, placed])
  return state.shown
}
