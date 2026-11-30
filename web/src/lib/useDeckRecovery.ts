import { useCallback, useEffect, useRef, useState } from 'react'

/** A one-finger drag this long (px) always rotates the globe. */
const DRAG_PX = 40
/** A pinch whose finger spread changes this much (px) always zooms, unless at a limit. */
const PINCH_PX = 60
/** Map still not redrawn this long after the camera changed: the GPU is stuck. */
const RENDER_STALL_MS = 1200
/** Never rebuild more often than this. */
const MIN_INTERVAL_MS = 2000

/**
 * Self-recovery for the 3D map on phones.
 *
 * On some iPhones the globe occasionally stopped responding to touches mid-session
 * (a stuck gesture or GPU state inside deck.gl); recreating the map — what switching
 * 2D → 3D did — always fixed it. This does that automatically, keeping the camera:
 * the returned `epoch` is part of the DeckGL key and is bumped when
 *   - a touch gesture that must move the camera (a one-finger drag, or a pinch while
 *     not at a zoom limit) ends without a single camera update,
 *   - the camera changed but the map has not redrawn for RENDER_STALL_MS, or
 *   - the WebGL context is lost.
 * Call `noteViewChange` from onViewStateChange and `noteRender` from onAfterRender.
 */
export function useDeckRecovery({
  active,
  atZoomLimit,
}: {
  active: boolean
  /** True when the camera is at its minimum or maximum zoom. */
  atZoomLimit: () => boolean
}) {
  const [epoch, setEpoch] = useState(0)
  const viewChanges = useRef(0)
  const lastViewChange = useRef(0)
  const lastRender = useRef(0)
  const lastRebuild = useRef(0)
  /** Touches currently on the screen; a rebuild waits until they are all lifted. */
  const touchesDown = useRef(new Set<number>())
  const pendingRebuild = useRef<string | null>(null)
  const atZoomLimitRef = useRef(atZoomLimit)
  useEffect(() => {
    atZoomLimitRef.current = atZoomLimit
  }, [atZoomLimit])

  const rebuild = useCallback((reason: string) => {
    // A new map mid-gesture would not know about the fingers already down: the rest of
    // a pinch would arrive as a one-finger drag and rotate the globe.
    if (touchesDown.current.size > 0) {
      pendingRebuild.current = reason
      return
    }
    pendingRebuild.current = null
    const now = performance.now()
    if (now - lastRebuild.current < MIN_INTERVAL_MS) return
    lastRebuild.current = now
    lastRender.current = now
    lastViewChange.current = 0
    console.warn(`3D map stopped responding (${reason}); recreating it.`)
    setEpoch((value) => value + 1)
  }, [])

  const noteViewChange = useCallback(() => {
    viewChanges.current += 1
    lastViewChange.current = performance.now()
  }, [])
  const noteRender = useCallback(() => {
    lastRender.current = performance.now()
  }, [])

  useEffect(() => {
    if (!active) return
    type Gesture = {
      start: Map<number, { x: number; y: number }>
      now: Map<number, { x: number; y: number }>
      maxPointers: number
      maxDrag: number
      maxSpreadChange: number
      startSpread: number | null
      viewChangesAtStart: number
      limitAtStart: boolean
    }
    let gesture: Gesture | null = null

    const spread = (points: Map<number, { x: number; y: number }>) => {
      const [a, b] = [...points.values()]
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null
    }
    const onDown = (event: PointerEvent) => {
      if (event.pointerType !== 'touch') return
      touchesDown.current.add(event.pointerId)
      const target = event.target as Element | null
      if (!gesture && target?.tagName !== 'CANVAS') return
      gesture ??= {
        start: new Map(),
        now: new Map(),
        maxPointers: 0,
        maxDrag: 0,
        maxSpreadChange: 0,
        startSpread: null,
        viewChangesAtStart: viewChanges.current,
        limitAtStart: atZoomLimitRef.current(),
      }
      const point = { x: event.clientX, y: event.clientY }
      gesture.start.set(event.pointerId, point)
      gesture.now.set(event.pointerId, point)
      gesture.maxPointers = Math.max(gesture.maxPointers, gesture.now.size)
      if (gesture.now.size === 2) gesture.startSpread = spread(gesture.now)
    }
    const onMove = (event: PointerEvent) => {
      if (!gesture || !gesture.now.has(event.pointerId)) return
      const point = { x: event.clientX, y: event.clientY }
      gesture.now.set(event.pointerId, point)
      const start = gesture.start.get(event.pointerId)!
      gesture.maxDrag = Math.max(gesture.maxDrag, Math.hypot(point.x - start.x, point.y - start.y))
      const current = spread(gesture.now)
      if (gesture.startSpread !== null && current !== null) {
        gesture.maxSpreadChange = Math.max(
          gesture.maxSpreadChange,
          Math.abs(current - gesture.startSpread),
        )
      }
    }
    const onUp = (event: PointerEvent) => {
      touchesDown.current.delete(event.pointerId)
      if (touchesDown.current.size === 0 && pendingRebuild.current) {
        // Let deck.gl finish handling this pointerup before the map is replaced.
        const reason = pendingRebuild.current
        window.setTimeout(() => rebuild(reason), 0)
      }
      if (!gesture || !gesture.now.has(event.pointerId)) return
      gesture.now.delete(event.pointerId)
      if (gesture.now.size > 0) return
      const done = gesture
      gesture = null
      if (viewChanges.current !== done.viewChangesAtStart) return
      const draggedOneFinger = done.maxPointers === 1 && done.maxDrag > DRAG_PX
      const pinched =
        done.maxPointers >= 2 &&
        done.maxSpreadChange > PINCH_PX &&
        !done.limitAtStart &&
        !atZoomLimitRef.current()
      if (draggedOneFinger || pinched) rebuild(draggedOneFinger ? 'drag ignored' : 'pinch ignored')
    }
    const onContextLost = () => rebuild('WebGL context lost')

    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointermove', onMove, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    document.addEventListener('webglcontextlost', onContextLost, true)
    const onVisibility = () => {
      lastViewChange.current = 0
    }
    document.addEventListener('visibilitychange', onVisibility)
    const timer = window.setInterval(() => {
      if (document.hidden) return
      const changed = lastViewChange.current
      if (changed && changed > lastRender.current && performance.now() - changed > RENDER_STALL_MS) {
        rebuild('map stopped drawing')
      }
    }, 500)
    return () => {
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      document.removeEventListener('webglcontextlost', onContextLost, true)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(timer)
    }
  }, [active, rebuild])

  return { epoch, rebuild, noteViewChange, noteRender }
}
