import { ArrowUpRight, Crosshair, Heart, Link as LinkIcon, Star, X } from 'lucide-react'
import { familyOf, rgb } from './genres'
import type { MapPoint } from './mapLayers'
import { popularityTier } from './popularity'
import { MAX_TOP, MIN_PICKS, SPREAD_STEPS, type HomeGenre, type NearFilters } from './lib/taste'

type TastePanelProps = {
  isMobile: boolean
  onClose: () => void
  /** 'shared': a taste centre from someone's `?taste=` link, read-only. */
  mode: 'own' | 'shared'
  /** Shared mode: how many artists the link names (some may not be on the map). */
  sharedCount: number
  /** Shared mode: switch to the visitor's own taste centre. */
  onOpenOwn: () => void
  /** Sign-in is configured (Supabase available). */
  authAvailable: boolean
  authLoading: boolean
  signedIn: boolean
  onSignIn: () => void
  /** The signed-in user's favourites have loaded. */
  loaded: boolean
  /** A failed save or load of the favourites, if any. */
  error: string
  /** Picks that are on the map, by name. */
  picks: MapPoint[]
  top: ReadonlySet<string>
  onToggleTop: (bandId: string) => void
  /** One per centre (T2); empty below MIN_PICKS. */
  centres: Array<{ home: HomeGenre | null; count: number }>
  activeCentre: number
  onChooseCentre: (index: number) => void
  /** Index into SPREAD_STEPS (T4). */
  spread: number | null
  nearby: MapPoint[]
  filters: NearFilters
  onFilters: (filters: NearFilters) => void
  /** T6: similar artists in other genre families, with the pick they come from. */
  stretch: Array<{ band: MapPoint; via: string }>
  onAddPick: (bandId: string) => void
  onOpenArtist: (band: MapPoint) => void
  onShowCentre: () => void
  onShare: () => void
  shareNote: string | null
}

function ArtistRow({
  band,
  index,
  detail,
  onOpen,
  onAdd,
}: {
  band: MapPoint
  index?: number
  detail: string
  onOpen: () => void
  onAdd?: () => void
}) {
  return (
    <div className="taste-near-row">
      <button className="neighbor-row" onClick={onOpen}>
        {index !== undefined && (
          <span className={`neighbor-rank rank-${index + 1}`}>{String(index + 1).padStart(2, '0')}</span>
        )}
        <span className="neighbor-signal" style={{ backgroundColor: rgb(familyOf(band.f).color) }} />
        <span className="neighbor-copy">
          <strong>{band.name}</strong>
          <span>{detail}</span>
        </span>
        <span className="neighbor-tier">{popularityTier(band.fp, familyOf(band.f).label).label}</span>
        <ArrowUpRight size={14} className="neighbor-arrow" />
      </button>
      {onAdd && (
        <button
          className="taste-add"
          aria-label={`Add ${band.name} to your picks`}
          title="Add to your picks (stars the artist)"
          onClick={onAdd}
        >
          <Star size={13} />
        </button>
      )}
    </div>
  )
}

function homeLine(home: HomeGenre, own: boolean, several: boolean) {
  const subject = several ? 'This centre sits' : own ? 'Your centre sits' : 'Their centre sits'
  return (
    <>
      {subject} in <b>{familyOf(home.main).label}</b>
      {home.edge && (
        <>
          , on the edge of <b>{familyOf(home.edge).label}</b>
        </>
      )}
      .
    </>
  )
}

