/**
 * Time of the last touch anywhere on the page.
 *
 * After a tap, phones send "compatibility" mouse events (mousemove, mousedown, …) at
 * the tap point so mouse-only pages keep working. deck.gl's hover listens to mouse
 * events, so a tap (or the first tap of a double-tap zoom) looked like hovering the
 * artist under the finger and drew its white ring.
 */
let lastTouch = Number.NEGATIVE_INFINITY

if (typeof window !== 'undefined') {
  const note = () => {
    lastTouch = performance.now()
  }
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    window.addEventListener(type, note, { capture: true, passive: true })
  }
}

/** Compatibility mouse events follow a touch within a few hundred milliseconds. */
const COMPAT_WINDOW_MS = 1000

/** True when a mouse event is (most likely) one the browser made up from a touch. */
export function touchedRecently(now = performance.now()): boolean {
  return now - lastTouch < COMPAT_WINDOW_MS
}
