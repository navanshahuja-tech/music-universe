import { useRef, type PointerEvent, type WheelEvent } from 'react'

/** How far (CSS px) a finger or trackpad has to travel sideways to count as a swipe. */
export const SWIPE_DISTANCE = 50
/** A trackpad swipe ends once its scroll events stop for this long (ms). */
const WHEEL_REST = 250

/**
 * The step a finger moving by (dx, dy) asks for, as on a phone's photo carousel: +1 for a
 * swipe from right to left (pulls in the next step, like the → arrow), -1 for left to
 * right, 0 when it is too short or mostly up and down (scrolling the card).
 */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_DISTANCE || Math.abs(dx) < Math.abs(dy) * 1.5) return 0
  return dx < 0 ? 1 : -1
}

/**
 * Swipes for the tutorial card, one step per swipe (`move(+1)` next, `move(-1)` back):
 * - a finger (or pen) on a touch screen: right to left is next, as on a phone;
 * - two fingers on a trackpad: to the right is next, like the → arrow.
 */
export function useSwipeSteps(move: (by: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number; id: number } | null>(null)
  const wheel = useRef({ dx: 0, dy: 0, used: false, timer: 0 })

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'mouse') return
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId }
  }
  const onPointerUp = (event: PointerEvent) => {
    const from = start.current
    start.current = null
    if (!from || from.id !== event.pointerId) return
    const by = swipeStep(event.clientX - from.x, event.clientY - from.y)
    if (by) move(by)
  }
  const onPointerCancel = () => {
    start.current = null
  }

  // A trackpad swipe arrives as many scroll events: add them up, move once per swipe.
  // With natural scrolling, fingers moving right give a negative deltaX, which swipeStep
  // (reading it like a finger moving left) turns into the next step.
  const onWheel = (event: WheelEvent) => {
    const state = wheel.current
    window.clearTimeout(state.timer)
    state.timer = window.setTimeout(() => {
      wheel.current = { dx: 0, dy: 0, used: false, timer: 0 }
    }, WHEEL_REST)
    if (state.used) return
    state.dx += event.deltaX
    state.dy += event.deltaY
    const by = swipeStep(state.dx, state.dy)
    if (by) {
      state.used = true
      move(by)
    }
  }

  return { onPointerDown, onPointerUp, onPointerCancel, onWheel }
}