/** "Find my taste centre" (PRD Release 3): built from the signed-in user's favourites. */
export function TastePanel({
  isMobile,
  onClose,
  mode,
  sharedCount,
  onOpenOwn,
  authAvailable,
  authLoading,
  signedIn,
  onSignIn,
  loaded,
  error,
  picks,
  top,
  onToggleTop,
  centres,
  activeCentre,
  onChooseCentre,
  spread,
  nearby,
  filters,
  onFilters,
  stretch,
  onAddPick,
  onOpenArtist,
  onShowCentre,
  onShare,
  shareNote,
}: TastePanelProps) {
  const own = mode === 'own'
  const hasCentre = centres.length > 0
  const topFull = top.size >= MAX_TOP
  const active = centres[activeCentre]
  const nameOf = (id: string) => picks.find((band) => band.id === id)?.name ?? ''

  let body
  if (!own && !hasCentre) {
    body = (
      <>
        <p className="taste-text">
          {sharedCount
            ? `Only ${picks.length} of the ${sharedCount} artists in this link are on the map, too few for a taste centre.`
            : 'This taste link has no artists in it.'}
        </p>
        <button className="taste-show" onClick={onOpenOwn}>
          <Crosshair size={13} />
          Find your own taste centre
        </button>
      </>
    )
  } else if (own && !authAvailable) {
    body = <p className="taste-text">The taste centre needs sign-in, which isn’t available right now.</p>
  } else if (own && (authLoading || (signedIn && !loaded))) {
    body = (
      <p className="taste-text" role="status">
        Loading your favourites…
      </p>
    )
  } else if (own && !signedIn) {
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
    const several = centres.length > 1
    body = (
      <>
        {!own && (
          <p className="taste-text taste-shared-note">
            Someone shared their taste centre with you, built from {picks.length} artists they love.
          </p>
        )}
        {several && (
          <>
            <p className="taste-text">
              {own ? 'Your' : 'Their'} picks form {centres.length} separate groups, so there’s a
              centre for each.
            </p>
            <div className="taste-centres" role="tablist" aria-label="Taste centres">
              {centres.map((centre, index) => (
                <button
                  key={index}
                  role="tab"
                  aria-selected={index === activeCentre}
                  className={`taste-centre-chip ${index === activeCentre ? 'active' : ''}`}
                  onClick={() => onChooseCentre(index)}
                >
                  <span
                    className="neighbor-signal"
                    style={{ backgroundColor: rgb(familyOf(centre.home?.main).color) }}
                  />
                  {centre.home ? familyOf(centre.home.main).label : 'Centre'}
                  <span className="taste-centre-count">{centre.count}</span>
                </button>
              ))}
            </div>
          </>
        )}
        {active?.home && <p className="taste-home">{homeLine(active.home, own, several)}</p>}
        <div className="taste-actions">
          <button className="taste-show" onClick={onShowCentre}>
            <Crosshair size={13} />
            Show on map
          </button>
          {own ? (
            <button className="taste-show taste-share" onClick={onShare}>
              <LinkIcon size={13} />
              Share
            </button>
          ) : (
            <button className="taste-show taste-share" onClick={onOpenOwn}>
              Find your own
            </button>
          )}
          {shareNote && (
            <span className="share-note" role="status">
              {shareNote}
            </span>
          )}
        </div>

        {spread !== null && (
          <div className="taste-spread" aria-label={`Taste spread: ${SPREAD_STEPS[spread]}`}>
            <span className="taste-spread-label">
              Taste spread <b>{SPREAD_STEPS[spread]}</b>
            </span>
            <span className="taste-spread-scale" aria-hidden="true">
              {SPREAD_STEPS.map((step, index) => (
                <i key={step} className={index <= spread ? 'on' : ''} />
              ))}
            </span>
            <span className="taste-spread-ends" aria-hidden="true">
              <span>Focused</span>
              <span>Explorer</span>
            </span>
          </div>
        )}

        <div className="taste-section">
          <div className="section-title">
            <span>
              {own ? 'YOUR' : 'THEIR'} PICKS · {picks.length}
            </span>
          </div>
          {own && (
            <p className="taste-hint">
              <Heart size={10} fill="currentColor" /> marks an all-time favourite: it counts twice
              (up to {MAX_TOP}).
            </p>
          )}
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
                  {own ? (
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
                  ) : (
                    isTop && (
                      <span className="taste-top" aria-label="All-time favourite" title="All-time favourite">
                        <Heart size={12} fill="currentColor" />
                      </span>
                    )
                  )}
                </span>
              )
            })}
          </div>
        </div>

        <div className="taste-section">
          <div className="section-title">
            <span>NEAR {several ? 'THIS' : own ? 'YOUR' : 'THEIR'} CENTRE</span>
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
              <ArtistRow
                key={band.id}
                band={band}
                index={index}
                detail={band.g}
                onOpen={() => onOpenArtist(band)}
                onAdd={own ? () => onAddPick(band.id) : undefined}
              />
            ))}
          </div>
        </div>

        {stretch.length > 0 && (
          <div className="taste-section taste-stretch">
            <div className="section-title">
              <span>STRETCH PICKS</span>
            </div>
            <p className="taste-hint">Similar to {own ? 'your' : 'their'} picks, from another genre.</p>
            <div className="neighbor-list">
              {stretch.map(({ band, via }) => (
                <ArtistRow
                  key={band.id}
                  band={band}
                  detail={`${band.g} · like ${nameOf(via)}`}
                  onOpen={() => onOpenArtist(band)}
                  onAdd={own ? () => onAddPick(band.id) : undefined}
                />
              ))}
            </div>
          </div>
        )}
      </>
    )
  }

  return (
    <aside
      className={`taste-panel ${isMobile ? 'is-sheet' : ''}`}
      aria-label={own ? 'Your taste centre' : 'A shared taste centre'}
    >
      <div className="taste-header">
        <span className="taste-mark">
          <Crosshair size={15} />
        </span>
        <h2>{own ? 'Your taste centre' : 'A shared taste centre'}</h2>
        <button className="panel-close" aria-label="Close taste centre" onClick={onClose}>
          <X size={17} />
        </button>
      </div>
      <div className="taste-body">
        {error && own && (
          <p className="fav-error taste-error" role="status">
            {error}
          </p>
        )}
        {body}
      </div>
    </aside>
  )
}
