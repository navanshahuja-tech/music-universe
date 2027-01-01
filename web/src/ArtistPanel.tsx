import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUpRight, Link as LinkIcon, Star, X } from 'lucide-react'
import { ArtistRow } from './ArtistRow'
import { familyOf, rgb } from './genres'
import type { MapPoint } from './mapLayers'
import { popularityTier } from './popularity'
import { countryFlag, countryName } from './places'
import { LivePanel } from './LivePanel'
import { MusicControlBar, TopPreviews } from './MusicPlayer'
import { soundTags } from './lib/musicDna'
import { track } from './lib/track'
import type { Favourites } from './lib/useFavourites'
import type { LiveState } from './lib/useLiveData'
import type { PreviewPlayer } from './lib/usePreviewPlayer'
import { useSheetDrag } from './lib/useSheetDrag'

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

/** Tags shown before "+N more". */
const MAX_TAGS = 5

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
  /** Origins is showing and this artist isn't on it (no known home city). */
  offOrigins: boolean
  onShowOnEchoes: () => void
  /** Loads the artist's details again after an error. */
  onRetry: () => void
  onOpenArtist: (band: MapPoint) => void
}

/** The bio, cut to three lines until "More" is pressed. */
function Bio({ bio }: { bio: ArtistBio }) {
  const textRef = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)
  // Only offer "More" when the three lines hide something; the width decides, and on phones
  // the text has no size until the sheet is pulled up.
  useLayoutEffect(() => {
    const element = textRef.current
    if (!element || open) return
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [open, bio.text])
  return (
    <>
      <div className="artist-bio-body">
        <p ref={textRef} className={`artist-bio-text ${open ? '' : 'is-short'}`}>
          {bio.text}
        </p>
        {bio.thumbnail && <img className="artist-bio-thumb" src={bio.thumbnail} alt="" loading="lazy" />}
      </div>
      {(cut || bio.url) && (
        <div className="artist-bio-source">
          {cut && (
            <button aria-expanded={open} onClick={() => setOpen((current) => !current)}>
              {open ? 'Less' : 'More'}
            </button>
          )}
          {bio.url && (
            <a href={bio.url} target="_blank" rel="noopener noreferrer">
              Wikipedia
              <ArrowUpRight size={12} />
            </a>
          )}
        </div>
      )}
    </>
  )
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
  offOrigins,
  onShowOnEchoes,
  onRetry,
  onOpenArtist,
}: ArtistPanelProps) {
  // Phones: the sheet follows the finger (anywhere outside the scrolling content).
  const sheet = useSheetDrag({
    panelRef,
    enabled: isMobile && band !== null,
    expanded,
    setExpanded,
    onClose,
  })
  // The artist whose full tag list was opened.
  const [allTagsFor, setAllTagsFor] = useState<string | null>(null)
  const tags = metadata ? soundTags(metadata.tags, metadata.name) : []
  const shownTags = allTagsFor === band?.id ? tags : tags.slice(0, MAX_TAGS)
  const country = band?.c
  let year: string | null = null
  if (band?.t === 'p') year = metadata?.begin_year ? `Born ${metadata.begin_year}` : null
  else if (band?.b && !band.e) year = `Formed ${band.b}`
  return (
    <aside
      ref={panelRef}
      className={`detail-panel ${band ? 'visible' : ''} ${
        isMobile && !expanded ? 'is-peek' : ''
      }`}
      {...(isMobile ? sheet.handlers : {})}
    >
      {isMobile && band && (
        <button
          className="sheet-handle-zone detail-handle"
          onClick={sheet.toggle}
          aria-label={expanded ? 'Collapse artist panel' : 'Expand artist panel'}
        >
          <span className="sheet-handle" />
        </button>
      )}
      {band && (
        <>
          <div className="panel-topline">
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
              {/* The separators end a line rather than start one when this wraps. */}
              <p className="artist-facts">
                <span className="artist-genre">
                  <span
                    className="genre-dot"
                    style={{
                      backgroundColor: rgb(familyOf(band.f).color),
                    }}
                  />
                  {band.g}
                </span>
                {country && (
                  <>
                    {' · '}
                    <span>
                      {countryFlag(country) && <span aria-hidden="true">{countryFlag(country)} </span>}
                      {countryName(country)}
                    </span>
                  </>
                )}
                {year && (
                  <>
                    {' · '}
                    <span>{year}</span>
                  </>
                )}
              </p>
              {favourites.error && (
                <div className="fav-error" role="status">
                  {favourites.error}{' '}
                  {!favourites.loaded && (
                    <button className="text-retry" onClick={favourites.retry}>
                      Try again
                    </button>
                  )}
                </div>
              )}
              {offOrigins && (
                <div className="off-origins" role="status">
                  Home city unknown, so not on Origins.{' '}
                  <button onClick={onShowOnEchoes}>See on Echoes</button>
                </div>
              )}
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
                <Bio key={band.id} bio={bio} />
              ) : (
                <div className="artist-bio-skeleton" role="status" aria-label="Loading bio">
                  <span />
                  <span />
                  <span />
                </div>
              )}
            </div>
          )}
          {error && (
            <div className="no-results" role="alert">
              {error}{' '}
              <button className="text-retry" onClick={onRetry}>
                Try again
              </button>
            </div>
          )}

          {tags.length > 0 && (
            <>
          <div className="detail-section">
            <div className="section-title">
              <span>MUSIC DNA</span>
            </div>
            <div className="tag-list">
              {shownTags.map((tag, index) => (
                <span
                  className={`tag-pill ${index === 0 ? 'primary-tag' : ''}`}
                  key={`${index}-${tag}`}
                >
                  {tag}
                </span>
              ))}
              {tags.length > shownTags.length && (
                <button className="tag-pill tag-more" onClick={() => setAllTagsFor(band.id)}>
                  +{tags.length - shownTags.length} more
                </button>
              )}
            </div>
          </div>
            </>
          )}

          <TopPreviews player={player} bandName={band.name} bandId={band.id} />

          <div className="neighbor-section">
            <div className="section-title neighbor-title">
              <span>SIMILAR ARTISTS</span>
            </div>
            <div className="neighbor-list" aria-busy={loading}>
              {similar.map((band, index) => (
                <ArtistRow
                  key={band.id}
                  band={band}
                  detail={`${band.g} · ${popularityTier(band.fp, familyOf(band.f).label).label}`}
                  onOpen={() => {
                    track('similar_clicked', band.id, { rank: index + 1 })
                    onOpenArtist(band)
                  }}
                />
              ))}
            </div>
          </div>
          </>
          )}

          <a
            className="musicbrainz-link"
            href={`https://musicbrainz.org/artist/${encodeURIComponent(band.id)}`}
            target="_blank"
            rel="noreferrer"
          >
            See on MusicBrainz
            <ArrowUpRight size={12} />
          </a>
          </div>
          <MusicControlBar player={player} bandName={band.name} />
        </>
      )}
    </aside>
  )
}
