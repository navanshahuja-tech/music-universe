import { useEffect, useRef } from 'react'

/** Max time between the first tap's release and the second touch (iOS uses ~350). */
const TAP_INTERVAL_MS = 350
/** Max press time for the first touch to count as a tap. */
const TAP_MAX_PRESS_MS = 250
/** Max movement for a tap, and max distance between the two taps. */
const TAP_SLOP_PX = 12
const SECOND_TAP_RADIUS_PX = 30
/** Movement before the second touch counts as a drag rather than a double tap. */
const DRAG_START_PX = 6
/** One zoom level per this many pixels of vertical drag (deck.gl's own rate). */
const PIXELS_PER_ZOOM = 120

/** Zoom change for a drag from startY to y: dragging down zooms in, up zooms out. */
export function dragZoomDelta(startY: number, y: number): number {
  return (y - startY) / PIXELS_PER_ZOOM
}

export type DoubleTapDragHandlers = {
  /** A double-tap-drag began at (x, y) in stage pixels. */
  onStart: (x: number, y: number) => void
  /** Zoom change since the start, in zoom levels (positive = in). */
  onZoom: (deltaZoom: number) => void
  /** Double tap without a drag at (x, y): zoom in one level. */
  onDoubleTap: (x: number, y: number) => void
}

/**
 * Phones: double-tap and hold, then drag down to zoom in or up to zoom out (as in
 * Google Maps); a plain double tap zooms in one level.
 *
 * deck.gl has a `doubleClickDragZoom` option, but on touch screens its pan recognizer
 * claimed the second touch first, so it never fired. This handles the gesture itself:
 * from the second touch on, the pointer events are stopped at the window (capture
 * phase) so deck.gl never sees them and the globe cannot also rotate.
 * `isTapSuppressed()` tells the click handler to ignore deck.gl's delayed click for
 * the first tap, which would otherwise select the artist under the finger.
 */
export function useDoubleTapDragZoom(
  active: boolean,
  stage: () => HTMLElement | null,
  handlers: DoubleTapDragHandlers,
) {
  const handlersRef = useRef(handlers)
  useEffect(() => {
    handlersRef.current = handlers
  }, [handlers])
  const stageRef = useRef(stage)
  useEffect(() => {
    stageRef.current = stage
  }, [stage])
  const suppressUntil = useRef(0)

  useEffect(() => {
    if (!active) return
    let lastTap: { x: number; y: number; time: number } | null = null
    let press: { id: number; x: number; y: number; time: number; moved: boolean } | null = null
    let drag: { id: number; x: number; y: number; dragging: boolean } | null = null
    const touches = new Set<number>()
    // Timing uses the events' own timestamps (when the finger touched), not when the
    // handler ran: on the globe the first tap's redraw can delay the second tap's
    // handler past the interval on a phone, and it would not count as a double tap.
    const timeOf = (event: Event) => (event.timeStamp > 0 ? event.timeStamp : performance.now())

    const local = (event: PointerEvent) => {
      const rect = stageRef.current()?.getBoundingClientRect()
      return rect ? [event.clientX - rect.left, event.clientY - rect.top] : [event.clientX, event.clientY]
    }
    const swallow = (event: PointerEvent) => {
      event.stopPropagation()
      if (event.cancelable) event.preventDefault()
    }

    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return
      touches.add(event.pointerId)
      if (drag) {
        // A second finger during the gesture: let it go, stop zooming.
        drag = null
        return
      }
      if (touches.size > 1) {
        press = null
        lastTap = null
        return
      }
      const onMap = (event.target as Element | null)?.tagName === 'CANVAS'
      if (!onMap) {
        lastTap = null
        return
      }
      const now = timeOf(event)
      if (
        lastTap &&
        now - lastTap.time <= TAP_INTERVAL_MS &&
        Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= SECOND_TAP_RADIUS_PX
      ) {
        lastTap = null
        press = null
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false }
        suppressUntil.current = performance.now() + 1000
        swallow(event)
        return
      }
      press = { id: event.pointerId, x: event.clientX, y: event.clientY, time: now, moved: false }
    }

    const onMove = (event: PointerEvent) => {
      if (press && event.pointerId === press.id) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP_PX) press.moved = true
      }
      if (!drag || event.pointerId !== drag.id) return
      swallow(event)
      const dy = drag.y - event.clientY
      if (!drag.dragging) {
        if (Math.abs(dy) < DRAG_START_PX) return
        drag.dragging = true
        const [x, y] = local(event)
        handlersRef.current.onStart(x, y + dy)
      }
      handlersRef.current.onZoom(dragZoomDelta(drag.y, event.clientY))
    }

    const onUp = (event: PointerEvent) => {
      touches.delete(event.pointerId)
      if (drag && event.pointerId === drag.id) {
        swallow(event)
        const done = drag
        drag = null
        suppressUntil.current = performance.now() + 400
        // Browsers may coalesce the last moves: finish at the release position.
        if (done.dragging) handlersRef.current.onZoom(dragZoomDelta(done.y, event.clientY))
        if (!done.dragging && event.type === 'pointerup') {
          const [x, y] = local(event)
          handlersRef.current.onDoubleTap(x, y)
        }
        return
      }
      if (press && event.pointerId === press.id) {
        const now = timeOf(event)
        const isTap = !press.moved && now - press.time <= TAP_MAX_PRESS_MS && event.type === 'pointerup'
        lastTap = isTap ? { x: press.x, y: press.y, time: now } : null
        press = null
      }
    }

    // iOS: the second tap's touchstart would start a text selection (or page zoom) and
    // its moves would scroll; cancel them while this gesture owns the finger.
    const onTouch = (event: TouchEvent) => {
      if (drag && event.cancelable) event.preventDefault()
    }

    window.addEventListener('touchstart', onTouch, { capture: true, passive: false })
    window.addEventListener('touchmove', onTouch, { capture: true, passive: false })
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    return () => {
      window.removeEventListener('touchstart', onTouch, true)
      window.removeEventListener('touchmove', onTouch, true)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
    }
  }, [active])

  return {
    /** True right after a double tap: ignore deck.gl's click for the first tap. */
    isTapSuppressed: () => performance.now() < suppressUntil.current,
  }
}
