import { familyOf, rgb } from './genres'
import type { MapPoint } from './mapLayers'

/** One artist in a list of suggestions (similar artists, near a taste centre). */
export function ArtistRow({
  band,
  detail,
  onOpen,
}: {
  band: MapPoint
  detail: string
  onOpen: () => void
}) {
  return (
    <button className="neighbor-row" onClick={onOpen}>
      <span className="neighbor-signal" style={{ backgroundColor: rgb(familyOf(band.f).color) }} />
      <span className="neighbor-copy">
        <strong>{band.name}</strong>
        <span>{detail}</span>
      </span>
    </button>
  )
}
