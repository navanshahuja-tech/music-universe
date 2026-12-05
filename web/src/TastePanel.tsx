import { ArrowUpRight, Crosshair, Heart, Star, X } from 'lucide-react'
import { familyOf, rgb } from './genres'
import type { MapPoint } from './mapLayers'
import { popularityTier } from './popularity'
import { MAX_TOP, MIN_PICKS, type HomeGenre, type NearFilters } from './lib/taste'

type TastePanelProps = {
  isMobile: boolean
  onClose: () => void
  /** Sign-in is configured (Supabase available). */
  authAvailable: boolean
  authLoading: boolean
  signedIn: boolean
  onSignIn: () => void
  /** The signed-in user's favourites have loaded. */
  loaded: boolean
  /** A failed save or load of the favourites, if any. */
  error: string
  /** Favourites that are on the map, by name. */
  picks: MapPoint[]
  top: ReadonlySet<string>
  onToggleTop: (bandId: string) => void
  /** Set once there are enough picks. */
  home: HomeGenre | null
  nearby: MapPoint[]
  filters: NearFilters
  onFilters: (filters: NearFilters) => void
  onAddPick: (bandId: string) => void
  onOpenArtist: (band: MapPoint) => void
  onShowCentre: () => void
}

/** "Find my taste centre" (PRD Release 3a): built from the signed-in user's favourites. */
export function TastePanel({
  isMobile,
  onClose,
  authAvailable,
  authLoading,
  signedIn,
  onSignIn,
  loaded,
  error,
  picks,
  top,
  onToggleTop,
  home,
  nearby,
  filters,
  onFilters,
  onAddPick,
  onOpenArtist,
  onShowCentre,
}: TastePanelProps) {
  const hasCentre = home !== null && picks.length >= MIN_PICKS
  const topFull = top.size >= MAX_TOP

  let body
  if (!authAvailable) {
    body = <p className="taste-text">The taste centre needs sign-in, which isn’t available right now.</p>
  } else if (authLoading || (signedIn && !loaded)) {
    body = (
      <p className="taste-text" role="status">
        Loading your favourites…
      </p>
    )
  } else if (!signedIn) {
    body = (
      <>
        <p className="taste-text">
          Your taste centre is a point on the map built from the artists you star. It shows
          where your taste sits and which artists live nearby.
        </p>
        <div className="signin-prompt">
          <p>Sign in with Google to star artists. You’ll come straight back here.</p>
          <p className="signin-prompt-note">
            Google may show the sign-in as coming from supabase.co, the service that stores your
            favourites.
          </p>
          <div className="signin-prompt-actions">
            <button className="signin-prompt-go" onClick={onSignIn}>
              Continue with Google
            </button>
          </div>
        </div>
      </>
    )
  } else if (!hasCentre) {
    const missing = MIN_PICKS - picks.length
    body = (
      <>
        <p className="taste-text">
          Star at least {MIN_PICKS} artists you love to find your taste centre.{' '}
          {picks.length
            ? `${missing} more to go.`
            : 'Open any artist and tap the star next to their name.'}
        </p>
        {picks.length > 0 && (
          <div className="taste-picks">
            {picks.map((band) => (
              <button key={band.id} className="taste-pick" onClick={() => onOpenArtist(band)}>
                <span className="neighbor-signal" style={{ backgroundColor: rgb(familyOf(band.f).color) }} />
                <span className="taste-pick-name">{band.name}</span>
              </button>
            ))}
          </div>
        )}
      </>
    )
  } else {
    body = (
      <>
        <p className="taste-home">
          Your centre sits in <b>{familyOf(home.main).label}</b>
          {home.edge && (
            <>
              , on the edge of <b>{familyOf(home.edge).label}</b>
            </>
          )}
          .
        </p>
        <button className="taste-show" onClick={onShowCentre}>
          <Crosshair size={13} />
          Show on map
        </button>

        <div className="taste-section">
          <div className="section-title">
            <span>YOUR PICKS · {picks.length}</span>
          </div>
          <p className="taste-hint">
            <Heart size={10} fill="currentColor" /> marks an all-time favourite: it counts twice
            (up to {MAX_TOP}).
          </p>
          <div className="taste-picks">
            {picks.map((band) => {
              const isTop = top.has(band.id)
              return (
                <span key={band.id} className={`taste-pick ${isTop ? 'is-top' : ''}`}>
                  <button className="taste-pick-open" onClick={() => onOpenArtist(band)}>
                    <span
                      className="neighbor-signal"
                      style={{ backgroundColor: rgb(familyOf(band.f).color) }}
                    />
                    <span className="taste-pick-name">{band.name}</span>
                  </button>
                  <button
                    className="taste-top"
                    aria-pressed={isTop}
                    disabled={!isTop && topFull}
                    aria-label={`${isTop ? 'Unmark' : 'Mark'} ${band.name} as an all-time favourite`}
                    title={
                      isTop
                        ? 'All-time favourite (counts twice)'
                        : topFull
                          ? `You already have ${MAX_TOP} all-time favourites`
                          : 'Mark as an all-time favourite'
                    }
                    onClick={() => onToggleTop(band.id)}
                  >
                    <Heart size={12} fill={isTop ? 'currentColor' : 'none'} />
                  </button>
                </span>
              )
            })}
          </div>
        </div>

        <div className="taste-section">
          <div className="section-title">
            <span>NEAR YOUR CENTRE</span>
          </div>
          <div className="taste-switches" role="group" aria-label="Filter nearby artists">
            <button
              className={`taste-switch ${filters.underground ? 'active' : ''}`}
              aria-pressed={filters.underground}
              onClick={() => onFilters({ ...filters, underground: !filters.underground })}
            >
              Underground only
            </button>
            <button
              className={`taste-switch ${filters.active ? 'active' : ''}`}
              aria-pressed={filters.active}
              onClick={() => onFilters({ ...filters, active: !filters.active })}
            >
              Still active
            </button>
          </div>
          <div className="neighbor-list">
            {nearby.map((band, index) => (
              <div className="taste-near-row" key={band.id}>
                <button className="neighbor-row" onClick={() => onOpenArtist(band)}>
                  <span className={`neighbor-rank rank-${index + 1}`}>
                    {String(index + 1).padStart(2, '0')}
                  </span>
                  <span
                    className="neighbor-signal"
                    style={{ backgroundColor: rgb(familyOf(band.f).color) }}
                  />
                  <span className="neighbor-copy">
                    <strong>{band.name}</strong>
                    <span>{band.g}</span>
                  </span>
                  <span className="neighbor-tier">
                    {popularityTier(band.fp, familyOf(band.f).label).label}
                  </span>
                  <ArrowUpRight size={14} className="neighbor-arrow" />
                </button>
                <button
                  className="taste-add"
                  aria-label={`Add ${band.name} to your picks`}
                  title="Add to your picks (stars the artist)"
                  onClick={() => onAddPick(band.id)}
                >
                  <Star size={13} />
                </button>
              </div>
            ))}
          </div>
        </div>
      </>
    )
  }

  return (
    <aside className={`taste-panel ${isMobile ? 'is-sheet' : ''}`} aria-label="Your taste centre">
      <div className="taste-header">
        <span className="taste-mark">
          <Crosshair size={15} />
        </span>
        <h2>Your taste centre</h2>
        <button className="panel-close" aria-label="Close taste centre" onClick={onClose}>
          <X size={17} />
        </button>
      </div>
      <div className="taste-body">
        {error && (
          <p className="fav-error taste-error" role="status">
            {error}
          </p>
        )}
        {body}
      </div>
    </aside>
  )
}
