import { Star, X } from 'lucide-react'
import { filterKey, rgb, type GenreFamily, type GenreFilter } from './genres'

/** Genre families listed before "+N more". */
const KEY_SIZE = 8

type ColourKeyProps = {
  /** Genre families, biggest first. */
  families: GenreFamily[]
  filter: GenreFilter
  /** Name and colour of the filter, for one that has no row of its own in the key. */
  filterLabel: string
  filterColor: string | null
  onSelect: (filter: GenreFilter) => void
  /** Signed in with at least one star: shows the Favourites row. */
  favourites: ReadonlySet<string> | null
  onMore: () => void
}

/** What the colours on the map mean (desktop). Each row shows only that genre; again shows all. */
export function ColourKey({
  families,
  filter,
  filterLabel,
  filterColor,
  onSelect,
  favourites,
  onMore,
}: ColourKeyProps) {
  const shown = families.slice(0, KEY_SIZE)
  const active = filterKey(filter)
  const hasRow =
    filter === null || filter.kind === 'favourites' || shown.some((family) => active === `family:${family.id}`)
  const row = (key: string, label: string, mark: React.ReactNode, next: GenreFilter) => (
    <button
      key={key}
      className={`colour-key-row ${active === key ? 'is-active' : ''}`}
      aria-pressed={active === key}
      onClick={() => onSelect(active === key ? null : next)}
    >
      {mark}
      <span className="colour-key-name">{label}</span>
      {active === key && <X size={13} aria-hidden="true" />}
    </button>
  )
  return (
    <div className="colour-key" role="group" aria-label="Genre colours">
      {!hasRow &&
        row(
          active,
          filterLabel,
          <span className="legend-swatch" style={filterColor ? { backgroundColor: filterColor } : undefined} />,
          filter,
        )}
      {favourites &&
        row(
          'favourites:favourites',
          'Favourites',
          <Star size={10} className="legend-swatch favourites-swatch" fill="currentColor" />,
          { kind: 'favourites', value: 'favourites', ids: favourites },
        )}
      {shown.map((family) =>
        row(
          `family:${family.id}`,
          family.label,
          <span className="legend-swatch" style={{ backgroundColor: rgb(family.color) }} />,
          { kind: 'family', value: family.id },
        ),
      )}
      {families.length > KEY_SIZE && (
        <button className="colour-key-more" onClick={onMore}>
          +{families.length - KEY_SIZE} more
        </button>
      )}
    </div>
  )
}
