import { useRef, type RefObject } from 'react'
import { ArrowUpRight, ExternalLink, Link as LinkIcon, Star, X } from 'lucide-react'
import { familyOf, rgb } from './genres'
import type { MapPoint } from './mapLayers'
import { popularityTier } from './popularity'
import { countryFlag, countryName } from './places'
import { LivePanel } from './LivePanel'
import { MusicControlBar, TopPreviews } from './MusicPlayer'
import { track } from './lib/track'
import type { Favourites } from './lib/useFavourites'
import type { LiveState } from './lib/useLiveData'
import type { PreviewPlayer } from './lib/usePreviewPlayer'

export type BandMetadata = {
  id: string
  name: string
  type: string
  country: string
  begin_year: number | null
  end_year: number | null
  ended: boolean
  primary_genre: string
  tags: string[]
  x: number
  y: number
  popularity: number
  /** Most similar artists by full tag-vector similarity (computed by the pipeline). */
  similar_ids: string[]
  wikidata_id: string | null
  /** English Wikipedia article title (build_wiki_links.py); null when there is none. */
  wiki_title: string | null
}

/** Short bio: the Wikipedia summary's first sentences, or a line built from MusicBrainz data. */
export type ArtistBio = {
  source: 'wiki' | 'fallback'
  text: string
  thumbnail: string | null
  url: string | null
}

export type PanelTab = 'overview' | 'live'

const MAX_TAGS = 24

type ArtistPanelProps = {
  /** The selected artist; null hides the panel. */
  band: MapPoint | null
  panelRef: RefObject<HTMLElement | null>
  scrollRef: RefObject<HTMLDivElement | null>
  isMobile: boolean
  /** Phones: the sheet is expanded rather than showing its "peek". */
  expanded: boolean
  setExpanded: (update: boolean | ((expanded: boolean) => boolean)) => void
  onClose: () => void
  authAvailable: boolean
  signedIn: boolean
  favourites: Favourites
  onToggleFavourite: (bandId: string) => void
  /** The band whose star asked a signed-out visitor to sign in, if any. */
  signInPrompt: string | null
  onDismissSignIn: () => void
  shareNote: { id: string; text: string } | null
  onShare: (band: MapPoint) => void
  /** Supabase metadata for `band` (null while it loads). */
  metadata: BandMetadata | null
  loading: boolean
  error: string
  /** Metadata has arrived, so a bio is (or will be) shown. */
  bioMetadata: BandMetadata | null
  bio: ArtistBio | null
  panelTab: PanelTab
  onTab: (tab: PanelTab) => void
  liveTotal: number | null
  live: { state: LiveState; retry: () => void }
  player: PreviewPlayer
  similar: MapPoint[]
  onOpenArtist: (band: MapPoint) => void
}

