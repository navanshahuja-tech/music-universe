import { useState } from 'react'
import { ChevronDown, ChevronRight, ChevronUp, Compass } from 'lucide-react'
import {
  ARTIST_TYPES,
  countryFlag,
  countryName,
  REGIONS,
  STATUSES,
  UNKNOWN_REGION,
} from './places'

type ExplorePanelProps = {
  /** Mobile filter sheet: no collapsible header, list always shown. */
  embedded?: boolean
  open: boolean
  onToggleOpen: () => void
  place: ReadonlySet<string>
  status: ReadonlySet<string>
  types: ReadonlySet<string>
  onTogglePlace: (key: string) => void
  onToggleStatus: (id: string) => void
  onToggleType: (id: string) => void
  onClear: () => void
  /** Live counts; each respects all the other active filters. */
  regionCounts: Map<string, number>
  countryCounts: Map<string, number>
  statusCounts: Map<string, number>
  typeCounts: Map<string, number>
}

const REGION_ROWS = [...REGIONS, { id: UNKNOWN_REGION, label: 'Unknown country', countries: [] }]

function placeLabel(key: string): string {
  const [kind, value] = [key.slice(0, 1), key.slice(2)]
  if (kind === 'c') return countryName(value)
  return REGION_ROWS.find((region) => region.id === value)?.label ?? value
}

/**
 * Explore filter: where artists are from (region → country), whether they are still
 * active, and what kind of act they are. Multi-select; combines with every other filter.
 */
export function ExplorePanel({
  embedded = false,
  open: openProp,
  onToggleOpen,
  place,
  status,
  types,
  onTogglePlace,
  onToggleStatus,
  onToggleType,
  onClear,
  regionCounts,
  countryCounts,
  statusCounts,
  typeCounts,
}: ExplorePanelProps) {
  const [expandedRegion, setExpandedRegion] = useState<string | null>(null)
  const summary = [
    place.size === 1 ? placeLabel([...place][0]) : place.size > 1 ? `${place.size} places` : '',
    status.size === 1 ? STATUSES.find((item) => status.has(item.id))?.label : '',
    types.size === 1 ? ARTIST_TYPES.find((item) => types.has(item.id))?.label : types.size > 1 ? `${types.size} types` : '',
  ]
    .filter(Boolean)
    .join(' · ')
  const active = place.size + status.size + types.size > 0

  const open = embedded || openProp
  return (
    <div className={`explore-panel ${open ? 'is-open' : 'is-closed'} ${embedded ? 'is-embedded' : ''}`}>
      {!embedded && (
        <button className="legend-heading" onClick={onToggleOpen} aria-expanded={open}>
          <span className="legend-heading-left">
            <Compass size={14} />
            <span>EXPLORE</span>
          </span>
          <span className="festival-heading-right">
            {summary && (
              <span className="stage-active-chip explore-chip" title="Explore filter is on">
                {summary}
              </span>
            )}
            {open ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </span>
        </button>
      )}
      {open && (
        <div className="legend-list explore-list">
          <div className="stage-group-title">
            <span>WHERE THEY’RE FROM</span>
          </div>
          {REGION_ROWS.map((region) => {
            const regionKey = `r:${region.id}`
            const expanded = expandedRegion === region.id
            const countries = region.countries
              .map((code) => [code, countryCounts.get(code) ?? 0] as const)
              .filter(([, count]) => count > 0)
              .sort((a, b) => b[1] - a[1] || countryName(a[0]).localeCompare(countryName(b[0])))
            return (
              <div key={region.id} className="legend-family">
                <div className="legend-family-row">
                  {countries.length > 1 ? (
                    <button
                      className={`legend-expand ${expanded ? 'is-expanded' : ''}`}
                      onClick={() => setExpandedRegion(expanded ? null : region.id)}
                      aria-expanded={expanded}
                      aria-label={`${expanded ? 'Hide' : 'Show'} countries in ${region.label}`}
                    >
                      <ChevronRight size={12} />
                    </button>
                  ) : (
                    <span className="legend-expand-spacer" />
                  )}
                  <button
                    className={`legend-item ${place.has(regionKey) ? 'active' : ''}`}
                    aria-pressed={place.has(regionKey)}
                    onClick={() => onTogglePlace(regionKey)}
                  >
                    <span className="stage-era-dot" />
                    <span className="legend-name">{region.label}</span>
                    <span className="legend-count">
                      {(regionCounts.get(region.id) ?? 0).toLocaleString()}
                    </span>
                  </button>
                </div>
                {expanded && (
                  <div className="legend-subgenres">
                    {countries.map(([code, count]) => {
                      const key = `c:${code}`
                      return (
                        <button
                          key={code}
                          className={`legend-item legend-subgenre ${place.has(key) ? 'active' : ''}`}
                          aria-pressed={place.has(key)}
                          onClick={() => onTogglePlace(key)}
                        >
                          <span className="explore-flag" aria-hidden="true">
                            {countryFlag(code)}
                          </span>
                          <span className="legend-name explore-country">{countryName(code)}</span>
                          <span className="legend-count">{count.toLocaleString()}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}

          <div className="stage-group-title">
            <span>STATUS</span>
          </div>
          {STATUSES.map((item) => (
            <button
              key={item.id}
              className={`legend-item ${status.has(item.id) ? 'active' : ''}`}
              aria-pressed={status.has(item.id)}
              onClick={() => onToggleStatus(item.id)}
              title={'hint' in item ? item.hint : undefined}
            >
              <span className={`stage-era-dot ${item.id === 'ended' ? 'is-unknown' : ''}`} />
              <span className="legend-name">{item.label}</span>
              {'hint' in item && <span className="stage-hint">{item.hint}</span>}
              <span className="legend-count">
                {(statusCounts.get(item.id) ?? 0).toLocaleString()}
              </span>
            </button>
          ))}

          <div className="stage-group-title">
            <span>ARTIST TYPE</span>
          </div>
          {ARTIST_TYPES.map((item) => (
            <button
              key={item.id}
              className={`legend-item ${types.has(item.id) ? 'active' : ''}`}
              aria-pressed={types.has(item.id)}
              onClick={() => onToggleType(item.id)}
            >
              <span className="stage-era-dot" />
              <span className="legend-name">{item.label}</span>
              <span className="legend-count">
                {(typeCounts.get(item.id) ?? 0).toLocaleString()}
              </span>
            </button>
          ))}
        </div>
      )}
      {open && (
        <div className="legend-footer stage-footer">
          <span className="legend-footer-line" />
          <span>PICK ANY · COMBINES WITH ALL FILTERS</span>
          {active && (
            <button className="stage-clear" onClick={onClear}>
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  )
}
