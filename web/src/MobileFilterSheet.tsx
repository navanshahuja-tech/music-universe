import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export type FilterTab = 'genres' | 'explore' | 'stage' | 'festivals'

const TABS: { id: FilterTab; label: string }[] = [
  { id: 'genres', label: 'Genres' },
  { id: 'explore', label: 'Country & type' },
  { id: 'stage', label: 'Fame & era' },
  { id: 'festivals', label: 'Festivals' },
]

type MobileFilterSheetProps = {
  open: boolean
  onClose: () => void
  tab: FilterTab
  onTab: (tab: FilterTab) => void
  /** Tabs with an active filter get a dot. */
  activeTabs: ReadonlySet<FilterTab>
  /** Number of artists matching all filters. */
  matchCount: number
  onClearAll: () => void
  content: Record<FilterTab, ReactNode>
}

/**
 * Mobile (≤767 px) home for every filter: one bottom sheet with a tab per filter group.
 * The tabs render the same components as the desktop column, so state and logic are
 * shared. Drag the handle down (or tap the backdrop / X) to close.
 */
export function MobileFilterSheet({
  open,
  onClose,
  tab,
  onTab,
  activeTabs,
  matchCount,
  onClearAll,
  content,
}: MobileFilterSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ startY: number; dy: number } | null>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, open])

  const onPointerDown = (event: React.PointerEvent) => {
    dragRef.current = { startY: event.clientY, dy: 0 }
    ;(event.target as HTMLElement).setPointerCapture?.(event.pointerId)
  }
  const onPointerMove = (event: React.PointerEvent) => {
    const drag = dragRef.current
    const sheet = sheetRef.current
    if (!drag || !sheet) return
    drag.dy = Math.max(0, event.clientY - drag.startY)
    sheet.style.transform = `translateY(${drag.dy}px)`
  }
  const onPointerUp = () => {
    const drag = dragRef.current
    const sheet = sheetRef.current
    dragRef.current = null
    if (sheet) sheet.style.transform = ''
    if (drag && drag.dy > 80) onClose()
  }

  return (
    <>
      <div
        className={`sheet-backdrop ${open ? 'visible' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={sheetRef}
        className={`filter-sheet ${open ? 'visible' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Filters"
        aria-hidden={!open}
        // Closed, it is only moved off screen: keep the Tab key out of it.
        inert={!open}
      >
        <div
          className="sheet-handle-zone"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span className="sheet-handle" />
        </div>
        <div className="filter-sheet-header">
          <div>
            <strong>Filters</strong>
            <span>{matchCount.toLocaleString()} artists match</span>
          </div>
          {activeTabs.size > 0 && (
            <button className="sheet-clear" onClick={onClearAll}>
              Clear all
            </button>
          )}
          <button className="sheet-close" onClick={onClose} aria-label="Close filters">
            <X size={18} />
          </button>
        </div>
        <div className="filter-tabs" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              className={`filter-tab ${tab === item.id ? 'active' : ''}`}
              onClick={() => onTab(item.id)}
            >
              {item.label}
              {activeTabs.has(item.id) && <span className="filter-tab-dot" />}
            </button>
          ))}
        </div>
        <div className="filter-sheet-body">{open && content[tab]}</div>
        <button className="sheet-done" onClick={onClose}>
          Show {matchCount.toLocaleString()} artists
        </button>
      </div>
    </>
  )
}
