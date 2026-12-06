import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** Movement before a press on the sheet counts as a drag (so taps stay taps). */
const DRAG_START_PX = 6
/** Speed (px per ms) that counts as a flick up or down, whatever the distance. */
const FLICK_SPEED = 0.45
/** Pulled this far below the peek (or flicked down from it), the sheet closes. */
const CLOSE_DISTANCE = 80
/** Share of the expanded height the sheet may take (matches the 88dvh in App.css). */
const MAX_SHARE = 0.88
const SETTLE_MS = 300

type Drag = {
  pointerId: number
  startY: number
  startHeight: number
  peek: number
  expanded: number
  moved: boolean
  height: number
  below: number
  samples: { y: number; t: number }[]
}

const easeOut = (t: number) => 1 - (1 - t) ** 3

let sheetMoving = false
/** True while a sheet is dragged or settling: background work should wait. */
export const isSheetMoving = () => sheetMoving

/**
 * Phone bottom sheet that follows the finger: dragging changes its height between the
 * "peek" and the expanded height, and letting go settles it with an eased animation
 * (a flick decides the direction; otherwise whichever height is nearer). Dragging below
 * the peek pulls it down, and far enough closes it.
 *
 * While moving, the panel gets the `is-moving` class and an inline height, and
 * `--sheet-progress` (0 at the peek, 1 expanded) so CSS can fade in the parts that only
 * show when expanded. Everything inline is cleared once it settles, so the CSS states
 * (`is-peek`, or expanded) take over again.
 */