/** The artist panel: a side panel on desktop, a bottom sheet with a "peek" on phones. */
export function ArtistPanel({
  band,
  panelRef,
  scrollRef,
  isMobile,
  expanded,
  setExpanded,
  onClose,
  authAvailable,
  signedIn,
  favourites,
  onToggleFavourite,
  signInPrompt,
  onDismissSignIn,
  shareNote,
  onShare,
  metadata,
  loading,
  error,
  bioMetadata,
  bio,
  panelTab,
  onTab,
  liveTotal,
  live,
  player,
  similar,
  onOpenArtist,
}: ArtistPanelProps) {
  const dragRef = useRef<number | null>(null)
  return (
    <aside
      ref={panelRef}
      className={`detail-panel ${band ? 'visible' : ''} ${
        isMobile && !expanded ? 'is-peek' : ''
      }`}
    >
      {isMobile && band && (
        <button
          className="sheet-handle-zone detail-handle"
          onClick={() => setExpanded((expanded) => !expanded)}
          onPointerDown={(event) => {
            dragRef.current = event.clientY
          }}
          onPointerUp={(event) => {
            const start = dragRef.current
            dragRef.current = null
            if (start === null) return
            const dy = event.clientY - start
            if (dy > 60) {
              event.preventDefault()
              if (expanded) setExpanded(false)
              else onClose()
            } else if (dy < -40) {
              event.preventDefault()
              setExpanded(true)
            }
          }}
          aria-label={expanded ? 'Collapse artist panel' : 'Expand artist panel'}
        >
          <span className="sheet-handle" />
        </button>
      )}
      {band && (
        <>
          <div className="panel-topline">
            {favourites.error && (
              <span className="fav-error" role="status">
                {favourites.error}
              </span>
            )}
            <button
              className="panel-close"
              aria-label="Close artist details"
              onClick={onClose}
            >
              <X size={17} />
            </button>
          </div>
          <div className="detail-header">
          <div className="artist-identity">
            <div className="artist-copy">
              <div className="artist-name-row">
                <h2>{band.name}</h2>
                {authAvailable && (
                  <button
                    className={`fav-star ${favourites.ids.has(band.id) ? 'active' : ''}`}
                    aria-pressed={favourites.ids.has(band.id)}
                    aria-label={
                      favourites.ids.has(band.id)
                        ? 'Remove from favourites'
                        : 'Add to favourites'
                    }
                    title={
                      signedIn
                        ? favourites.ids.has(band.id)
                          ? 'Remove from favourites'
                          : 'Add to favourites'
                        : 'Sign in to save favourites'
                    }
                    onClick={() => onToggleFavourite(band.id)}
                  >
                    <Star
                      size={16}
                      fill={favourites.ids.has(band.id) ? 'currentColor' : 'none'}
                    />
                  </button>
                )}
                <button
                  className="share-link"
                  aria-label={`Copy a link to ${band.name}`}
                  title="Copy link to this artist"
                  onClick={() => void onShare(band)}
                >
                  <LinkIcon size={15} />
                </button>
                {shareNote?.id === band.id && (
                  <span className="share-note" role="status">
                    {shareNote.text}
                  </span>
                )}
              </div>
              {signInPrompt === band.id && !signedIn && (
                <div className="signin-prompt" role="dialog" aria-label="Sign in to save favourites">
                  <p>
                    Sign in with Google to save favourites. You’ll come straight back here
                    with {band.name} starred.
                  </p>
                  <p className="signin-prompt-note">
                    Google may show the sign-in as coming from supabase.co, the service
                    that stores your favourites.
                  </p>
                  <div className="signin-prompt-actions">
                    <button
                      className="signin-prompt-go"
                      onClick={() => {
                        onDismissSignIn()
                        favourites.toggle(band.id)
                      }}
                    >
                      Continue with Google
                    </button>
                    <button className="signin-prompt-later" onClick={() => onDismissSignIn()}>
                      Not now
                    </button>
                  </div>
                </div>
              )}
              <span className="artist-genre">
                <span
                  className="genre-dot"
                  style={{
                    backgroundColor: rgb(familyOf(band.f).color),
                  }}
                />
                {band.g}
              </span>
              {(() => {
                const country = band.c
                const year =
                  band.t === 'p'
                    ? metadata?.begin_year
                      ? `Born ${metadata.begin_year}`
                      : null
                    : band.b && !band.e
                      ? `Formed ${band.b}`
                      : null
                if (!country && !year) return null
                return (
                  <span className="artist-origin">
                    {country && (
                      <span>
                        {countryFlag(country) && (
                          <span className="artist-origin-flag" aria-hidden="true">
                            {countryFlag(country)}
                          </span>
                        )}
                        {countryName(country)}
                      </span>
                    )}
                    {country && year && <span className="artist-origin-dot">·</span>}
                    {year && <span>{year}</span>}
                  </span>
                )
              })()}
            </div>
          </div>

          <div className="panel-tabs" role="tablist" aria-label="Artist sections">
            <button
              role="tab"
              aria-selected={panelTab === 'overview'}
              className={`panel-tab ${panelTab === 'overview' ? 'active' : ''}`}
              onClick={() => onTab('overview')}
            >
              Overview
            </button>
            <button
              role="tab"
              aria-selected={panelTab === 'live'}
              className={`panel-tab ${panelTab === 'live' ? 'active' : ''}`}
              onClick={() => onTab('live')}
            >
              Live
              {liveTotal !== null && liveTotal > 0 && (
                <span className="panel-tab-badge">{liveTotal.toLocaleString()}</span>
              )}
            </button>
          </div>

          </div>

          <div className="detail-scroll" ref={scrollRef}>
          {panelTab === 'live' ? (
            <LivePanel
              key={band.id}
              bandName={band.name}
              state={live.state}
              onRetry={live.retry}
              player={player}
            />
          ) : (
          <>
          {(loading || bioMetadata) && (
            <div className="artist-bio" aria-busy={!bio}>
              {bio ? (
                <>
                  <p className="artist-bio-text">
                    {bio.thumbnail && (
                      <img className="artist-bio-thumb" src={bio.thumbnail} alt="" loading="lazy" />
                    )}
                    {bio.text}
                  </p>
                  {bio.url && (
                    <div className="artist-bio-source">
                      <a href={bio.url} target="_blank" rel="noopener noreferrer">
                        Read more on Wikipedia
                        <ArrowUpRight size={11} />
                      </a>
                    </div>
                  )}
                </>
              ) : (
                <div className="artist-bio-skeleton" role="status" aria-label="Loading bio">
                  <span />
                  <span />
                </div>
              )}
            </div>
          )}
          {error && (
            <div className="no-results" role="alert">{error}</div>
          )}

          {metadata && (
            <>
          <div className="detail-section">
            <div className="section-title">
              <span>MUSIC DNA</span>
            </div>
            <div className="tag-list">
              {metadata.tags.slice(0, MAX_TAGS).map((tag, index) => (
                <span
                  className={`tag-pill ${index === 0 ? 'primary-tag' : ''}`}
                  key={`${index}-${tag}`}
                >
                  {index === 0 && <span className="tag-spark">✳</span>}
                  {tag}
                </span>
              ))}
              {metadata.tags.length > MAX_TAGS && (
                <span className="tag-pill">+{metadata.tags.length - MAX_TAGS} more</span>
              )}
            </div>
          </div>
            </>
          )}

          <TopPreviews player={player} bandName={band.name} />

          <div className="neighbor-section">
            <div className="section-title neighbor-title">
              <span>SIMILAR ARTISTS</span>
            </div>
            <div className="neighbor-list">
              {similar.map((band, index) => {
                const color = familyOf(band.f).color
                return (
                  <button
                    className="neighbor-row"
                    key={band.id}
                    onClick={() => {
                      track('similar_clicked', band.id, { rank: index + 1 })
                      onOpenArtist(band)
                    }}
                  >
                    <span className={`neighbor-rank rank-${index + 1}`}>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span
                      className="neighbor-signal"
                      style={{ backgroundColor: `rgb(${color.join(',')})` }}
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
                )
              })}
            </div>
          </div>
          </>
          )}

          <a
            className="lastfm-link"
            href={`https://musicbrainz.org/artist/${encodeURIComponent(band.id)}`}
            target="_blank"
            rel="noreferrer"
          >
            <span className="lastfm-icon">mb</span>
            <span>Explore on MusicBrainz</span>
            <ExternalLink size={14} />
          </a>
          </div>
          <MusicControlBar player={player} bandName={band.name} />
        </>
      )}
    </aside>
  )
}
