import { useEffect, useRef, useState } from 'react'

/**
 * `value`, refreshed at most every `intervalMs` while `moving` is true, and passed
 * straight through otherwise.
 *
 * Globe labels are re-placed (an overlap check over thousands of artists) whenever the
 * camera changes. During a drag or its inertia that ran on every frame and made fast
 * rotations stutter; holding the view for label placement a few frames at a time keeps
 * the labels (still projected by deck.gl every frame, so they stay on their dots) while
 * the rotation itself runs at full frame rate. Once the camera stops, the labels are
 * placed for the final view straight away.
 */
export function useHeldWhileMoving<T>(value: T, moving: boolean, intervalMs: number): T {
  const [held, setHeld] = useState(value)
  const lastRef = useRef(0)
  // When movement starts, hold the current value (not one left from an earlier move).
  const [wasMoving, setWasMoving] = useState(moving)
  if (moving !== wasMoving) {
    setWasMoving(moving)
    if (moving) setHeld(value)
  }

  useEffect(() => {
    if (!moving) {
      lastRef.current = 0
      return
    }
    const wait = intervalMs - (performance.now() - lastRef.current)
    const refresh = () => {
      lastRef.current = performance.now()
      setHeld(value)
    }
    if (wait <= 0) {
      refresh()
      return
    }
    const timer = window.setTimeout(refresh, wait)
    return () => window.clearTimeout(timer)
  }, [intervalMs, moving, value])

  return moving ? held : value
}
