import { ChevronDown, ChevronUp, Gauge } from 'lucide-react'
import { ERAS, FAME_TIERS } from './popularity'

type StagePanelProps = {
  /** Mobile filter sheet: no collapsible header, list always shown. */
  embedded?: boolean
  open: boolean
  onToggleOpen: () => void
  fame: ReadonlySet<number>
  era: ReadonlySet<number>
  onToggleFame: (index: number) => void
  onToggleEra: (index: number) => void
  onClear: () => void
  /** Matching artists per fame tier / era, given all *other* active filters. */
  fameCounts: number[]
  eraCounts: number[]
}

function summarize(
  selected: ReadonlySet<number>,
  labels: readonly { label: string }[],
  noun: string,
): string | null {
  if (selected.size === 0) return null
  if (selected.size === 1) return labels[[...selected][0]].label
  return `${selected.size} ${noun}`
}

/**
 * Fame & Era filter: fame tiers (legend → underground, within the genre) and the era
 * the act started (pre-1980 → 2020s). Multi-select; combines with genre/festival.
 */
export function StagePanel({
  embedded = false,
  open: openProp,
  onToggleOpen,
  fame,
  era,
  onToggleFame,
  onToggleEra,
  onClear,
  fameCounts,
  eraCounts,
}: StagePanelProps) {
  const chip = [summarize(fame, FAME_TIERS, 'tiers'), summarize(era, ERAS, 'eras')]
    .filter(Boolean)
    .join(' · ')

  const open = embedded || openProp
  return (
    <div className={`stage-panel ${open ? 'is-open' : 'is-closed'} ${embedded ? 'is-embedded' : ''}`}>
      {!embedded && (
        <button className="legend-heading" onClick={onToggleOpen} aria-expanded={open}>
          <span className="legend-heading-left">
            <Gauge size={14} />
            <span>FAME &amp; ERA</span>
          </span>
          <span className="festival-heading-right">
            {chip && (
              <span className="stage-active-chip" title="Fame / era filter is on">
                {chip}
              </span>
            )}
            {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </span>
        </button>
      )}
      {open && (
        <div className="legend-list stage-list">
          <div className="stage-group-title">
            <span>FAME IN ITS GENRE</span>
          </div>
          {FAME_TIERS.map((tier, index) => (
            <button
              key={tier.id}
              className={`legend-item ${fame.has(index) ? 'active' : ''}`}
              aria-pressed={fame.has(index)}
              onClick={() => onToggleFame(index)}
              title={tier.hint}
            >
              <span
                className="stage-bar"
                style={{ width: `${10 + (FAME_TIERS.length - 1 - index) * 5}px` }}
              />
              <span className="legend-name">{tier.label}</span>
              <span className="stage-hint">{tier.hint}</span>
              <span className="legend-count">{fameCounts[index].toLocaleString()}</span>
            </button>
          ))}
          <div className="stage-group-title">
            <span>ERA · WHEN THEY STARTED</span>
          </div>
          {ERAS.map((item, index) => (
            <button
              key={item.id}
              className={`legend-item ${era.has(index) ? 'active' : ''}`}
              aria-pressed={era.has(index)}
              onClick={() => onToggleEra(index)}
            >
              <span className={`stage-era-dot ${item.id === 'unknown' ? 'is-unknown' : ''}`} />
              <span className="legend-name">{item.label}</span>
              <span className="legend-count">{eraCounts[index].toLocaleString()}</span>
            </button>
          ))}
        </div>
      )}
      {open && (
        <div className="legend-footer stage-footer">
          <span className="legend-footer-line" />
          <span>PICK ANY · COMBINES WITH GENRE</span>
          {(fame.size > 0 || era.size > 0) && (
            <button className="stage-clear" onClick={onClear}>
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  )
}
