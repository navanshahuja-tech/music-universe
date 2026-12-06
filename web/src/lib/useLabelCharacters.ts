import { useEffect, useMemo, useState } from 'react'
import { isSheetMoving } from './useSheetDrag'

type Named = { name: string }

/** Characters added to the glyph atlas per idle step. */
const CHUNK = 100
/** Characters in the atlas from the start (by frequency: covers almost every label). */
const INITIAL = 160
/** Wait after the map appears before warming, so startup stays as fast as before. */
const START_DELAY_MS = 1500

const idle = (callback: () => void): (() => void) => {
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(callback, { timeout: 1500 })
    return () => window.cancelIdleCallback(handle)
  }
  // iOS Safari has no requestIdleCallback.
  const handle = window.setTimeout(callback, 250)
  return () => window.clearTimeout(handle)
}

/**
 * The character set for the label TextLayers.
 *
 * deck.gl's `characterSet: 'auto'` grows the SDF glyph atlas whenever a label with new
 * characters appears. Deep zoom keeps revealing names in new scripts (there are ~2,600
 * distinct characters, ~1,700 of them CJK), so the atlas was regrown mid-gesture again
 * and again — each time copying the whole canvas and re-allocating a large texture. On
 * iPhones that stalled the GPU until the map was recreated.
 *
 * Instead the atlas starts with the most common characters and the rest are added in
 * small chunks while the browser is idle, so it is complete within a few seconds and
 * never changes during interaction. Warming pauses while `paused` (the camera is
 * moving), since each chunk re-uploads the whole atlas texture. Characters of the labels
 * on screen are always included, so nothing renders blank before warming finishes.
 */
export function useLabelCharacters(
  all: readonly Named[],
  visible: readonly Named[],
  paused = false,
): string {
  const ordered = useMemo(() => {
    const counts = new Map<string, number>()
    for (const { name } of all) {
      for (const char of name) counts.set(char, (counts.get(char) ?? 0) + 1)
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .map(([char]) => char)
  }, [all])

  const [warmed, setWarmed] = useState(INITIAL)

  useEffect(() => {
    if (paused || !ordered.length || warmed >= ordered.length) return
    let cancel = () => {}
    const timer = window.setTimeout(
      () => {
        // Each chunk re-uploads the atlas texture: never in the middle of a sheet
        // animation, which it would stall.
        const warm = () => {
          if (isSheetMoving()) cancel = idle(warm)
          else setWarmed((count) => count + CHUNK)
        }
        cancel = idle(warm)
      },
      warmed === INITIAL ? START_DELAY_MS : 0,
    )
    return () => {
      window.clearTimeout(timer)
      cancel()
    }
  }, [ordered, paused, warmed])

  const base = useMemo(() => ordered.slice(0, warmed), [ordered, warmed])
  const baseSet = useMemo(() => new Set(base), [base])

  // Visible characters not yet warmed (rare after the first seconds), in a stable order
  // so the string only changes when the set does.
  const extra = new Set<string>()
  for (const { name } of visible) {
    for (const char of name) if (!baseSet.has(char)) extra.add(char)
  }
  const extraKey = [...extra].sort().join('')
  return useMemo(() => base.join('') + extraKey, [base, extraKey])
}