export function useSheetDrag({
  panelRef,
  enabled,
  expanded,
  setExpanded,
  onClose,
}: {
  panelRef: RefObject<HTMLElement | null>
  enabled: boolean
  expanded: boolean
  setExpanded: (expanded: boolean) => void
  onClose: () => void
}) {
  const dragRef = useRef<Drag | null>(null)
  const frameRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)
  /** Inline styles to clear once the new expanded state has been committed. */
  const clearOnCommitRef = useRef(false)
  const expandedRef = useRef(expanded)

  const stopAnimation = useCallback(() => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current)
    frameRef.current = null
  }, [])

  const clearInline = useCallback((panel: HTMLElement) => {
    sheetMoving = false
    panel.classList.remove('is-moving')
    for (const property of ['height', 'max-height', 'transform', 'transition', '--sheet-progress']) {
      panel.style.removeProperty(property)
    }
  }, [])

  // The state flips only once the sheet has settled (see settle); hand back to the CSS
  // states in the same commit, before paint, so the switch is invisible.
  useLayoutEffect(() => {
    expandedRef.current = expanded
    if (!clearOnCommitRef.current) return
    clearOnCommitRef.current = false
    if (panelRef.current && frameRef.current === null && !dragRef.current) clearInline(panelRef.current)
  }, [clearInline, expanded, panelRef])

  useEffect(() => stopAnimation, [stopAnimation])
  // Closing or leaving the phone layout mid-animation: hand back to the CSS states.
  useEffect(() => {
    if (enabled) return
    stopAnimation()
    dragRef.current = null
    if (panelRef.current) clearInline(panelRef.current)
  }, [clearInline, enabled, panelRef, stopAnimation])

  /** Heights of the two resting states, measured with the full content laid out. */
  const measure = useCallback((panel: HTMLElement) => {
    const current = panel.getBoundingClientRect().height
    const peek = Number.parseFloat(getComputedStyle(panel).getPropertyValue('--peek-height')) || 240
    sheetMoving = true
    panel.classList.add('is-moving')
    panel.style.setProperty('--sheet-progress', '1')
    panel.style.maxHeight = 'none'
    panel.style.height = 'auto'
    const natural = panel.getBoundingClientRect().height
    const expandedHeight = Math.max(peek, Math.min(natural, window.innerHeight * MAX_SHARE))
    return { current, peek, expanded: expandedHeight }
  }, [])

  const apply = useCallback(
    (panel: HTMLElement, height: number, below: number, peek: number, expandedHeight: number) => {
      const span = expandedHeight - peek
      const progress = span > 0 ? Math.min(1, Math.max(0, (height - peek) / span)) : 1
      panel.style.transition = 'none'
      panel.style.maxHeight = 'none'
      panel.style.height = `${height}px`
      panel.style.transform = below > 0 ? `translateY(${below}px)` : 'translateY(0)'
      panel.style.setProperty('--sheet-progress', progress.toFixed(3))
    },
    [],
  )

  /**
   * Animate from where the sheet is to a resting state, then hand back to CSS.
   *
   * The expanded state changes only at the end: flipping it re-renders the whole app
   * (panel measurements, map labels), and doing that as the animation started blocked
   * its first frames on phones, so the sheet seemed to jump into place. The clock also
   * starts at the first drawn frame, so a late frame never skips the motion.
   */
  const settle = useCallback(
    (panel: HTMLElement, from: { height: number; below: number }, to: number, peek: number, expandedHeight: number) => {
      stopAnimation()
      const toExpanded = to > peek
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      let start: number | null = null
      const step = (now: number) => {
        start ??= now
        const t = reduce ? 1 : Math.min(1, (now - start) / SETTLE_MS)
        const k = easeOut(t)
        apply(
          panel,
          from.height + (to - from.height) * k,
          from.below * (1 - k),
          peek,
          expandedHeight,
        )
        if (t < 1) {
          frameRef.current = requestAnimationFrame(step)
          return
        }
        frameRef.current = null
        if (toExpanded === expandedRef.current) {
          clearInline(panel)
        } else {
          clearOnCommitRef.current = true
          setExpanded(toExpanded)
        }
      }
      frameRef.current = requestAnimationFrame(step)
    },
    [apply, clearInline, setExpanded, stopAnimation],
  )

  /** Tap on the handle: animate to the other state. */
  const toggle = useCallback(() => {
    const panel = panelRef.current
    if (!panel || !enabled) return
    stopAnimation()
    const { current, peek, expanded: expandedHeight } = measure(panel)
    apply(panel, current, 0, peek, expandedHeight)
    settle(panel, { height: current, below: 0 }, expanded ? peek : expandedHeight, peek, expandedHeight)
  }, [apply, enabled, expanded, measure, panelRef, settle, stopAnimation])

  const onPointerDown = useCallback(
    (event: React.PointerEvent) => {
      if (!enabled || !event.isPrimary || event.button > 0) return
      const target = event.target as HTMLElement
      // Content scrolls and the music bar has its own controls.
      if (target.closest('.detail-scroll, .music-bar, input, textarea, a')) return
      dragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startHeight: 0,
        peek: 0,
        expanded: 0,
        moved: false,
        height: 0,
        below: 0,
        samples: [{ y: event.clientY, t: event.timeStamp }],
      }
    },
    [enabled],
  )

  const onPointerMove = useCallback(
    (event: React.PointerEvent) => {
      const drag = dragRef.current
      const panel = panelRef.current
      if (!drag || !panel || event.pointerId !== drag.pointerId) return
      const dy = event.clientY - drag.startY
      if (!drag.moved) {
        if (Math.abs(dy) < DRAG_START_PX) return
        drag.moved = true
        stopAnimation()
        const sizes = measure(panel)
        drag.startHeight = sizes.current
        drag.peek = sizes.peek
        drag.expanded = sizes.expanded
        panel.setPointerCapture?.(event.pointerId)
      }
      drag.samples.push({ y: event.clientY, t: event.timeStamp })
      if (drag.samples.length > 6) drag.samples.shift()
      let height = drag.startHeight - dy
      let below = 0
      if (height > drag.expanded) {
        // Rubber band past the top.
        height = drag.expanded + (height - drag.expanded) * 0.25
      } else if (height < drag.peek) {
        below = drag.peek - height
        height = drag.peek
      }
      drag.height = height
      drag.below = below
      apply(panel, height, below, drag.peek, drag.expanded)
    },
    [apply, measure, panelRef, stopAnimation],
  )

  const onPointerUp = useCallback(
    (event: React.PointerEvent) => {
      const drag = dragRef.current
      const panel = panelRef.current
      if (!drag || event.pointerId !== drag.pointerId) return
      dragRef.current = null
      if (!drag.moved || !panel) return
      // A drag never also counts as a tap on what it started on.
      suppressClickRef.current = true
      window.setTimeout(() => {
        suppressClickRef.current = false
      }, 0)
      const first = drag.samples[0]
      const last = drag.samples[drag.samples.length - 1]
      const elapsed = Math.max(1, last.t - first.t)
      const speed = event.type === 'pointercancel' ? 0 : (last.y - first.y) / elapsed
      if (drag.below > CLOSE_DISTANCE || (drag.below > 0 && speed > FLICK_SPEED)) {
        // Slide out from where the finger left it, then hand back to CSS.
        panel.style.transition = 'transform 260ms cubic-bezier(0.2, 0.7, 0.2, 1)'
        panel.style.transform = 'translateY(calc(100% + 20px))'
        onClose()
        window.setTimeout(() => {
          if (!dragRef.current && frameRef.current === null) clearInline(panel)
        }, 320)
        return
      }
      const middle = (drag.peek + drag.expanded) / 2
      const toExpanded =
        speed < -FLICK_SPEED ? true : speed > FLICK_SPEED ? false : drag.height > middle
      settle(
        panel,
        { height: drag.height, below: drag.below },
        toExpanded ? drag.expanded : drag.peek,
        drag.peek,
        drag.expanded,
      )
    },
    [clearInline, onClose, panelRef, settle],
  )

  const onClickCapture = useCallback((event: React.MouseEvent) => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    event.preventDefault()
    event.stopPropagation()
  }, [])

  return {
    toggle,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onClickCapture,
    },
  }
}
