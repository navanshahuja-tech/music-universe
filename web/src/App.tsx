import { type CSSProperties, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { OrthographicView } from '@deck.gl/core'
import { supabase } from './lib/supabase'
import { useAuth } from './lib/useAuth'
import { useFavourites } from './lib/useFavourites'
import { useWikiBio } from './lib/useWikiBio'
import { fallbackLine, firstSentences } from './lib/bio'
import { track } from './lib/track'
import { cachedLiveTotal, useLiveData } from './lib/useLiveData'
import { ArtistPanel, type BandMetadata, type PanelTab } from './ArtistPanel'
import { TastePanel } from './TastePanel'
import { decodeTaste, encodeTaste, type NearFilters } from './lib/taste'
import { useTaste } from './lib/useTaste'
import {
  ArrowDownRight,
  ArrowUpRight,
  AudioLines,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Crosshair,
  ExternalLink,
  Info,
  Search,
  SlidersHorizontal,
  Ticket,
  Star,
  LogIn,
  LogOut,
  UserRound,
  X,
} from 'lucide-react'
import type { OrthographicViewState } from '@deck.gl/core'
import { AboutPanel } from './AboutPanel'
import { WelcomePanel } from './WelcomePanel'
import { dataSize, dataUrl } from './dataUrl'
import { usePreviewPlayer } from './lib/usePreviewPlayer'
import { isMobileViewport, useIsMobile } from './lib/useIsMobile'
import { MobileFilterSheet, type FilterTab } from './MobileFilterSheet'
import { besideBox, LabelGrid, type PlacedLabels } from './lib/labelGrid'
import { labelTextWidth } from './lib/labelWidth'
import { formatUpdated, loadFestivals, type Festival } from './festivals'
import { baseDotRadius, createMapLayers, dotRadiusAt, dotRadiusPixels, type MapPoint, type TasteMarker } from './mapLayers'
import { fetchJsonWithProgress } from './lib/fetchWithProgress'
import { takeReturn } from './lib/returnTo'
import { artistPath, loadArtistSlugs, slugFromPath, type ArtistSlugs } from './lib/artistSlugs'
import { isRepeatLoad, startVisit } from './lib/visit'
import { lazySearcher, matchRange, type Aliases, type SearchResult } from './lib/search'
import { useLabelCharacters } from './lib/useLabelCharacters'
import { touchedRecently } from './lib/recentTouch'
import { useDeckRecovery } from './lib/useDeckRecovery'
import { useHeldWhileMoving } from './lib/useHeldWhileMoving'
import { useLabelFades } from './lib/labelFades'
import { useDoubleTapDragZoom } from './lib/useDoubleTapDragZoom'
import {
  angleBetween,
  MORPH_DURATION_MS,
  morphDelay,
  morphedPosition,
  parseWorldPositions,
  type GlobeKind,
  type WorldBase,
} from './lib/worldGlobe'
import { longitudeUnwrapper, starOffsets, starTiles } from './lib/starfield'
import { morphProgress } from './lib/artistPointsLayer'
import {
  ERAS,
  eraIndex,
  FAME_TIERS,
  fameTierIndex,
  popularityTier,
  rankPopularity,
  UNKNOWN_ERA,
  type RawMapPoint,
} from './popularity'
import { StagePanel } from './StagePanel'
import { ExplorePanel } from './ExplorePanel'
import { artistTypeOf, countryName, regionOf, UNKNOWN_REGION } from './places'
import {
  angularDistance,
  centroid,
  deckGlobeDirection,
  offsetGlobeCenter,
  deckZoom,
  effectiveZoom,
  globeAltitude,
  GLOBE_FOCUS_ZOOM,
  GLOBE_MAX_ZOOM,
  GLOBE_VIEW,
  GLOBE_VIEW_NORTH_UP,
  northAngle,
  globeFitZoom,
  globeLimbRadius,
  labelMemory,
  stopGlobeGlides,
  makeGlobeProjector,
  pixelsPerRadian,
  orderedLabelTraits,
  placeGlobeLabels,
  fameLiftMeters,
  fameLiftScale,
  sizeZoomForGlobe,
  unitVector,
  type GlobeState,
} from './globe'
import {
  familyOf,
  filterKey,
  GENRE_FAMILIES,
  matchesFilter,
  OTHER_FAMILY,
  rgb,
  type GenreFamily,
  type GenreFilter,
} from './genres'
import './App.css'


type HoveredBand = {
  band: MapPoint
  x: number
  y: number
}

type MapState = OrthographicViewState
type Rect = { left: number; top: number; right: number; bottom: number }

/**
 * The 3D "Fame height" switch in the top bar is hidden for now; set to true to bring it
 * back. Fame height stays on (its default) while the switch is hidden.
 */
const SHOW_FAME_HEIGHT_TOGGLE = false

/**
 * The map is shown as the globe only: the 2D/3D switch is hidden and `?view=2d` links
 * open the globe. The flat 2D map stays in the code; `?map=flat` (used by the e2e tests,
 * never written into links) still opens it. Set to true to bring the switch back.
 */
const SHOW_MAP_VIEW_TOGGLE = false

/** Floating UI that sits on top of the map; labels are never placed underneath it. */
const OVERLAY_SELECTOR =
  '.search-panel, .search-results, .genre-legend, .festival-panel, .stage-panel, .explore-panel, .clear-all-filters, .mobile-filter-bar, .globe-switch, .globe-compass, .filter-count, .detail-panel.visible, .taste-panel, .map-credit, .map-instructions'

const MAP_VIEW = new OrthographicView({
  id: 'music-map',
  controller: true,
  flipY: false,
})

const SEARCH_LIMIT = 8
const IS_APPLE = /Mac|iPhone|iPad/.test(navigator.platform)
const MAX_LABELS = 320
const INITIAL_ZOOM = -1.55
/** Zoom used when jumping to an artist: close enough that neighbours read as separate dots. */
const FOCUS_ZOOM = 6.3
const FLIGHT_DURATION_MS = 1100
/** The compass's turn back to north up, with the equator in the middle. */
const COMPASS_TURN_MS = 800
/** How far the glow round the globe reaches, as a multiple of its radius (App.css .globe-glow). */
const GLOW_REACH = 1.6
const smoothstep = (t: number) => t * t * (3 - 2 * t)
const NO_LABELS: PlacedLabels<MapPoint> = { labels: [], left: new Set() }
const NO_POSITIONS: ReadonlyMap<string, [number, number]> = new Map()
const bandId = (band: MapPoint) => band.id
/** How often globe labels are re-placed while the camera moves. */
const LABEL_HOLD_MS = 150
/** Bright "stars" on screen at the initial zoom; ×4 per zoom level (constant density). */
const STARS_AT_INITIAL_ZOOM = 2500

/** Approximate 12px label width (cached; see lib/labelWidth.ts). */
const estimateLabelWidth = labelTextWidth

const SUBGENRES_PER_FAMILY = 12
/** Similar artists listed in the panel and joined to the selection by map lines. */
const SIMILAR_SHOWN = 5

/** An artist name with the part that matched the search in bold. */
function HighlightedName({ name, query }: { name: string; query: string }) {
  const range = matchRange(name, query)
  if (!range) return <>{name}</>
  const [start, end] = range
  return (
    <>
      {name.slice(0, start)}
      <mark className="search-match">{name.slice(start, end)}</mark>
      {name.slice(end)}
    </>
  )
}

/** Genre, country and first year: tells artists with the same name apart. */
function searchDetail(result: SearchResult, band: MapPoint | undefined): string {
  // For a solo artist the year on the map is their birth, so it isn't shown as a start.
  const year = band?.b && band.t !== 'p' ? `since ${band.b}` : null
  return [result.primary_genre, band?.c ? countryName(band.c) : null, year].filter(Boolean).join(' · ')
}

type LegendFamilyProps = {
  family: GenreFamily
  count: number
  genres: Array<[string, number]>
  filter: GenreFilter
  expanded: boolean
  onToggleExpanded: () => void
  onSelect: (filter: GenreFilter) => void
}

function LegendFamily({
  family,
  count,
  genres,
  filter,
  expanded,
  onToggleExpanded,
  onSelect,
}: LegendFamilyProps) {
  const familyFilter: GenreFilter = { kind: 'family', value: family.id }
  return (
    <div className="legend-family">
      <div className="legend-family-row">
        <button
          className={`legend-expand ${expanded ? 'is-expanded' : ''}`}
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          aria-label={`${expanded ? 'Hide' : 'Show'} ${family.label} subgenres`}
        >
          <ChevronRight size={12} />
        </button>
        <button
          className={`legend-item ${filterKey(filter) === filterKey(familyFilter) ? 'active' : ''}`}
          onClick={() => onSelect(familyFilter)}
        >
          <span className="legend-swatch" style={{ backgroundColor: rgb(family.color) }} />
          <span className="legend-name">{family.label}</span>
          <span className="legend-count">{count.toLocaleString()}</span>
        </button>
      </div>
      {expanded && (
        <div className="legend-subgenres">
          {genres.map(([genre, genreCount]) => {
            const genreFilter: GenreFilter = { kind: 'genre', value: genre }
            return (
              <button
                key={genre}
                className={`legend-item legend-subgenre ${filterKey(filter) === filterKey(genreFilter) ? 'active' : ''}`}
                onClick={() => onSelect(genreFilter)}
              >
                <span
                  className="legend-swatch legend-swatch-small"
                  style={{ backgroundColor: rgb(family.color) }}
                />
                <span className="legend-name">{genre}</span>
                <span className="legend-count">{genreCount.toLocaleString()}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

type FestivalSectionProps = {
  festivals: Festival[]
  error: string
  filter: GenreFilter
  bandsById: Map<string, MapPoint>
  onToggle: (festival: Festival) => void
  onFlyTo: (band: MapPoint) => void
}

/** Festival picker in the legend: highlights the artists announced for a festival. */
function FestivalSection({
  festivals,
  error,
  filter,
  bandsById,
  onToggle,
  onFlyTo,
}: FestivalSectionProps) {
  const activeId = filter?.kind === 'festival' ? filter.value : null
  if (error) return <div className="festival-error">Festival lineups unavailable.</div>
  if (!festivals.length) return <div className="festival-error">Loading lineups…</div>

  return (
    <div className="festival-section">
      {festivals.map((festival) => {
        const active = festival.id === activeId
        const members = active
          ? festival.artists
              .map((id) => bandsById.get(id))
              .filter((band): band is MapPoint => band !== undefined)
              .sort((a, b) => b.p - a.p || a.name.localeCompare(b.name))
          : []
        return (
          <div key={festival.id} className={`festival ${active ? 'is-active' : ''}`}>
            <button
              className={`legend-item festival-item ${active ? 'active' : ''}`}
              aria-pressed={active}
              onClick={() => onToggle(festival)}
              title={`${festival.dates} · ${festival.location}`}
            >
              <span className="legend-swatch festival-swatch" />
              <span className="legend-name">{festival.name}</span>
              <span className="legend-count">{festival.artists.length}</span>
            </button>
            {active && (
              <div className="festival-card">
                <div className="festival-meta">
                  {festival.dates} · {festival.location}
                </div>
                <div className="festival-coverage">
                  <b>{festival.artists.length}</b> of {festival.announced} announced acts are on
                  the map
                </div>
                <div className="festival-bands">
                  {members.map((band) => (
                    <button
                      key={band.id}
                      className="festival-band"
                      onClick={() => onFlyTo(band)}
                      title={`${band.g} · fly to ${band.name}`}
                    >
                      <span
                        className="legend-swatch legend-swatch-small"
                        style={{ backgroundColor: rgb(familyOf(band.f).color) }}
                      />
                      <span className="legend-name">{band.name}</span>
                    </button>
                  ))}
                </div>
                {festival.unmatched.length > 0 && (
                  <details className="festival-unmatched">
                    <summary>{festival.unmatched.length} not on the map</summary>
                    <p>{festival.unmatched.join(', ')}</p>
                  </details>
                )}
                <a
                  className="festival-source"
                  href={festival.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Official line-up <ExternalLink size={10} /> · as of{' '}
                  {formatUpdated(festival.updated)}
                </a>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

const WELCOME_SEEN_KEY = 'mu-welcome-seen'

/** Storage can be unavailable (private mode, blocked cookies): then the intro just shows. */
/** A shared link opens an artist: `?artist=<MusicBrainz id>` or `/artist/<slug>`. */
function urlArtistId(): string | null {
  return new URLSearchParams(window.location.search).get('artist') ?? slugFromPath(window.location.pathname)
}

/** A shared taste centre link (`?taste=<id>,<id>,…`) is open. */
function urlHasTaste(): boolean {
  return new URLSearchParams(window.location.search).has('taste')
}

/**
 * The view the address asks for. The globe is the default. With the view switch hidden
 * only the test-only `map=flat` opens the flat map; otherwise `view=2d` does.
 */
function viewFromUrl(): '2d' | '3d' {
  const params = new URLSearchParams(window.location.search)
  const flat = SHOW_MAP_VIEW_TOGGLE ? params.get('view') === '2d' : params.get('map') === 'flat'
  return flat ? '2d' : '3d'
}

/** Back from Google: the address holds the sign-in result, which Supabase still has to read. */
function isSignInReturn(): boolean {
  const query = new URLSearchParams(window.location.search)
  const hash = new URLSearchParams(window.location.hash.slice(1))
  return [query, hash].some((params) => ['code', 'access_token', 'error'].some((key) => params.has(key)))
}

function hasSeenWelcome(): boolean {
  try {
    return window.localStorage.getItem(WELCOME_SEEN_KEY) === '1'
  } catch {
    return false
  }
}

/** About, the tutorial or the phone's filters are open: page shortcuts are off. */
function dialogOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])') !== null
}

/** Set before the taste centre's sign-in, so the panel opens again on the way back. */
const TASTE_RETURN_KEY = 'mu-taste-return'
/** The first taste centre in this browser has been counted (taste_centre_created). */
const TASTE_COUNTED_KEY = 'mu-taste-created'

function takeTasteReturn(): boolean {
  try {
    const back = window.sessionStorage.getItem(TASTE_RETURN_KEY) === '1'
    window.sessionStorage.removeItem(TASTE_RETURN_KEY)
    return back
  } catch {
    return false
  }
}

/** Screen area of the "You are here" marker (glow and label below it), kept free of labels. */
function tasteMarkerRect(x: number, y: number): Rect {
  return { left: x - 48, top: y - 28, right: x + 48, bottom: y + 46 }
}

function markWelcomeSeen(): void {
  try {
    window.localStorage.setItem(WELCOME_SEEN_KEY, '1')
  } catch {
    // Not remembered; the intro will show again next visit.
  }
}

type SphereFile = { version: number; count: number; first: string; last: string; lonLat: number[] }

async function fetchSphere(): Promise<SphereFile> {
  const response = await fetch(dataUrl('map_points_sphere.json'))
  if (!response.ok) throw new Error(`map_points_sphere.json: ${response.status}`)
  return response.json() as Promise<SphereFile>
}

/** Where Origins opens the first time, when no artist is selected: Europe and Africa. */
const ORIGINS_START = { longitude: 8, latitude: 28 }

function App() {
  const [bands, setBands] = useState<MapPoint[]>([])
  const [loading, setLoading] = useState(true)
  /** Share of the map file downloaded (0–1), or null when the size is unknown. */
  const [loadProgress, setLoadProgress] = useState<number | null>(0)
  const [loadError, setLoadError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  /** Result highlighted with the arrow keys (Enter opens it). */
  const [searchActive, setSearchActive] = useState(0)
  const [selectedBand, setSelectedBand] = useState<MapPoint | null>(null)
  const [selectedMetadata, setSelectedMetadata] = useState<BandMetadata | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [hoveredBand, setHoveredBand] = useState<HoveredBand | null>(null)
  const [rawGenreFilter, setGenreFilter] = useState<GenreFilter>(null)
  /** The genre a `?genre=` link opened: the globe turns to it, as it does for a festival. */
  const [linkedGenre, setLinkedGenre] = useState<string | null>(null)
  const auth = useAuth()
  const favourites = useFavourites(auth.user, auth.loading, auth.signIn)
  const [accountOpen, setAccountOpen] = useState(false)
  const accountWrapRef = useRef<HTMLDivElement>(null)
  // The account menu closes on a click or tap outside it, and on Escape.
  useEffect(() => {
    if (!accountOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!accountWrapRef.current?.contains(event.target as Node)) setAccountOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAccountOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [accountOpen])
  // The Favourites filter always uses the current set, so unstarring updates the map.
  // With no favourites (signed out, or none left) it falls back to all sounds.
  const genreFilter = useMemo<GenreFilter>(() => {
    if (rawGenreFilter?.kind !== 'favourites') return rawGenreFilter
    return favourites.ids.size ? { ...rawGenreFilter, ids: favourites.ids } : null
  }, [favourites.ids, rawGenreFilter])
  // Signed out, the star first explains the Google sign-in instead of leaving the site.
  const [signInPrompt, setSignInPrompt] = useState<string | null>(null)
  const toggleFavourite = (bandId: string) => {
    if (auth.available && !auth.user) {
      if (!auth.loading) setSignInPrompt(bandId)
      return
    }
    // Removing the last favourite also leaves the Favourites filter.
    if (favourites.ids.size === 1 && favourites.ids.has(bandId)) {
      setGenreFilter((current) => (current?.kind === 'favourites' ? null : current))
    }
    favourites.toggle(bandId)
  }
  // Taste centre (Release 3a): built from the signed-in user's favourites.
  const [tasteOpen, setTasteOpen] = useState(takeTasteReturn)
  const [nearFilters, setNearFilters] = useState<NearFilters>({ underground: false, active: false })
  /** A taste centre opened from a shared `?taste=` link (shown instead of the user's own). */
  const [sharedTaste, setSharedTaste] = useState<{ ids: string[] } | null>(null)
  /** Which centre's neighbours are listed, when the picks form separate groups. */
  const [tasteActive, setTasteActive] = useState(0)
  /** Fly the camera to all the picks or to one centre; a new nonce flies again. */
  const [tasteFocus, setTasteFocus] = useState<{ nonce: number; target: 'all' | number }>({
    nonce: 0,
    target: 'all',
  })
  const focusTaste = useCallback(
    (target: 'all' | number) => setTasteFocus((current) => ({ nonce: current.nonce + 1, target })),
    [],
  )
  const [festivals, setFestivals] = useState<Festival[]>([])
  const [festivalError, setFestivalError] = useState('')
  // Collapsed by default so the panel doesn't cover the map until it's wanted.
  const [festivalsOpen, setFestivalsOpen] = useState(false)
  // Phone layout (≤767 px): one Filters bottom sheet replaces the dock, and the artist
  // panel opens as a "peek" bottom sheet that can be expanded.
  const isMobile = useIsMobile()
  const [filterSheetOpen, setFilterSheetOpen] = useState(false)
  const [filterTab, setFilterTab] = useState<FilterTab>('genres')
  const [detailExpanded, setDetailExpanded] = useState(false)
  const activeFestival =
    genreFilter?.kind === 'festival'
      ? festivals.find((festival) => festival.id === genreFilter.value) ?? null
      : null
  // Fame & Era filters (indices into FAME_TIERS / ERAS) and Explore filters (place,
  // status, artist type); empty set = no constraint. All combine (AND) with each other
  // and with the genre/festival filter.
  const [fameFilter, setFameFilter] = useState<ReadonlySet<number>>(() => new Set())
  const [eraFilter, setEraFilter] = useState<ReadonlySet<number>>(() => new Set())
  const [stageOpen, setStageOpen] = useState(false)
  // Place entries are "r:<region id>" or "c:<country code>" (either may match).
  const [placeFilter, setPlaceFilter] = useState<ReadonlySet<string>>(() => new Set())
  const [statusFilter, setStatusFilter] = useState<ReadonlySet<string>>(() => new Set())
  const [typeFilter, setTypeFilter] = useState<ReadonlySet<string>>(() => new Set())
  const [exploreOpen, setExploreOpen] = useState(false)
  /**
   * Filter panels behave like an accordion: they are stacked in one column, so opening
   * one closes all the others and the column never overflows the screen.
   */
  const togglePanel = (panel: 'genres' | 'explore' | 'stage' | 'festivals') => {
    const isOpen = { genres: legendOpen, explore: exploreOpen, stage: stageOpen, festivals: festivalsOpen }
    const opening = !isOpen[panel]
    const setters = {
      genres: setLegendOpen,
      explore: setExploreOpen,
      stage: setStageOpen,
      festivals: setFestivalsOpen,
    }
    for (const other of ['genres', 'explore', 'stage', 'festivals'] as const) {
      setters[other](other === panel ? opening : false)
    }
  }
  const placeMatches = useCallback(
    (band: MapPoint) =>
      placeFilter.size === 0 ||
      placeFilter.has(`r:${band.rg}`) ||
      (band.c !== undefined && placeFilter.has(`c:${band.c}`)),
    [placeFilter],
  )
  const anyFilterActive =
    genreFilter !== null ||
    fameFilter.size > 0 ||
    eraFilter.size > 0 ||
    placeFilter.size > 0 ||
    statusFilter.size > 0 ||
    typeFilter.size > 0
  /** Artists passing every filter but the genre one, for the genre list's counts. */
  const passesOtherFilters = useCallback(
    (band: MapPoint) =>
      (fameFilter.size === 0 || fameFilter.has(band.ft)) &&
      (eraFilter.size === 0 || eraFilter.has(band.er)) &&
      placeMatches(band) &&
      (statusFilter.size === 0 || statusFilter.has(band.d ? 'ended' : 'active')) &&
      (typeFilter.size === 0 || typeFilter.has(band.ty)),
    [eraFilter, fameFilter, placeMatches, statusFilter, typeFilter],
  )
  const matchesAll = useCallback(
    (band: MapPoint) => matchesFilter(band, genreFilter) && passesOtherFilters(band),
    [genreFilter, passesOtherFilters],
  )
  /**
   * Live counts for every filter row. Each facet's counts respect all the *other*
   * active filters, so a row shows how many artists picking it would add.
   */
  const facetCounts = useMemo(() => {
    const fame = FAME_TIERS.map(() => 0)
    const era = ERAS.map(() => 0)
    const regions = new Map<string, number>()
    const countries = new Map<string, number>()
    const status = new Map<string, number>()
    const types = new Map<string, number>()
    const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1)
    for (const band of bands) {
      if (!matchesFilter(band, genreFilter)) continue
      const ok = {
        fame: fameFilter.size === 0 || fameFilter.has(band.ft),
        era: eraFilter.size === 0 || eraFilter.has(band.er),
        place: placeMatches(band),
        status: statusFilter.size === 0 || statusFilter.has(band.d ? 'ended' : 'active'),
        type: typeFilter.size === 0 || typeFilter.has(band.ty),
      }
      if (ok.era && ok.place && ok.status && ok.type) fame[band.ft] += 1
      if (ok.fame && ok.place && ok.status && ok.type) era[band.er] += 1
      if (ok.fame && ok.era && ok.status && ok.type) {
        bump(regions, band.rg)
        if (band.c) bump(countries, band.c)
      }
      if (ok.fame && ok.era && ok.place && ok.type) bump(status, band.d ? 'ended' : 'active')
      if (ok.fame && ok.era && ok.place && ok.status) bump(types, band.ty)
    }
    return { fame, era, regions, countries, status, types }
  }, [bands, eraFilter, fameFilter, genreFilter, placeMatches, statusFilter, typeFilter])
  const setKey = (set: ReadonlySet<string | number>) => [...set].sort().join(',')
  const matchKey = [
    filterKey(genreFilter),
    setKey(fameFilter),
    setKey(eraFilter),
    setKey(placeFilter),
    setKey(statusFilter),
    setKey(typeFilter),
  ].join('|')
  const activeFilterTabs = useMemo(() => {
    const tabs = new Set<FilterTab>()
    if (genreFilter && genreFilter.kind !== 'festival') tabs.add('genres')
    if (genreFilter?.kind === 'festival') tabs.add('festivals')
    if (placeFilter.size || statusFilter.size || typeFilter.size) tabs.add('explore')
    if (fameFilter.size || eraFilter.size) tabs.add('stage')
    return tabs
  }, [eraFilter, fameFilter, genreFilter, placeFilter, statusFilter, typeFilter])
  const matchCount = useMemo(
    () => (anyFilterActive ? bands.reduce((n, band) => n + (matchesAll(band) ? 1 : 0), 0) : bands.length),
    [anyFilterActive, bands, matchesAll],
  )
  const clearAllFilters = () => {
    setGenreFilter(null)
    setFameFilter(new Set())
    setEraFilter(new Set())
    setPlaceFilter(new Set())
    setStatusFilter(new Set())
    setTypeFilter(new Set())
  }
  const [expandedFamily, setExpandedFamily] = useState<string | null>(null)
  // Open on wide screens; collapsed on phones, where the dock stacks vertically.
  const [legendOpen, setLegendOpen] = useState(
    () => !isMobileViewport(),
  )
  const searchInputRef = useRef<HTMLInputElement>(null)
  const mapStageRef = useRef<HTMLElement>(null)
  const detailRequestRef = useRef(0)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  /** Map area left visible on phones: below the search bar, above the artist sheet. */
  const hasSelection = selectedBand !== null
  // Phone artist sheet "peek": only the header (name + genre) and the music bar show.
  // Its height is measured from the rendered panel; 240 px until the first measure.
  const detailPanelRef = useRef<HTMLElement>(null)
  const [peekHeight, setPeekHeight] = useState(0)
  const peekReserve = hasSelection ? peekHeight || 240 : 72
  const mobilePad = useCallback(
    () => ({ left: 16, right: 16, top: 76, bottom: peekReserve }),
    [peekReserve],
  )
  const [overlayRects, setOverlayRects] = useState<Rect[]>([])
  // 3D globe (the default) or 2D map, as the address asks from the very first render.
  // Each keeps its own camera.
  const [viewMode, setViewMode] = useState<'2d' | '3d'>(viewFromUrl)
  // The music-universe globe's positions (map_points_sphere.json).
  const [universePositions, setUniversePositions] = useState<Map<string, [number, number]> | null>(
    null,
  )
  // The world globe (lib/worldGlobe): artists with a city, around it, on a world map.
  // `globeKind` is the globe chosen; `morph` runs from 0 (universe) to 1 (world) while
  // the dots travel between them.
  const [globeKind, setGlobeKind] = useState<GlobeKind>('universe')
  const [worldPositions, setWorldPositions] = useState<Map<string, [number, number]> | null>(null)
  const [worldBase, setWorldBase] = useState<WorldBase | null>(null)
  const [worldLoading, setWorldLoading] = useState(false)
  const [worldError, setWorldError] = useState('')
  const [morph, setMorph] = useState(0)
  const [morphing, setMorphing] = useState(false)
  const morphRef = useRef(0)
  // The starry background, drawn once (lib/starfield).
  const stars = useMemo(() => starTiles(), [])
  // Longitude that runs on past the date line, so the sky never jumps there.
  const [skyLongitude] = useState(longitudeUnwrapper)
  const morphFrameRef = useRef<number | null>(null)
  // World globe rotation, toggled by the compass: north up (turns on its axis), or
  // free (rolls any way, two-finger twist turns it). The music universe is always free.
  const [northUp, setNorthUp] = useState(true)
  const worldNorthUp = globeKind === 'world' && northUp
  // Positions of the globe that is showing (labels, rings, focus, framing): the world
  // globe's once a morph to it has finished, else the music universe's.
  const globePositions =
    globeKind === 'world' && !morphing && worldPositions ? worldPositions : universePositions
  // Where the camera should go: the globe chosen, already while the dots travel to it.
  const targetPositions = globeKind === 'world' && worldPositions ? worldPositions : universePositions
  /** The selected artist has no known home city, so it isn't on Origins. */
  const offOrigins =
    globeKind === 'world' && worldPositions !== null && selectedBand !== null && !worldPositions.has(selectedBand.id)
  const [globeError, setGlobeError] = useState('')
  const sphereRequestRef = useRef<Promise<SphereFile> | null>(null)
  /** Bumped by "Try again" after the map or the globe couldn't be loaded. */
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [globeViewState, setGlobeViewState] = useState<GlobeState | null>(null)
  // 3D only: lift artists above the globe by fame (legends float, underground on it).
  const [fameHeight, setFameHeight] = useState(true)
  const [aboutOpen, setAboutOpen] = useState(false)
  const closeAbout = useCallback(() => setAboutOpen(false), [])
  // First-visit intro: shown until dismissed once (remembered in localStorage).
  // Shared artist links skip it for that visit, so the artist is visible straight away.
  const [welcomeOpen, setWelcomeOpen] = useState(() => !hasSeenWelcome() && !urlArtistId() && !urlHasTaste())
  /** A line shown to someone arriving by an artist link: what the site is, or that the artist is missing. */
  const [arrivalNote, setArrivalNote] = useState<'welcome' | 'missing' | null>(null)
  const dismissArrivalNote = useCallback(() => {
    setArrivalNote(null)
    markWelcomeSeen()
  }, [])
  const closeWelcome = useCallback(() => {
    setWelcomeOpen(false)
    markWelcomeSeen()
  }, [])
  const welcomeToAbout = useCallback(() => {
    setWelcomeOpen(false)
    markWelcomeSeen()
    setAboutOpen(true)
  }, [])
  const showGuide = useCallback(() => {
    setAboutOpen(false)
    setWelcomeOpen(true)
  }, [])
  const [viewState, setViewState] = useState<MapState>({
    target: [0, 0, 0],
    zoom: INITIAL_ZOOM,
    minZoom: -2.5,
    maxZoom: 11,
  })

  useEffect(() => {
    let active = true
    fetchJsonWithProgress<RawMapPoint[]>(dataUrl('map_points.json'), dataSize('map_points.json'), (fraction) => {
      if (active) setLoadProgress(fraction)
    })
      .then((data) => {
        if (!active) return
        const ranks = rankPopularity(data)
        setBands(
          data.map((point) => {
            const rank = ranks.get(point.id)
            const familyPercentile = rank?.familyPercentile ?? 0
            return {
              ...point,
              s: rank?.sizeScore ?? 0,
              fp: familyPercentile,
              ft: fameTierIndex(familyPercentile),
              er: eraIndex(point.b),
              rg: regionOf(point.c),
              ty: artistTypeOf(point.t),
            }
          }),
        )
      })
      .catch((error: unknown) => {
        if (active) {
          console.error(error)
          setLoadError('Check your connection and try again.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [loadAttempt])
  const retryLoad = () => {
    setLoadError('')
    setGlobeError('')
    if (!bands.length) {
      setLoadProgress(0)
      setLoading(true)
    }
    setLoadAttempt((n) => n + 1)
  }

  useEffect(() => {
    let active = true
    loadFestivals()
      .then((list) => {
        if (active) setFestivals(list)
      })
      .catch((error: unknown) => {
        if (active) setFestivalError(error instanceof Error ? error.message : 'failed')
      })
    return () => {
      active = false
    }
  }, [])

  // The globe's file is downloaded alongside the map, and used once the map is in.
  useEffect(() => {
    if (viewMode !== '3d' || universePositions) return
    const request = (sphereRequestRef.current ??= fetchSphere())
    if (!bands.length) {
      request.catch(() => {}) // reported below, once the map has loaded
      return
    }
    request
      .then((sphere) => {
        // Compact format: flat [lon, lat, …] in map_points.json order (same as `bands`).
        if (
          sphere.count !== bands.length ||
          bands[0]?.id !== sphere.first ||
          bands[bands.length - 1]?.id !== sphere.last ||
          sphere.lonLat.length !== bands.length * 2
        ) {
          throw new Error('map_points_sphere.json does not match map_points.json')
        }
        const positions = new Map<string, [number, number]>()
        bands.forEach((band, index) => {
          positions.set(band.id, [sphere.lonLat[index * 2], sphere.lonLat[index * 2 + 1]])
        })
        setUniversePositions(positions)
      })
      .catch((error: unknown) => {
        console.error(error)
        sphereRequestRef.current = null
        setGlobeError('Check your connection and try again.')
      })
  }, [bands, loadAttempt, universePositions, viewMode])

  // Anonymous visit and load-time events (see web/src/lib/visit.ts).
  useEffect(() => {
    const visit = startVisit()
    if (!visit) return
    const props: Record<string, string | number | boolean> = {
      returning: visit.returning,
      link: new URLSearchParams(window.location.search).has('artist'),
    }
    if (visit.days_since_last !== undefined) props.days_since_last = visit.days_since_last
    track('visit_started', undefined, props)
  }, [])
  /** The address (artist and view) has been applied; until then the view isn't final. */
  const [urlApplied, setUrlApplied] = useState(false)
  const mapReadyRef = useRef(false)
  const mapDrawn =
    urlApplied && !loading && !loadError && (viewMode === '2d' || globePositions !== null)
  useEffect(() => {
    if (!mapDrawn || mapReadyRef.current) return
    mapReadyRef.current = true
    // Time from the start of the page load until the first map is on screen.
    track('map_ready', undefined, { ms: Math.round(performance.now()), view: viewMode })
  }, [mapDrawn, viewMode])

  // Audio previews (iTunes): one shared <audio>, auto-play with a sticky pause.
  const player = usePreviewPlayer()
  const { loadBand: loadPreviews, stop: stopPreviews } = player

  const selectBand = useCallback(async (band: MapPoint) => {
    const requestId = ++detailRequestRef.current
    // Previews load in parallel with the Supabase metadata request below.
    void loadPreviews(band.name, band.id)
    setSelectedBand(band)
    setSelectedMetadata(null)
    setDetailLoading(true)
    setDetailError('')
    setSearchQuery(band.name)
    setSearchOpen(false)
    setHoveredBand(null)
    track('panel_opened', band.id)

    const client = supabase
    if (!client) {
      setDetailLoading(false)
      setDetailError('Artist details aren’t available right now.')
      return
    }

    try {
      const { data, error } = await client
        .from('bands')
        .select(
          'id, name, type, country, begin_year, end_year, ended, primary_genre, tags, x, y, popularity, similar_ids, wikidata_id, wiki_title',
        )
        .eq('id', band.id)
        .maybeSingle()

      if (requestId !== detailRequestRef.current) return
      if (error) throw error
      if (!data) {
        // New on the map: its details arrive a little later (the monthly sync).
        setDetailLoading(false)
        return
      }
      setSelectedMetadata({
        ...data,
        tags: Array.isArray(data.tags) ? data.tags : [],
        similar_ids: Array.isArray(data.similar_ids) ? data.similar_ids : [],
      })
      setDetailLoading(false)
    } catch (error: unknown) {
      if (requestId !== detailRequestRef.current) return
      setDetailLoading(false)
      console.error(error)
      setDetailError('Couldn’t load this artist’s details.')
    }
  }, [loadPreviews])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !dialogOpen()) {
        event.preventDefault()
        searchInputRef.current?.focus()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  // The results close on a click or tap anywhere else, and when Tab leaves the search.
  const searchPanelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!searchOpen) return
    const onLeave = (event: Event) => {
      if (!searchPanelRef.current?.contains(event.target as Node)) setSearchOpen(false)
    }
    document.addEventListener('pointerdown', onLeave, true)
    document.addEventListener('focusin', onLeave)
    return () => {
      document.removeEventListener('pointerdown', onLeave, true)
      document.removeEventListener('focusin', onLeave)
    }
  }, [searchOpen])

  useEffect(() => {
    const element = mapStageRef.current
    if (!element) return
    const updateSize = () => {
      setStageSize({ width: element.clientWidth, height: element.clientHeight })
    }
    const observer = new ResizeObserver(updateSize)
    observer.observe(element)
    updateSize()
    return () => observer.disconnect()
  }, [])

  const bandsById = useMemo(() => new Map(bands.map((band) => [band.id, band])), [bands])
  const favouriteRings = useMemo(
    () => ({
      bands: [...favourites.ids].flatMap((id) => bandsById.get(id) ?? []),
    }),
    [bandsById, favourites.ids],
  )

  const ownTasteIds = useMemo(() => [...favourites.ids], [favourites.ids])
  const tasteView = useTaste({
    bands,
    bandsById,
    ids: sharedTaste?.ids ?? ownTasteIds,
    globePositions,
    filters: nearFilters,
    activeCentre: tasteActive,
    enabled: tasteOpen,
  })
  const tastePicks = tasteView.picks
  const tasteCentres = tasteView.centres
  const activeCentre = Math.min(tasteActive, Math.max(0, tasteCentres.length - 1))
  /** The map shows the markers and the picks' rings while the taste centre is open. */
  const tasteShown = tasteOpen && (sharedTaste !== null || auth.user !== null)
  /** Marker labels: "You are here", or one per centre named after its home genre. */
  const tasteLabels = useMemo(() => {
    const own = sharedTaste === null
    if (tasteCentres.length <= 1) return [own ? 'You are here' : 'Their centre']
    return tasteCentres.map(
      (centre) => `${own ? 'You' : 'Them'} · ${centre.home ? familyOf(centre.home.main).label : 'here'}`,
    )
  }, [sharedTaste, tasteCentres])

  const genreCounts = useMemo(() => {
    const families = new Map<string, number>()
    const genres = new Map<string, number>()
    let all = 0
    for (const band of bands) {
      if (!passesOtherFilters(band)) continue
      const id = familyOf(band.f).id
      all += 1
      families.set(id, (families.get(id) ?? 0) + 1)
      genres.set(`${id}|${band.g}`, (genres.get(`${id}|${band.g}`) ?? 0) + 1)
    }
    return { all, families, genres }
  }, [bands, passesOtherFilters])

  /** Families present in the data, largest first, each with its biggest subgenres. */
  const familyStats = useMemo(() => {
    const families = new Map<string, { count: number; genres: Map<string, number> }>()
    for (const band of bands) {
      const id = familyOf(band.f).id
      const entry = families.get(id) ?? { count: 0, genres: new Map<string, number>() }
      entry.count += 1
      entry.genres.set(band.g, (entry.genres.get(band.g) ?? 0) + 1)
      families.set(id, entry)
    }
    return [...GENRE_FAMILIES, OTHER_FAMILY]
      .filter((family) => families.has(family.id))
      .map((family) => {
        const entry = families.get(family.id)!
        return {
          family,
          count: entry.count,
          genres: [...entry.genres.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .slice(0, SUBGENRES_PER_FAMILY),
        }
      })
      .sort(
        (a, b) =>
          Number(a.family.id === 'other') - Number(b.family.id === 'other') ||
          b.count - a.count,
      )
  }, [bands])

  const resultToBand = useCallback(
    (result: SearchResult): MapPoint =>
      bandsById.get(result.id) ?? {
        id: result.id,
        name: result.name,
        x: result.x,
        y: result.y,
        g: result.primary_genre,
        f: OTHER_FAMILY.id,
        p: result.popularity,
        s: 0,
        fp: 0,
        ft: 4,
        er: UNKNOWN_ERA,
        rg: UNKNOWN_REGION,
        ty: 'other',
      },
    [bandsById],
  )

  /** Similar artists from Supabase (tag similarity); 2D map distance as a fallback. */
  const similarFromTags = useMemo(() => {
    if (!selectedMetadata || selectedMetadata.id !== selectedBand?.id) return []
    return selectedMetadata.similar_ids
      .map((id) => bandsById.get(id))
      .filter((band): band is MapPoint => band !== undefined)
      .slice(0, SIMILAR_SHOWN)
  }, [bandsById, selectedBand, selectedMetadata])

  const nearestNeighbors = useMemo(() => {
    if (!selectedBand) return []
    if (similarFromTags.length) return similarFromTags
    // The real list is on its way: don't show a stand-in that is replaced a moment later.
    if (detailLoading) return []
    return bands
      .filter((band) => band.id !== selectedBand.id)
      .map((band) => ({
        band,
        distance: Math.hypot(band.x - selectedBand.x, band.y - selectedBand.y),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, SIMILAR_SHOWN)
      .map((entry) => entry.band)
  }, [bands, detailLoading, selectedBand, similarFromTags])

  // Re-measure overlays when they can move or appear (panels animate in, so twice).
  const searchResultsOpen = searchOpen && searchQuery.trim() !== ''
  useEffect(() => {
    const stage = mapStageRef.current
    if (!stage) return
    const measure = () => {
      const origin = stage.getBoundingClientRect()
      const rects: Rect[] = []
      stage.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR).forEach((element) => {
        // Filter components embedded in the mobile filter sheet are not map overlays:
        // counting them would leave screen-sized "no label" zones after the sheet closes.
        if (element.closest('.filter-sheet')) return
        const rect = element.getBoundingClientRect()
        if (!rect.width || !rect.height) return
        rects.push({
          left: rect.left - origin.left,
          top: rect.top - origin.top,
          right: rect.right - origin.left,
          bottom: rect.bottom - origin.top,
        })
      })
      setOverlayRects(rects)
    }
    measure()
    const timeout = window.setTimeout(measure, 450)
    return () => window.clearTimeout(timeout)
  }, [
    stageSize,
    selectedBand,
    legendOpen,
    expandedFamily,
    festivalsOpen,
    genreFilter,
    stageOpen,
    exploreOpen,
    isMobile,
    detailExpanded,
    filterSheetOpen,
    fameFilter,
    eraFilter,
    placeFilter,
    statusFilter,
    typeFilter,
    searchResultsOpen,
    loading,
    tasteOpen,
  ])

  // Sorted once per dataset; reused by label placement and the static search fallback.
  // Ordered by size score (popularity within the genre), so each genre's legends
  // get labels and stay bright when zoomed out, not just globally popular artists.
  const bandsByPopularity = useMemo(
    () => [...bands].sort((a, b) => b.s - a.s || b.p - a.p || a.name.localeCompare(b.name)),
    [bands],
  )
  // Least popular first, so the big "legend" dots are drawn on top.
  const bandsDrawOrder = useMemo(() => [...bandsByPopularity].reverse(), [bandsByPopularity])
  // Search runs in the browser over the whole map on every keystroke (lib/search);
  // while the user keeps typing it only re-checks the previous letter's matches.
  // The index is built a few seconds after the map appears, or at the first letter if that is sooner.
  const [aliases, setAliases] = useState<Aliases>()
  const { search: searchArtists, warmUp } = useMemo(
    () => lazySearcher(bandsByPopularity, aliases),
    [aliases, bandsByPopularity],
  )
  // English spellings of names in other scripts. Search works without them.
  useEffect(() => {
    if (!bandsByPopularity.length) return
    const controller = new AbortController()
    fetch(dataUrl('map_aliases.json'), { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<Aliases>) : undefined))
      .then(setAliases)
      .catch(() => {})
    return () => controller.abort()
  }, [bandsByPopularity])
  useEffect(() => {
    if (!bandsByPopularity.length) return
    const timer = window.setTimeout(warmUp, 4000)
    return () => window.clearTimeout(timer)
  }, [bandsByPopularity, warmUp])

  const visibleLabels = useMemo((): PlacedLabels<MapPoint> => {
    if (!stageSize.width || !stageSize.height) return NO_LABELS
    const targetX = viewState.target?.[0] ?? 0
    const targetY = viewState.target?.[1] ?? 0
    const zoom = typeof viewState.zoom === 'number' ? viewState.zoom : INITIAL_ZOOM
    const scale = 2 ** zoom
    const grid = new LabelGrid(overlayRects)
    if (tasteShown) {
      // Keep artist names off the taste markers and their labels.
      for (const { centre } of tasteCentres) {
        grid.add(
          tasteMarkerRect(
            stageSize.width / 2 + (centre[0] - targetX) * scale,
            stageSize.height / 2 - (centre[1] - targetY) * scale,
          ),
        )
      }
    }
    const labels: MapPoint[] = []
    const left = new Set<string>()

    // The selection and its connected similar artists are placed first so they are
    // always labelled; then everything else by popularity.
    const priority = [
      ...(selectedBand ? [selectedBand, ...nearestNeighbors] : []),
      ...(tasteShown ? tastePicks : []),
    ]
    const priorityIds = new Set(priority.map((band) => band.id))
    const candidates = priority.length
      ? [...priority, ...bandsByPopularity.filter((band) => !priorityIds.has(band.id))]
      : bandsByPopularity
    for (const band of candidates) {
      if (labels.length >= MAX_LABELS) break
      if (!priorityIds.has(band.id) && !matchesAll(band)) continue
      const x = stageSize.width / 2 + (band.x - targetX) * scale
      const y = stageSize.height / 2 - (band.y - targetY) * scale
      if (x < 0 || y < 9 || x > stageSize.width || y > stageSize.height - 9) continue
      const width = Math.max(26, estimateLabelWidth(band.name))
      const slot = besideBox(grid, x, y, dotRadiusPixels(band, zoom) + 4, width, stageSize.width)
      if (!slot) continue
      grid.add(slot.box)
      labels.push(band)
      if (slot.onLeft) left.add(band.id)
    }
    return { labels, left }
  }, [
    bandsByPopularity,
    matchesAll,
    nearestNeighbors,
    overlayRects,
    selectedBand,
    stageSize,
    tasteCentres,
    tastePicks,
    tasteShown,
    viewState.target,
    viewState.zoom,
  ])

  // Deferred, so a fast typist never waits for the list; it catches up within a frame.
  const deferredQuery = useDeferredValue(searchQuery.trim())
  const displayedResults = useMemo(
    () => (deferredQuery ? searchArtists(deferredQuery, SEARCH_LIMIT) : []),
    [deferredQuery, searchArtists],
  )

  // Camera flights are animated here rather than with deck.gl view-state transitions,
  // which report the final zoom immediately and stall when React re-renders mid-flight.
  const flightRef = useRef<number | null>(null)
  // True while the user drags, pans, rotates or zooms the camera, and during its
  // inertia; hover picking and label placement back off meanwhile.
  const cameraMovingRef = useRef(false)
  const [cameraMoving, setCameraMoving] = useState(false)
  const noteCameraMoving = useCallback((moving: boolean) => {
    if (cameraMovingRef.current === moving) return
    cameraMovingRef.current = moving
    setCameraMoving(moving)
  }, [])
  const cancelFlight = useCallback(() => {
    if (flightRef.current !== null) cancelAnimationFrame(flightRef.current)
    flightRef.current = null
  }, [])
  useEffect(() => cancelFlight, [cancelFlight])

  // The globe's first camera: the whole globe, as soon as the stage has been measured.
  if (viewMode === '3d' && !globeViewState && stageSize.width && stageSize.height) {
    const wholeGlobe = globeFitZoom(Math.min(stageSize.width, stageSize.height))
    setGlobeViewState({
      longitude: 0,
      latitude: 0,
      zoom: wholeGlobe,
      minZoom: wholeGlobe - 1,
      maxZoom: GLOBE_MAX_ZOOM,
    })
  }

  const flyTo = useCallback(
    (x: number, y: number, zoom: number) => {
      cancelFlight()
      let from: { x: number; y: number; zoom: number } | null = null
      let start: number | null = null
      const step = (now: number) => {
        start ??= now
        const progress = Math.min(1, (now - start) / FLIGHT_DURATION_MS)
        const eased =
          progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2
        setViewState((current) => {
          from ??= {
            x: current.target?.[0] ?? 0,
            y: current.target?.[1] ?? 0,
            zoom: typeof current.zoom === 'number' ? current.zoom : INITIAL_ZOOM,
          }
          // deck.gl's orthographic controller also writes per-axis zoomX/zoomY, which
          // the viewport prefers over `zoom`; drop them so the flight's zoom applies.
          const { zoomX: _zoomX, zoomY: _zoomY, ...rest } = current as MapState & {
            zoomX?: number
            zoomY?: number
          }
          return {
            ...rest,
            target: [from.x + (x - from.x) * eased, from.y + (y - from.y) * eased, 0],
            zoom: from.zoom + (zoom - from.zoom) * eased,
          }
        })
        flightRef.current = progress < 1 ? requestAnimationFrame(step) : null
      }
      flightRef.current = requestAnimationFrame(step)
    },
    [cancelFlight],
  )

  /**
   * Globe camera flight: rotates along the shorter way round in longitude. `zoom` is
   * an effective (on-screen) zoom; it is interpolated as such and converted to deck.gl's
   * latitude-dependent zoom every frame. The current roll (bearing) is kept.
   */
  const flyToGlobe = useCallback(
    (longitude: number, latitude: number, zoom: number) => {
      cancelFlight()
      let from: { longitude: number; latitude: number; zoom: number } | null = null
      let start: number | null = null
      const step = (now: number) => {
        start ??= now
        const progress = Math.min(1, (now - start) / FLIGHT_DURATION_MS)
        const eased =
          progress < 0.5 ? 4 * progress ** 3 : 1 - (-2 * progress + 2) ** 3 / 2
        setGlobeViewState((current) => {
          if (!current) return current
          from ??= {
            longitude: current.longitude,
            latitude: current.latitude,
            zoom: effectiveZoom(current),
          }
          const deltaLongitude = ((((longitude - from.longitude) % 360) + 540) % 360) - 180
          const nextLongitude = from.longitude + deltaLongitude * eased
          const nextLatitude = from.latitude + (latitude - from.latitude) * eased
          return {
            ...current,
            longitude: ((((nextLongitude + 180) % 360) + 360) % 360) - 180,
            latitude: nextLatitude,
            zoom: deckZoom(from.zoom + (zoom - from.zoom) * eased, nextLatitude),
          }
        })
        flightRef.current = progress < 1 ? requestAnimationFrame(step) : null
      }
      flightRef.current = requestAnimationFrame(step)
    },
    [cancelFlight],
  )

  /**
   * Selecting an artist always centres it in the visible part of the map at a fixed
   * zoom (FOCUS_ZOOM / GLOBE_FOCUS_ZOOM), however far its similar artists are: their
   * lines simply run off-screen. "Visible part" = left of the artist panel on desktop,
   * between the search bar and the artist sheet on phones.
   */
  const [focusNonce, setFocusNonce] = useState(0)
  const flyToBand = useCallback(
    (band: MapPoint) => {
      void selectBand(band)
      setFocusNonce((nonce) => nonce + 1)
    },
    [selectBand],
  )

  // Measure the peek: the artist header (down to the origin line) plus the music bar,
  // with their real margins. Re-measured whenever either changes size (fonts, artwork,
  // a long title), so the bar is never clipped at the bottom of the sheet.
  const hasMusicBar = player.previews.length > 0
  useLayoutEffect(() => {
    const panel = detailPanelRef.current
    if (!isMobile || !panel || !selectedBand) return
    const identity = panel.querySelector<HTMLElement>('.artist-identity')
    if (!identity) return
    const bar = panel.querySelector<HTMLElement>('.music-bar')
    const px = (value: string) => Number.parseFloat(value) || 0
    const measure = () => {
      const panelStyle = getComputedStyle(panel)
      let height =
        identity.offsetTop + identity.offsetHeight + px(getComputedStyle(identity).marginBottom)
      if (bar) {
        const barStyle = getComputedStyle(bar)
        // The bar's negative bottom margin cancels the panel's bottom padding.
        height +=
          px(barStyle.marginTop) +
          bar.offsetHeight +
          px(barStyle.marginBottom) +
          px(panelStyle.paddingBottom)
      } else {
        height += px(panelStyle.paddingBottom)
      }
      height = Math.ceil(height) + 1 // +1: sub-pixel layouts must never clip the bar
      panel.style.setProperty('--peek-height', `${height}px`)
      setPeekHeight((current) => (current === height ? current : height))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(identity)
    if (bar) observer.observe(bar)
    return () => observer.disconnect()
  }, [hasMusicBar, isMobile, selectedBand])

  /** Pixel offset from the stage centre to the centre of the unobstructed map area. */
  const focusOffset = useCallback((): [number, number] => {
    if (!stageSize.width || !stageSize.height) return [0, 0]
    if (isMobile) {
      const top = mobilePad().top
      const bottom = stageSize.height - peekReserve
      return [0, (top + bottom) / 2 - stageSize.height / 2]
    }
    // Desktop: the artist panel covers the right ~400 px.
    const visibleRight = stageSize.width - (stageSize.width >= 900 ? 400 : 0)
    return [visibleRight / 2 - stageSize.width / 2, 0]
  }, [isMobile, mobilePad, peekReserve, stageSize])

  const focusedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    if (!selectedBand) {
      focusedKeyRef.current = null
      return
    }
    const key = `${selectedBand.id}|${viewMode}|${focusNonce}${offOrigins ? '|off' : ''}`
    if (focusedKeyRef.current === key || !stageSize.width) return
    const [dx, dy] = focusOffset()
    if (viewMode === '2d') {
      focusedKeyRef.current = key
      const scale = 2 ** FOCUS_ZOOM
      flyTo(selectedBand.x - dx / scale, selectedBand.y + dy / scale, FOCUS_ZOOM)
      return
    }
    if (!targetPositions || !globeViewState) return
    const position = targetPositions.get(selectedBand.id)
    if (!position && !offOrigins) return
    focusedKeyRef.current = key
    if (!position) {
      // Not on Origins: ease out to the whole globe rather than stare at an empty sea.
      flyToGlobe(
        globeViewState.longitude,
        globeViewState.latitude,
        globeFitZoom(Math.min(stageSize.width, stageSize.height)),
      )
      return
    }
    const [lon, lat] = offsetGlobeCenter(
      position[0],
      position[1],
      deckZoom(GLOBE_FOCUS_ZOOM, position[1]),
      worldNorthUp ? 0 : (globeViewState.bearing ?? 0),
      stageSize.width,
      stageSize.height,
      dx,
      dy,
    )
    flyToGlobe(lon, lat, GLOBE_FOCUS_ZOOM)
  }, [
    flyTo,
    flyToGlobe,
    focusNonce,
    focusOffset,
    globeViewState,
    offOrigins,
    selectedBand,
    stageSize.height,
    stageSize.width,
    targetPositions,
    viewMode,
    worldNorthUp,
  ])

  // Picking a festival, or opening a link to a genre, frames its artists (once per
  // festival or genre, and view). The most outlying artists are ignored (5%, or 25% of a
  // genre, whose artists are more scattered) so a few stray acts don't zoom the view out.
  const festivalFitRef = useRef<string | null>(null)
  useEffect(() => {
    const linked = genreFilter?.kind === 'genre' && genreFilter.value === linkedGenre
    if (genreFilter?.kind !== 'festival' && !linked) {
      festivalFitRef.current = null
      return
    }
    // Framed again on the other globe, once its dots have arrived there.
    if (morphing) return
    const key = `${genreFilter.value}|${viewMode}|${globeKind}`
    if (festivalFitRef.current === key || !stageSize.width || !stageSize.height) return
    const members = bands.filter((band) => matchesFilter(band, genreFilter))
    if (!members.length) return
    const outliers = linked ? 0.25 : 0.05
    const wide = stageSize.width >= 900

    if (viewMode === '2d') {
      festivalFitRef.current = key
      const quantile = (values: number[], q: number) => {
        const sorted = [...values].sort((a, b) => a - b)
        return sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))]
      }
      const xs = members.map((band) => band.x)
      const ys = members.map((band) => band.y)
      const [minX, maxX] = [quantile(xs, outliers), quantile(xs, 1 - outliers)]
      const [minY, maxY] = [quantile(ys, outliers), quantile(ys, 1 - outliers)]
      const pad = wide
        ? { left: 370, right: 120, top: 110, bottom: 80 }
        : mobilePad()
      const safeWidth = Math.max(120, stageSize.width - pad.left - pad.right)
      const safeHeight = Math.max(120, stageSize.height - pad.top - pad.bottom)
      const fitZoom = Math.log2(
        Math.min(safeWidth / Math.max(maxX - minX, 1e-6), safeHeight / Math.max(maxY - minY, 1e-6)),
      )
      const zoom = Math.max(-2.5, Math.min(FOCUS_ZOOM, fitZoom))
      const scale = 2 ** zoom
      const offsetX = pad.left + safeWidth / 2 - stageSize.width / 2
      const offsetY = pad.top + safeHeight / 2 - stageSize.height / 2
      flyTo((minX + maxX) / 2 - offsetX / scale, (minY + maxY) / 2 + offsetY / scale, zoom)
      return
    }

    if (!globePositions || !globeViewState) return
    festivalFitRef.current = key
    const points = members
      .map((band) => globePositions.get(band.id))
      .filter((position): position is [number, number] => position !== undefined)
    if (!points.length) return
    const center = centroid(points)
    const distances = points.map((point) => angularDistance(center, point)).sort((a, b) => a - b)
    const spread = distances[Math.floor((1 - outliers) * (distances.length - 1))]
    const box = wide
      ? Math.min(stageSize.width - 2 * 420, stageSize.height - 2 * 110)
      : Math.min(stageSize.width - 32, stageSize.height - mobilePad().top - mobilePad().bottom)
    const fitZoom = Math.log2(
      Math.max(box, 160) /
        2 /
        (pixelsPerRadian(0) * Math.max(Math.sin(Math.min(spread, Math.PI / 2)), 1e-6)),
    )
    const zoom = Math.max(globeFitZoom(Math.min(stageSize.width, stageSize.height)), Math.min(GLOBE_FOCUS_ZOOM, fitZoom))
    flyToGlobe(center[0], center[1], zoom)
  }, [bands, flyTo, flyToGlobe, genreFilter, globeKind, globePositions, globeViewState, mobilePad, morphing, stageSize, viewMode, linkedGenre])

  const currentZoom = typeof viewState.zoom === 'number' ? viewState.zoom : INITIAL_ZOOM
  // On the globe, dot sizes and the star/dust cut-off follow an equivalent 2D zoom.
  // Screen pixels per km on the globe's surface (world globe country names).
  const globePixelsPerKm = globeViewState ? pixelsPerRadian(effectiveZoom(globeViewState)) / 6371 : 0
  const globeSizeZoom = globeViewState
    ? sizeZoomForGlobe(effectiveZoom(globeViewState), Math.min(stageSize.width, stageSize.height), INITIAL_ZOOM)
    : INITIAL_ZOOM
  const activeSizeZoom = viewMode === '3d' ? globeSizeZoom : currentZoom
  // Quantized so the per-point attribute update only happens every half zoom level.
  const zoomStep = Math.round(activeSizeZoom * 2) / 2
  const starThreshold = useMemo(() => {
    const stars = Math.round(STARS_AT_INITIAL_ZOOM * 4 ** (zoomStep - INITIAL_ZOOM))
    return stars >= bandsByPopularity.length ? -1 : bandsByPopularity[stars].s
  }, [bandsByPopularity, zoomStep])
  const selectedBandId = selectedBand?.id ?? null
  const hoveredBandId = hoveredBand?.band.id ?? null
  const hoveredPoint = hoveredBand?.band ?? null
  // Unit vectors aligned with bandsByPopularity, for the label pre-check (globe.ts).
  const globeOrderedUnits = useMemo(() => {
    const units = new Float32Array(bandsByPopularity.length * 3).fill(Number.NaN)
    if (!globePositions) return units
    bandsByPopularity.forEach((band, index) => {
      const position = globePositions.get(band.id)
      if (!position) return
      const [x, y, z] = unitVector(position[0], position[1])
      units[index * 3] = x
      units[index * 3 + 1] = y
      units[index * 3 + 2] = z
    })
    return units
  }, [bandsByPopularity, globePositions])
  // deck.gl world directions aligned with bandsByPopularity (fast label projection).
  const globeOrderedWorld = useMemo(() => {
    const world = new Float64Array(bandsByPopularity.length * 3).fill(Number.NaN)
    if (!globePositions) return world
    bandsByPopularity.forEach((band, index) => {
      const position = globePositions.get(band.id)
      if (!position) return
      const [x, y, z] = deckGlobeDirection(position[0], position[1])
      world[index * 3] = x
      world[index * 3 + 1] = y
      world[index * 3 + 2] = z
    })
    return world
  }, [bandsByPopularity, globePositions])
  // Lift, dot size and label width per artist, for the same label fast path.
  const globeOrderedTraits = useMemo(
    () => orderedLabelTraits(globePositions ? bandsByPopularity : [], baseDotRadius),
    [bandsByPopularity, globePositions],
  )
  const globeLift = globeAltitude(globeViewState ? effectiveZoom(globeViewState) : 0)
  // Fame height is full over the whole globe and eases to zero as you zoom in. On the
  // world globe the dots sit on the ground at their cities: the height settles as the
  // dots morph there and comes back on the way to the music universe.
  const fameScale =
    fameHeight && globeViewState
      ? fameLiftScale(effectiveZoom(globeViewState), globeFitZoom(Math.min(stageSize.width, stageSize.height))) *
        (1 - morph)
      : 0
  // On-screen radius of the globe's outline: the glow round it starts there.
  const globeLimb = useMemo(
    () => (globeViewState && stageSize.width ? globeLimbRadius(globeViewState, stageSize.width, stageSize.height) : 0),
    [globeViewState, stageSize.width, stageSize.height],
  )
  const liftOf = useCallback(
    (band: MapPoint) => (fameScale > 0 ? fameLiftMeters(band.s) * fameScale : 0),
    [fameScale],
  )
  // Lifted positions for the few labels, rings and arcs; the artist dots use the
  // surface position and are lifted on the GPU (lib/artistPointsLayer).
  const globePosition = useCallback(
    (band: MapPoint): [number, number, number] => {
      const position = globePositions?.get(band.id)
      return position ? [position[0], position[1], globeLift + liftOf(band)] : [0, 0, -1e7]
    },
    [globeLift, globePositions, liftOf],
  )
  // The dots' own positions are always the music universe's; on the world globe the
  // GPU moves them to `worldSpot` (lib/artistPointsLayer), so switching never
  // recomputes all of them.
  const globeSurface = useCallback(
    (band: MapPoint): [number, number, number] => {
      const position = universePositions?.get(band.id)
      return position ? [position[0], position[1], 0] : [0, 0, -1e7]
    },
    [universePositions],
  )
  const worldSpot = useCallback(
    (band: MapPoint): [number, number, number] => {
      const position = worldPositions?.get(band.id)
      return position ? [position[0], position[1], 1] : [0, 0, 0]
    },
    [worldPositions],
  )

  const tasteLayer2d = useMemo(
    () =>
      tasteShown
        ? {
            centres: tasteCentres.map(
              (centre, index): TasteMarker => ({
                position: centre.centre,
                label: tasteLabels[index] ?? '',
                active: index === activeCentre,
              }),
            ),
            picks: tastePicks,
          }
        : undefined,
    [activeCentre, tasteCentres, tasteLabels, tastePicks, tasteShown],
  )
  // T10: on the globe each centre is the weighted mean of its picks' globe positions.
  const tasteLayerGlobe = useMemo(
    () =>
      tasteShown
        ? {
            centres: tasteCentres.flatMap((centre, index): TasteMarker[] =>
              // The average of the picks' home cities would mean nothing on Origins.
              centre.globe && globeKind !== 'world'
                ? [{ position: [centre.globe[0], centre.globe[1], globeLift], label: tasteLabels[index] ?? '', active: index === activeCentre }]
                : [],
            ),
            picks: tastePicks,
          }
        : undefined,
    [activeCentre, globeKind, globeLift, tasteCentres, tasteLabels, tastePicks, tasteShown],
  )

  // Opening the taste centre frames all the picks; "Show on map" or choosing a centre
  // frames that centre's picks. It waits while an artist is open, so a third star flies
  // there once the artist panel closes.
  const tasteFocusRef = useRef<string | null>(null)
  useEffect(() => {
    // The centre is about sound: on Origins there is nothing to fly to.
    if (!tasteShown || !tasteView.overall || selectedBand || morphing || globeKind === 'world') return
    const key = `${tasteFocus.nonce}|${viewMode}`
    if (tasteFocusRef.current === key || !stageSize.width || !stageSize.height) return
    const target =
      tasteFocus.target === 'all' || !tasteCentres[tasteFocus.target]
        ? { ...tasteView.overall, members: tastePicks }
        : tasteCentres[tasteFocus.target]
    const wide = stageSize.width >= 900
    // On desktop the centre ("You are here") goes in the middle of the screen, which is
    // also the middle of the globe; the framing stays clear of the taste panel on the
    // right. On phones it goes in the middle of the map above the taste sheet.
    const visible = isMobile
      ? { width: stageSize.width - 32, height: stageSize.height * 0.5 - mobilePad().top - 48 }
      : {
          width: wide ? Math.max(0, stageSize.width - 2 * 400) : stageSize.width,
          height: stageSize.height - 140,
        }
    const [dx, dy] = isMobile
      ? [0, (mobilePad().top + stageSize.height * 0.5 - 24) / 2 - stageSize.height / 2]
      : [0, 0]
    const box = Math.max(160, Math.min(visible.width, visible.height)) * 0.8
    // Most of the picks; all of them when framing several centres, so each is in view.
    const spreadOf = (distances: number[]) => {
      const sorted = [...distances].sort((a, b) => a - b)
      const q = tasteFocus.target === 'all' && tasteCentres.length > 1 ? 1 : 0.8
      return sorted[Math.floor(q * (sorted.length - 1))] ?? 0
    }

    if (viewMode === '2d') {
      tasteFocusRef.current = key
      const [cx, cy] = target.centre
      const spread = spreadOf(target.members.map((band) => Math.hypot(band.x - cx, band.y - cy)))
      const zoom = Math.max(viewState.minZoom ?? -2.5, Math.min(FOCUS_ZOOM - 1, Math.log2(box / 2 / Math.max(spread, 1e-3))))
      const scale = 2 ** zoom
      flyTo(cx - dx / scale, cy + dy / scale, zoom)
      return
    }
    if (!target.globe || !globePositions || !globeViewState) return
    tasteFocusRef.current = key
    const centre = target.globe
    const spread = spreadOf(
      target.members.flatMap((band) => {
        const position = globePositions.get(band.id)
        return position ? [angularDistance(centre, position)] : []
      }),
    )
    const fitZoom = Math.log2(box / 2 / (pixelsPerRadian(0) * Math.max(Math.sin(Math.min(spread, Math.PI / 2)), 1e-3)))
    const zoom = Math.max(
      globeFitZoom(Math.min(stageSize.width, stageSize.height)),
      Math.min(GLOBE_FOCUS_ZOOM - 1, fitZoom),
    )
    const [lon, lat] = offsetGlobeCenter(
      centre[0],
      centre[1],
      deckZoom(zoom, centre[1]),
      globeViewState.bearing ?? 0,
      stageSize.width,
      stageSize.height,
      dx,
      dy,
    )
    flyToGlobe(lon, lat, zoom)
  }, [
    flyTo,
    flyToGlobe,
    globeKind,
    globePositions,
    globeViewState,
    isMobile,
    mobilePad,
    morphing,
    selectedBand,
    stageSize,
    tasteCentres,
    tasteFocus,
    tastePicks,
    tasteShown,
    tasteView.overall,
    viewMode,
    viewState.minZoom,
  ])

  // taste_centre_created: the first time this browser shows the user's own taste centre.
  useEffect(() => {
    if (!tasteShown || sharedTaste || !tasteCentres.length) return
    try {
      if (window.localStorage.getItem(TASTE_COUNTED_KEY) === '1') return
      window.localStorage.setItem(TASTE_COUNTED_KEY, '1')
    } catch {
      return
    }
    track('taste_centre_created', undefined, {
      picks: tastePicks.length,
      centres: tasteCentres.length,
      view: viewMode,
    })
  }, [sharedTaste, tasteCentres, tastePicks, tasteShown, viewMode])

  // While the camera moves, labels are re-placed for a held view a few times a second
  // instead of on every frame (see useHeldWhileMoving).
  const labelView = useHeldWhileMoving(globeViewState, cameraMoving, LABEL_HOLD_MS)
  // Rank of each artist in bandsByPopularity, for sticky names.
  const popularityIndex = useMemo(
    () => new Map(bandsByPopularity.map((band, index) => [band.id, index])),
    [bandsByPopularity],
  )
  // The names placed last time: they stay while they fit (globe.ts sticky names).
  const [shownGlobeLabels] = useState(() => labelMemory<MapPoint>())
  const globeLabels = useMemo(() => {
    if (viewMode !== '3d' || !globePositions || !labelView) return NO_LABELS
    if (!stageSize.width || !stageSize.height) return NO_LABELS
    const project = makeGlobeProjector(labelView, stageSize.width, stageSize.height)
    // Sizes and fame lift from the held view too: they drift with latitude while the
    // globe turns, and following them live would re-place labels every frame.
    const shortSide = Math.min(stageSize.width, stageSize.height)
    const labelZoom = effectiveZoom(labelView)
    const labelSizeZoom = sizeZoomForGlobe(labelZoom, shortSide, INITIAL_ZOOM)
    // No fame height on the world globe (names are only placed there once the morph ends).
    const labelLiftScale = fameHeight && globeKind !== 'world' ? fameLiftScale(labelZoom, globeFitZoom(shortSide)) : 0
    const markers = tasteShown && globeKind !== 'world'
      ? tasteCentres.flatMap((centre) => {
          const point = centre.globe ? project(centre.globe[0], centre.globe[1]) : null
          return point ? [tasteMarkerRect(point[0], point[1])] : []
        })
      : []
    const placed = placeGlobeLabels({
      priority: [
        ...(selectedBand ? [selectedBand, ...nearestNeighbors] : []),
        ...(tasteShown ? tastePicks : []),
      ],
      ordered: bandsByPopularity,
      orderedUnits: globeOrderedUnits,
      orderedWorld: globeOrderedWorld,
      orderedTraits: globeOrderedTraits,
      position: (band) => globePositions.get(band.id),
      view: labelView,
      project,
      liftScale: labelLiftScale,
      baseRadiusOf: baseDotRadius,
      radiusAt: dotRadiusAt(labelSizeZoom),
      width: stageSize.width,
      height: stageSize.height,
      obstacles: markers.length ? [...overlayRects, ...markers] : overlayRects,
      include: matchesAll,
      maxLabels: MAX_LABELS,
      previous: shownGlobeLabels.previous(),
      orderIndex: popularityIndex,
    })
    return shownGlobeLabels.remember(placed)
  }, [
    bandsByPopularity,
    popularityIndex,
    shownGlobeLabels,
    matchesAll,
    globePositions,
    globeOrderedUnits,
    globeOrderedWorld,
    globeOrderedTraits,
    fameHeight,
    globeKind,
    labelView,
    nearestNeighbors,
    overlayRects,
    selectedBand,
    stageSize,
    tasteCentres,
    tastePicks,
    tasteShown,
    viewMode,
  ])

  const deckRecovery = useDeckRecovery({
    active: viewMode === '3d',
    atZoomLimit: () => {
      if (!globeViewState) return false
      const zoom = effectiveZoom(globeViewState)
      return zoom <= globeViewState.minZoom + 0.05 || zoom >= globeViewState.maxZoom - 0.05
    },
  })

  // Phones: double-tap and drag down/up to zoom in/out (plain double tap: zoom in).
  // 2D keeps the point under the finger fixed; the globe zooms around its centre.
  const zoomGestureRef = useRef<{ x: number; y: number; zoom: number; wx: number; wy: number } | null>(
    null,
  )
  const doubleTapZoom = useDoubleTapDragZoom(isMobile, () => mapStageRef.current, {
    onStart: (x, y) => {
      cancelFlight()
      if (viewMode === '3d') {
        zoomGestureRef.current = globeViewState
          ? { x, y, zoom: effectiveZoom(globeViewState), wx: 0, wy: 0 }
          : null
        return
      }
      const [tx, ty] = (viewState.target ?? [0, 0]) as number[]
      const scale = 2 ** currentZoom
      zoomGestureRef.current = {
        x,
        y,
        zoom: currentZoom,
        wx: tx + (x - stageSize.width / 2) / scale,
        wy: ty - (y - stageSize.height / 2) / scale,
      }
    },
    onZoom: (delta) => {
      const start = zoomGestureRef.current
      if (!start) return
      if (viewMode === '3d') {
        deckRecovery.noteViewChange()
        setGlobeViewState((current) => {
          if (!current) return current
          const zoom = Math.min(current.maxZoom, Math.max(current.minZoom, start.zoom + delta))
          return { ...current, zoom: deckZoom(zoom, current.latitude) }
        })
        return
      }
      setViewState((current) => {
        const zoom = Math.min(
          current.maxZoom ?? Infinity,
          Math.max(current.minZoom ?? -Infinity, start.zoom + delta),
        )
        const scale = 2 ** zoom
        const { zoomX: _zoomX, zoomY: _zoomY, ...rest } = current as MapState & {
          zoomX?: number
          zoomY?: number
        }
        return {
          ...rest,
          zoom,
          target: [
            start.wx - (start.x - stageSize.width / 2) / scale,
            start.wy + (start.y - stageSize.height / 2) / scale,
            0,
          ],
        }
      })
    },
    onDoubleTap: (x, y) => {
      if (viewMode === '3d') {
        if (!globeViewState) return
        const zoom = Math.min(globeViewState.maxZoom, effectiveZoom(globeViewState) + 1)
        flyToGlobe(globeViewState.longitude, globeViewState.latitude, zoom)
        return
      }
      const [tx, ty] = (viewState.target ?? [0, 0]) as number[]
      const zoom = Math.min(viewState.maxZoom ?? Infinity, currentZoom + 1)
      const [ox, oy] = [x - stageSize.width / 2, y - stageSize.height / 2]
      const [wx, wy] = [tx + ox / 2 ** currentZoom, ty - oy / 2 ** currentZoom]
      flyTo(wx - ox / 2 ** zoom, wy + oy / 2 ** zoom, zoom)
    },
  })

  // Names fade in and out on the globe instead of popping (lib/labelFades).
  const fadingGlobeLabels = useLabelFades(globeLabels, bandId)
  const shownLabels = viewMode === '3d' ? fadingGlobeLabels.labels : visibleLabels.labels
  const labelCharacters = useLabelCharacters(bands, shownLabels, cameraMoving)

  // A recovery rebuild (deckEpoch) mounts a new DeckGL, so the layers must be new too.
  const deckEpoch = deckRecovery.epoch
  const globeLayers = useMemo(
    () =>
      deckEpoch >= 0 && viewMode === '3d' && globePositions
        ? createMapLayers({
            bands: bandsDrawOrder,
            visibleLabels: fadingGlobeLabels.labels,
            leftLabelIds: fadingGlobeLabels.left,
            labelFades: fadingGlobeLabels,
            matches: anyFilterActive ? matchesAll : null,
            matchKey,
            selectedBandId,
            hoveredBandId,
            selectedBand,
            hoveredBand: hoveredPoint,
            // Only lines to artists on the globe showing: on the world globe some
            // similar artists have no city, and a line must not end in empty space.
            connections:
              selectedBand && globePositions?.has(selectedBand.id)
                ? nearestNeighbors.filter((band) => globePositions.has(band.id))
                : [],
            zoom: globeSizeZoom,
            labelCharacters,
            starThreshold,
            globe: {
              position: globePosition,
              positionKey: `${globeLift}|${fameScale}`,
              surface: globeSurface,
              surfaceKey: universePositions ?? NO_POSITIONS,
              world: {
                position: worldSpot,
                positionKey: worldPositions ?? NO_POSITIONS,
                morph,
                morphing,
                base: worldBase,
                pixelsPerKm: globePixelsPerKm,
              },
              fameLift: (band: MapPoint) => fameLiftMeters(band.s),
              baseLift: globeLift,
              fameScale,
            },
            favourites: favouriteRings,
            taste: tasteLayerGlobe,
          })
        : [],
    [
      bandsDrawOrder,
      matchesAll,
      matchKey,
      anyFilterActive,
      fameScale,
      fadingGlobeLabels,
      globeLift,
      globePosition,
      globeSurface,
      worldSpot,
      worldPositions,
      worldBase,
      morph,
      morphing,
      universePositions,
      labelCharacters,
      globePositions,
      globeSizeZoom,
      hoveredBandId,
      hoveredPoint,
      nearestNeighbors,
      selectedBand,
      selectedBandId,
      starThreshold,
      tasteLayerGlobe,
      favouriteRings,
      viewMode,
      deckEpoch,
      globePixelsPerKm,
    ],
  )

  // Each view mode mounts its own DeckGL (and WebGL context), so layer instances must
  // never be reused across a switch: 2D layers kept from before a 3D visit still
  // pointed at GPU buffers of the destroyed context and drew nothing.
  const layers = useMemo(
    () =>
      viewMode !== '2d'
        ? []
        : createMapLayers({
        bands: bandsDrawOrder,
        visibleLabels: visibleLabels.labels,
        leftLabelIds: visibleLabels.left,
        matches: anyFilterActive ? matchesAll : null,
        matchKey,
        selectedBandId,
        hoveredBandId,
        selectedBand,
        hoveredBand: hoveredPoint,
        connections: nearestNeighbors,
        zoom: currentZoom,
        labelCharacters,
        starThreshold,
        favourites: favouriteRings,
        taste: tasteLayer2d,
      }),
    [
      bandsDrawOrder,
      currentZoom,
      labelCharacters,
      matchesAll,
      matchKey,
      anyFilterActive,
      starThreshold,
      hoveredBandId,
      hoveredPoint,
      nearestNeighbors,
      selectedBand,
      selectedBandId,
      tasteLayer2d,
      favouriteRings,
      viewMode,
      visibleLabels,
    ],
  )

  const switchView = (mode: '2d' | '3d') => {
    if (mode === viewMode) return
    cancelFlight()
    setHoveredBand(null)
    // The focus effect re-centres any current selection in the new view.
    setViewMode(mode)
  }

  // Loads the world globe's files the first time it is chosen.
  const loadWorld = useCallback(async () => {
    if (worldPositions && worldBase) return { positions: worldPositions }
    const [file, base] = await Promise.all([
      fetch(dataUrl('map_points_world.json')).then((response) => {
        if (!response.ok) throw new Error(`Could not load the world map (${response.status})`)
        return response.json()
      }),
      fetch(dataUrl('world_base.json')).then((response) => {
        if (!response.ok) throw new Error(`Could not load the world map (${response.status})`)
        return response.json() as Promise<WorldBase>
      }),
    ])
    const positions = parseWorldPositions(file, bands.map((band) => band.id))
    setWorldPositions(positions)
    setWorldBase(base)
    return { positions }
  }, [bands, worldBase, worldPositions])

  useEffect(() => () => {
    if (morphFrameRef.current !== null) cancelAnimationFrame(morphFrameRef.current)
  }, [])

  /**
   * Switches between the music-universe globe and the world globe: every dot travels
   * to its other spot (artists without a city fade out on the way to the world). With
   * an artist selected, the camera rides along with it, easing out and back in when
   * it travels far. With none, Origins turns to where it was last seen (the first time:
   * Europe and Africa), and Echoes stays facing the same way.
   */
  const latestRef = useRef({ selectedBand, globeViewState, stageSize, northUp, focusOffset, universePositions })
  useLayoutEffect(() => {
    latestRef.current = { selectedBand, globeViewState, stageSize, northUp, focusOffset, universePositions }
  })
  const originsCameraRef = useRef<{ longitude: number; latitude: number }>(ORIGINS_START)
  const switchGlobe = async (kind: GlobeKind) => {
    if (kind === globeKind || worldLoading) return
    let world = worldPositions
    if (kind === 'world' && (!worldPositions || !worldBase)) {
      setWorldLoading(true)
      setWorldError('')
      try {
        world = (await loadWorld()).positions
      } catch (error) {
        console.error(error)
        setWorldError('Couldn’t load Origins. Check your connection, then try again.')
        return
      } finally {
        setWorldLoading(false)
      }
    }
    // The world map may have taken seconds to arrive: use what is on screen now.
    const { selectedBand, globeViewState, stageSize, northUp, focusOffset, universePositions } = latestRef.current
    cancelFlight()
    if (morphFrameRef.current !== null) cancelAnimationFrame(morphFrameRef.current)
    setHoveredBand(null)
    setWorldError('')
    if (kind === 'universe' && globeViewState) {
      originsCameraRef.current = { longitude: globeViewState.longitude, latitude: globeViewState.latitude }
    }
    setGlobeKind(kind)
    setMorphing(true)
    const from = morphRef.current
    const to = kind === 'world' ? 1 : 0
    const duration = MORPH_DURATION_MS * Math.abs(to - from)
    // Camera: follow the selected artist if it has a spot on both globes.
    const followed = selectedBand
    const universe = followed ? universePositions?.get(followed.id) : undefined
    const worldSpotOfFollowed = followed ? world?.get(followed.id) : undefined
    const follow = followed && universe && worldSpotOfFollowed ? { id: followed.id, universe, world: worldSpotOfFollowed } : null
    const [dx, dy] = focusOffset()
    const startZoom = globeViewState ? effectiveZoom(globeViewState) : 0
    const minZoom = globeFitZoom(Math.min(stageSize.width, stageSize.height))
    // Ease out (up to 2.5 zoom levels, never past the whole globe) on long trips.
    const dip = follow ? Math.min(2.5, angleBetween(follow.universe, follow.world) * 2.2, Math.max(0, startZoom - minZoom)) : 0
    const delay = follow ? morphDelay(follow.id) : 0
    // Turning north up on the way to a north-up world globe.
    const startBearing = globeViewState?.bearing ?? 0
    const levelBearing = kind === 'world' && northUp && Math.abs(startBearing) > 0.01
    if (kind === 'world' && !selectedBand && !tasteOpen && globeViewState) {
      flyToGlobe(originsCameraRef.current.longitude, originsCameraRef.current.latitude, startZoom)
    }
    let start: number | null = null
    const step = (now: number) => {
      start ??= now
      const progress = duration > 0 ? Math.min(1, (now - start) / duration) : 1
      const value = from + (to - from) * progress
      morphRef.current = value
      setMorph(value)
      const bearing = levelBearing ? startBearing * (1 - smoothstep(Math.min(1, progress * 1.6))) : undefined
      // Another artist picked on the way has the camera (the focus effect).
      const riding = follow !== null && latestRef.current.selectedBand?.id === follow.id
      if (bearing !== undefined && !riding) {
        setGlobeViewState((current) => (current ? { ...current, bearing } : current))
      }
      if (riding) {
        const [lon, lat] = morphedPosition(follow.id, follow.universe, follow.world, value)
        const travelled = morphProgress(value, delay)
        const zoom = startZoom - dip * Math.sin(Math.PI * (to === 1 ? travelled : 1 - travelled))
        setGlobeViewState((current) => {
          if (!current) return current
          const nextBearing = bearing ?? current.bearing ?? 0
          const [centreLon, centreLat] = offsetGlobeCenter(
            lon,
            lat,
            deckZoom(zoom, lat),
            nextBearing,
            stageSize.width,
            stageSize.height,
            dx,
            dy,
          )
          return {
            ...current,
            longitude: centreLon,
            latitude: centreLat,
            zoom: deckZoom(zoom, centreLat),
            bearing: nextBearing,
          }
        })
      }
      if (progress < 1) {
        morphFrameRef.current = requestAnimationFrame(step)
      } else {
        morphFrameRef.current = null
        setMorphing(false)
      }
    }
    morphFrameRef.current = requestAnimationFrame(step)
  }

  /**
   * The compass: switches the world globe between north up and free rotation. Going
   * north up turns the globe back upright, with the equator across the middle.
   */
  const toggleNorthUp = () => {
    if (!northUp) {
      stopGlobeGlides()
      cancelFlight()
      let from: { bearing: number; latitude: number; zoom: number } | null = null
      let start: number | null = null
      const step = (now: number) => {
        start ??= now
        const progress = Math.min(1, (now - start) / COMPASS_TURN_MS)
        const eased = smoothstep(progress)
        setGlobeViewState((current) => {
          if (!current) return current
          // The shorter way round to north: a bearing of 350° turns 10°, not 350°.
          from ??= {
            bearing: ((((current.bearing ?? 0) % 360) + 540) % 360) - 180,
            latitude: current.latitude,
            zoom: effectiveZoom(current),
          }
          const latitude = from.latitude * (1 - eased)
          return {
            ...current,
            bearing: from.bearing * (1 - eased),
            latitude,
            // The same size on screen all the way (deck.gl's zoom depends on latitude).
            zoom: deckZoom(from.zoom, latitude),
          }
        })
        flightRef.current = progress < 1 ? requestAnimationFrame(step) : null
      }
      flightRef.current = requestAnimationFrame(step)
    }
    setNorthUp(!northUp)
  }

  const clearSearch = () => {
    setSearchQuery('')
    setSearchOpen(false)
    searchInputRef.current?.focus()
  }

  const closeDetails = () => {
    detailRequestRef.current += 1
    setDetailExpanded(false)
    // Pause without changing the auto-play preference.
    stopPreviews()
    // The search box showed this artist's name; leave anything else the user typed.
    if (selectedBand && searchQuery.trim() === selectedBand.name) setSearchQuery('')
    setSearchOpen(false)
    setSelectedBand(null)
    setSelectedMetadata(null)
    setDetailLoading(false)
    setDetailError('')
  }

  /** The logo: closes what is open and shows the whole globe again. */
  const goHome = () => {
    if (selectedBand) closeDetails()
    if (tasteOpen) closeTaste()
    clearAllFilters()
    setSearchQuery('')
    setSearchOpen(false)
    if (viewMode !== '3d') {
      flyTo(0, 0, INITIAL_ZOOM)
    } else if (globeViewState) {
      flyToGlobe(
        globeViewState.longitude,
        globeViewState.latitude,
        globeFitZoom(Math.min(stageSize.width, stageSize.height)),
      )
    }
  }

  const openTaste = () => {
    if (selectedBand) closeDetails()
    setAboutOpen(false)
    setFilterSheetOpen(false)
    setTasteOpen(true)
    setTasteActive(0)
    focusTaste('all')
  }
  /** Leave a shared taste centre: drop `taste` from the address (no new history step). */
  const leaveSharedTaste = () => {
    setSharedTaste(null)
    setTasteActive(0)
    const params = new URLSearchParams(window.location.search)
    if (!params.has('taste')) return
    params.delete('taste')
    const search = params.toString()
    const { pathname, hash } = window.location
    window.history.replaceState(window.history.state, '', `${pathname}${search ? `?${search}` : ''}${hash}`)
  }
  const closeTaste = () => {
    if (sharedTaste) leaveSharedTaste()
    setTasteOpen(false)
  }
  /** T8: a link that shows this taste centre to anyone, signed in or not. */
  const shareTaste = async () => {
    const value = encodeTaste(tastePicks.map((band) => band.id))
    const url = `${window.location.origin}/?taste=${value}&ref=share`
    track('link_shared', undefined, { kind: 'taste', picks: tastePicks.length })
    if (isMobile && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'My taste centre on My Music Universe', url })
      } catch {
        // Closing the share sheet rejects; nothing to report.
      }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      showShareNote('taste', 'Link copied')
    } catch {
      showShareNote('taste', 'Couldn’t copy the link')
    }
  }
  const openTasteRef = useRef(openTaste)
  const closePanelRef = useRef(() => {})
  useLayoutEffect(() => {
    openTasteRef.current = openTaste
    closePanelRef.current = () => {
      if (accountOpen || searchResultsOpen) return // Escape closes those first
      if (selectedBand) closeDetails()
      else if (tasteOpen) closeTaste()
    }
  })
  // Escape closes the artist panel, then the taste centre.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !dialogOpen()) closePanelRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  // T opens the taste centre, unless the user is typing.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 't' || event.metaKey || event.ctrlKey || event.altKey || dialogOpen()) return
      const target = event.target as HTMLElement | null
      if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName ?? '')) return
      openTasteRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Deep links: `?artist=<MusicBrainz id>` (plus `&view=2d`) mirrors the selection, so
  // a link opens the same artist and the back button steps through artists.
  const urlRestoredRef = useRef(false)
  // Artist page addresses. Needed at once on an `/artist/<slug>` address; otherwise
  // loaded once the map is up, so selecting an artist can show its address.
  const [artistSlugs, setArtistSlugs] = useState<ArtistSlugs | null>(null)
  const [slugsFailed, setSlugsFailed] = useState(false)
  const slugsWanted = urlApplied || slugFromPath(window.location.pathname) !== null
  useEffect(() => {
    if (!slugsWanted) return
    let alive = true
    loadArtistSlugs().then(
      (slugs) => alive && setArtistSlugs(slugs),
      () => alive && setSlugsFailed(true),
    )
    return () => {
      alive = false
    }
  }, [slugsWanted])
  /** Artist being opened from the URL; the URL isn't rewritten until it is selected. */
  const pendingUrlArtistRef = useRef<string | null>(null)
  const applyUrl = (fromHistory: boolean) => {
    const params = new URLSearchParams(window.location.search)
    // `ref=share` marks links made by the Share button. Drop it from the address so a
    // reload or a copied address isn't counted as another share landing.
    const shared = params.get('ref') === 'share'
    // MusicBrainz ids are lower case; links typed or pasted by hand may not be.
    const rawId = params.get('artist')
    const pathSlug = slugFromPath(window.location.pathname)
    const id =
      rawId?.trim().toLowerCase() ||
      (pathSlug ? (artistSlugs?.bySlug.get(pathSlug) ?? artistSlugs?.bySlug.get(pathSlug.toLowerCase()) ?? pathSlug) : null)
    if (params.has('ref') || (id && rawId !== id)) {
      params.delete('ref')
      if (id) params.set('artist', id)
      const search = params.toString()
      const { pathname, hash } = window.location
      window.history.replaceState(window.history.state, '', `${pathname}${search ? `?${search}` : ''}${hash}`)
    }
    // `?genre=<name>`, from a genre page, shows only that genre. It isn't kept in the
    // address, as the filter can be changed on the map.
    const genre = params.get('genre')
    if (genre !== null) {
      params.delete('genre')
      const search = params.toString()
      const { pathname, hash } = window.location
      window.history.replaceState(window.history.state, '', `${pathname}${search ? `?${search}` : ''}${hash}`)
      const known = bands.find((band) => band.g === genre)
      if (known) {
        setGenreFilter({ kind: 'genre', value: genre })
        setLinkedGenre(genre)
        setExpandedFamily(familyOf(known.f).id)
      }
    }
    const view = viewFromUrl()
    if (view !== viewMode) switchView(view)
    // A shared taste centre (`?taste=<id>,<id>,…`) opens in the taste panel.
    const tasteParam = params.get('taste')
    if (tasteParam !== null) {
      const sharedPicks = { ids: decodeTaste(tasteParam) }
      setSharedTaste(sharedPicks)
      setTasteActive(0)
      setTasteOpen(true)
      focusTaste('all')
      if (!fromHistory && !isRepeatLoad()) {
        track('deep_link_opened', undefined, {
          kind: 'taste',
          picks: sharedPicks.ids.filter((tasteId) => bandsById.has(tasteId)).length,
          shared,
        })
      }
      if (!fromHistory && !hasSeenWelcome() && !id) setArrivalNote('welcome')
    } else if (sharedTaste) {
      setSharedTaste(null)
      setTasteOpen(false)
    }
    const band = id ? bandsById.get(id) : undefined
    if (band) {
      if (band.id !== selectedBand?.id) {
        pendingUrlArtistRef.current = band.id
        flyToBand(band)
      }
      // Reloads and back/forward steps reopen a page; only a fresh open counts.
      if (!fromHistory && !isRepeatLoad()) track('deep_link_opened', band.id, { shared })
      // A first-time visitor arriving on an artist skipped the guide: say what this is,
      // and on phones open the whole artist sheet rather than the peek.
      if (!fromHistory && !hasSeenWelcome()) {
        setArrivalNote('welcome')
        if (isMobile) setDetailExpanded(true)
      }
    } else {
      if (selectedBand) closeDetails()
      if (id && !fromHistory) {
        setArrivalNote('missing')
        if (!hasSeenWelcome()) setWelcomeOpen(true)
      }
    }
  }
  const applyUrlRef = useRef(applyUrl)
  useLayoutEffect(() => {
    applyUrlRef.current = applyUrl
  })
  useEffect(() => {
    // Back from Google sign-in, wait until the session has been read from the address;
    // the artist and view the user left from are then restored here. Other visits don't
    // wait for it: a session can take many seconds to refresh.
    if (urlRestoredRef.current || !bands.length || !stageSize.width) return
    if (auth.loading && isSignInReturn()) return
    // An artist page address needs the slug list first (unless it couldn't be loaded).
    if (slugFromPath(window.location.pathname) && !artistSlugs && !slugsFailed) return
    urlRestoredRef.current = true
    const saved = takeReturn()
    const restoring = saved !== null && window.location.pathname === '/' && !new URLSearchParams(window.location.search).has('artist')
    if (restoring) window.history.replaceState(window.history.state, '', saved)
    // A restored page isn't a shared link, so it isn't counted as one.
    applyUrlRef.current(restoring)
    // Runs once (guarded by urlRestoredRef), after the data it waits for has arrived.
    // eslint-disable-next-line react/set-state-in-effect
    setUrlApplied(true)
  }, [artistSlugs, auth.loading, bands.length, slugsFailed, stageSize.width])
  useEffect(() => {
    const onPopState = () => applyUrlRef.current(true)
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])
  const selectedId = selectedBand?.id ?? null
  // Artist panel tab. Remembered per artist, so selecting another artist starts on Overview.
  const [panelTabState, setPanelTabState] = useState<{ id: string | null; tab: PanelTab }>({
    id: null,
    tab: 'overview',
  })
  const panelTab = panelTabState.id === selectedId ? panelTabState.tab : 'overview'
  const live = useLiveData(selectedId, panelTab === 'live')
  // Only the part under the tabs scrolls; start it at the top for each artist and tab.
  const detailScrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    detailScrollRef.current?.scrollTo({ top: 0 })
  }, [selectedId, panelTab])
  const liveTotal =
    live.state.status === 'loaded'
      ? live.state.data.status === 'ok'
        ? live.state.data.total
        : 0
      : selectedId
        ? cachedLiveTotal(selectedId)
        : null
  useEffect(() => {
    if (!urlRestoredRef.current) return
    const pending = pendingUrlArtistRef.current
    if (pending) {
      if (pending !== selectedId) return
      pendingUrlArtistRef.current = null
    }
    const params = new URLSearchParams(window.location.search)
    const currentSlug = slugFromPath(window.location.pathname)
    const current = params.get('artist') ?? (currentSlug ? (artistSlugs?.bySlug.get(currentSlug) ?? null) : null)
    // An artist with its own page gets `/artist/<slug>`; others `?artist=<id>`.
    const slug = selectedId ? artistSlugs?.byId.get(selectedId) : undefined
    const pathname = slug ? artistPath(slug) : '/'
    if (selectedId && !slug) params.set('artist', selectedId)
    else params.delete('artist')
    if (viewMode === '2d' && SHOW_MAP_VIEW_TOGGLE) params.set('view', '2d')
    else params.delete('view')
    const search = params.toString()
    const { hash } = window.location
    const next = `${pathname}${search ? `?${search}` : ''}${hash}`
    if (next === `${window.location.pathname}${window.location.search}${hash}`) return
    // A new artist is a history step; view changes and dropped unknown ids are not.
    const newStep = current !== selectedId && (selectedId !== null || bandsById.has(current ?? ''))
    if (newStep) window.history.pushState(null, '', next)
    else window.history.replaceState(null, '', next)
  }, [artistSlugs, bandsById, selectedId, viewMode])

  // Tabs, bookmarks and history show which artist is open (as the artist pages do).
  const selectedName = selectedBand?.name ?? null
  useEffect(() => {
    document.title = selectedName
      ? `${selectedName}: similar artists, songs & setlists | My Music Universe`
      : 'My Music Universe — a map of music'
  }, [selectedName])

  const [shareNote, setShareNote] = useState<{ id: string; text: string } | null>(null)
  const shareTimerRef = useRef(0)
  useEffect(() => () => window.clearTimeout(shareTimerRef.current), [])
  const showShareNote = (id: string, text: string) => {
    window.clearTimeout(shareTimerRef.current)
    setShareNote({ id, text })
    shareTimerRef.current = window.setTimeout(() => setShareNote(null), 2200)
  }
  const shareArtist = async (band: MapPoint) => {
    const slug = artistSlugs?.byId.get(band.id)
    const url = slug
      ? `${window.location.origin}${artistPath(slug)}?ref=share`
      : `${window.location.origin}/?artist=${encodeURIComponent(band.id)}&ref=share`
    track('link_shared', band.id)
    // Phones get the share sheet; desktops copy the link.
    if (isMobile && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: `${band.name} on My Music Universe`, url })
      } catch {
        // Closing the share sheet rejects; nothing to report.
      }
      return
    }
    try {
      await navigator.clipboard.writeText(url)
      showShareNote(band.id, 'Link copied')
    } catch {
      showShareNote(band.id, 'Couldn’t copy the link')
    }
  }

  // Short bio: the linked Wikipedia article's first two sentences, or a line built
  // from MusicBrainz data when there is no article (or it can't be loaded).
  const bioMetadata =
    selectedMetadata && selectedMetadata.id === selectedBand?.id ? selectedMetadata : null
  const wiki = useWikiBio(bioMetadata ? bioMetadata.wiki_title ?? '' : undefined)
  const bio = useMemo(() => {
    if (!bioMetadata) return null
    if (wiki.status === 'wiki') {
      return {
        source: 'wiki' as const,
        text: firstSentences(wiki.bio.extract),
        thumbnail: wiki.bio.thumbnail,
        url: wiki.bio.url,
      }
    }
    if (wiki.status !== 'none') return null
    return {
      source: 'fallback' as const,
      text: fallbackLine(
        bioMetadata,
        similarFromTags.map((band) => band.name),
      ),
      thumbnail: null,
      url: null,
    }
  }, [bioMetadata, similarFromTags, wiki])
  const bioTrackedRef = useRef('')
  useEffect(() => {
    if (!selectedId) bioTrackedRef.current = ''
    if (!bio || !selectedId || bioTrackedRef.current === selectedId) return
    bioTrackedRef.current = selectedId
    track('bio_shown', selectedId, { source: bio.source })
  }, [bio, selectedId])

  // Filter UIs, rendered in the desktop dock and (embedded) in the mobile sheet.
  const genreItems = (
    <>
    <button
      className={`legend-item ${genreFilter === null ? 'active' : ''}`}
      onClick={() => setGenreFilter(null)}
    >
      <span className="legend-swatch all-swatch" />
      <span className="legend-name">All sounds</span>
      <span className="legend-count">{genreCounts.all.toLocaleString()}</span>
    </button>
    {auth.user && favourites.ids.size > 0 && (
      <button
        className={`legend-item favourites-item ${genreFilter?.kind === 'favourites' ? 'active' : ''}`}
        aria-pressed={genreFilter?.kind === 'favourites'}
        onClick={() =>
          setGenreFilter((current) =>
            current?.kind === 'favourites'
              ? null
              : { kind: 'favourites', value: 'favourites', ids: favourites.ids },
          )
        }
      >
        <Star size={10} className="legend-swatch favourites-swatch" fill="currentColor" />
        <span className="legend-name">Favourites</span>
        <span className="legend-count">{favourites.ids.size.toLocaleString()}</span>
      </button>
    )}
    {familyStats.map(({ family, genres }) => (
      <LegendFamily
        key={family.id}
        family={family}
        count={genreCounts.families.get(family.id) ?? 0}
        genres={genres.map(([genre]) => [genre, genreCounts.genres.get(`${family.id}|${genre}`) ?? 0])}
        filter={genreFilter}
        expanded={expandedFamily === family.id}
        onToggleExpanded={() =>
          setExpandedFamily((current) => (current === family.id ? null : family.id))
        }
        onSelect={(next) =>
          setGenreFilter((current) =>
            filterKey(current) === filterKey(next) ? null : next,
          )
        }
      />
    ))}
    </>
  )
  const festivalSection = (
    <FestivalSection
      festivals={festivals}
      error={festivalError}
      filter={genreFilter}
      bandsById={bandsById}
      onToggle={(festival) =>
        setGenreFilter((current) =>
          current?.kind === 'festival' && current.value === festival.id
            ? null
            : { kind: 'festival', value: festival.id, ids: new Set(festival.artists) },
        )
      }
      onFlyTo={flyToBand}
    />
  )
  const renderExplore = (embedded: boolean) => (
      <ExplorePanel
        embedded={embedded}
        open={exploreOpen}
        onToggleOpen={() => togglePanel('explore')}
        place={placeFilter}
        status={statusFilter}
        types={typeFilter}
        onTogglePlace={(key) =>
          setPlaceFilter((current) => {
            const next = new Set(current)
            if (!next.delete(key)) next.add(key)
            return next
          })}
        onToggleStatus={(key) =>
          setStatusFilter((current) => {
            const next = new Set(current)
            if (!next.delete(key)) next.add(key)
            return next
          })}
        onToggleType={(key) =>
          setTypeFilter((current) => {
            const next = new Set(current)
            if (!next.delete(key)) next.add(key)
            return next
          })}
        onClear={() => {
          setPlaceFilter(new Set())
          setStatusFilter(new Set())
          setTypeFilter(new Set())
        }}
        regionCounts={facetCounts.regions}
        countryCounts={facetCounts.countries}
        statusCounts={facetCounts.status}
        typeCounts={facetCounts.types}
      />
  )
  const renderStage = (embedded: boolean) => (
      <StagePanel
        embedded={embedded}
        open={stageOpen}
        onToggleOpen={() => togglePanel('stage')}
        fame={fameFilter}
        era={eraFilter}
        onToggleFame={(index) =>
          setFameFilter((current) => {
            const next = new Set(current)
            if (!next.delete(index)) next.add(index)
            return next
          })
        }
        onToggleEra={(index) =>
          setEraFilter((current) => {
            const next = new Set(current)
            if (!next.delete(index)) next.add(index)
            return next
          })
        }
        onClear={() => {
          setFameFilter(new Set())
          setEraFilter(new Set())
        }}
        fameCounts={facetCounts.fame}
        eraCounts={facetCounts.era}
      />
  )

  const searchPanel = (
    <div className="search-panel" ref={searchPanelRef}>
      <div className="search-box">
        <Search size={17} className="search-icon" />
        <input
          ref={searchInputRef}
          aria-label="Search artists"
          placeholder="Find an artist..."
          value={searchQuery}
          role="combobox"
          aria-expanded={searchOpen && displayedResults.length > 0}
          aria-controls="search-results"
          aria-autocomplete="list"
          aria-activedescendant={
            searchOpen && displayedResults[searchActive] ? `search-result-${searchActive}` : undefined
          }
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setSearchQuery(event.target.value)
            setSearchActive(0)
            setSearchOpen(true)
          }}
          onFocus={() => setSearchOpen(true)}
          onKeyDown={(event) => {
            if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && displayedResults.length) {
              event.preventDefault()
              setSearchOpen(true)
              const step = event.key === 'ArrowDown' ? 1 : -1
              setSearchActive((index) => (index + step + displayedResults.length) % displayedResults.length)
            }
            if (event.key === 'Enter' && searchQuery.trim()) {
              // The list may lag one keystroke behind (deferred); Enter always answers
              // the query as typed.
              const query = searchQuery.trim()
              const current = deferredQuery === query ? displayedResults : searchArtists(query, SEARCH_LIMIT)
              const result = current[searchActive] ?? current[0]
              if (result) {
                track('search_used', result.id, { how: 'enter' })
                flyToBand(resultToBand(result))
              }
            }
            if (event.key === 'Escape') setSearchOpen(false)
          }}
        />
        {searchQuery ? (
          <button className="search-clear" onClick={clearSearch} aria-label="Clear search">
            <X size={15} />
          </button>
        ) : (
          <span className="search-shortcut">{IS_APPLE ? '⌘ K' : 'Ctrl K'}</span>
        )}
      </div>
      {searchOpen && searchQuery.trim() && (
        <div className="search-results" id="search-results" role="listbox">
          {displayedResults.length ? (
            displayedResults.map((band, index) => (
              <button
                className={`search-result ${index === searchActive ? 'active' : ''}`}
                key={band.id}
                id={`search-result-${index}`}
                role="option"
                aria-selected={index === searchActive}
                onMouseEnter={() => setSearchActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  track('search_used', band.id, { how: 'click' })
                  flyToBand(resultToBand(band))
                }}
              >
                <span
                  className="result-dot"
                  style={{
                    backgroundColor: rgb(familyOf(bandsById.get(band.id)?.f).color),
                  }}
                />
                <span className="result-copy">
                  <strong>
                    <HighlightedName name={band.name} query={deferredQuery} />
                    {band.alias && (
                      <span className="result-alias">
                        {' '}
                        <HighlightedName name={band.alias} query={deferredQuery} />
                      </span>
                    )}
                  </strong>
                  <span>{searchDetail(band, bandsById.get(band.id))}</span>
                </span>
                {bandsById.get(band.id) && (
                  <span className="result-tier">
                    {
                      popularityTier(
                        bandsById.get(band.id)!.fp,
                        familyOf(bandsById.get(band.id)!.f).label,
                      ).label
                    }
                  </span>
                )}
                <ArrowUpRight size={14} className="result-arrow" />
              </button>
            ))
          ) : (
            <div className="no-results">
              {loadError
                ? 'The artists couldn’t be loaded, so search isn’t working yet.'
                : loading
                  ? 'Loading the artists…'
                  : 'No artists found. Try another spelling.'}
            </div>
          )}
        </div>
      )}
    </div>
  )

  return (
    <main className={`app-shell ${arrivalNote && !welcomeOpen ? 'has-arrival-note' : ''}`}>
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <header className="topbar">
        <a
          className="brand"
          href="/"
          aria-label="My Music Universe home"
          onClick={(event) => {
            // A new tab or window (modifier keys) is left to the browser.
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
            event.preventDefault()
            goHome()
          }}
        >
          <span className="brand-mark">
            <AudioLines size={18} strokeWidth={2.2} />
          </span>
          <span className="brand-copy">
            <span className="brand-name">My Music Universe</span>
          </span>
        </a>
        {!isMobile && <div className="topbar-search">{searchPanel}</div>}
        <div className="topbar-meta">
          <span className="meta-number">{bands.length ? bands.length.toLocaleString() : '—'}</span>
          <span className="meta-label">artists mapped</span>
          <span className="topbar-meta-divider" />
          <button
            className={`about-button taste-button ${tasteOpen ? 'active' : ''}`}
            onClick={() => (tasteOpen && !selectedBand ? closeTaste() : openTaste())}
            aria-pressed={tasteOpen}
            aria-label="Find my taste centre"
            title="Find my taste centre (T)"
          >
            <Crosshair size={13} />
            <span className="topbar-label">Taste centre</span>
          </button>
          <button
            className="about-button"
            onClick={() => setAboutOpen(true)}
            aria-label="About this map"
          >
            <Info size={13} />
            <span className="topbar-label">About this map</span>
          </button>
          {SHOW_FAME_HEIGHT_TOGGLE && viewMode === '3d' && (
            <button
              className={`fame-toggle ${fameHeight ? 'active' : ''}`}
              aria-pressed={fameHeight}
              onClick={() => setFameHeight((on) => !on)}
              title="Lift artists above the globe by fame: legends float, underground artists stay on the surface"
            >
              <span className="fame-toggle-dot" />
              <span className="topbar-label">Fame height</span>
            </button>
          )}
          {SHOW_MAP_VIEW_TOGGLE && (
            <div className="view-toggle" role="group" aria-label="Map view">
              {(['2d', '3d'] as const).map((mode) => (
                <button
                  key={mode}
                  className={`view-toggle-option ${viewMode === mode ? 'active' : ''}`}
                  aria-pressed={viewMode === mode}
                  onClick={() => switchView(mode)}
                >
                  {mode.toUpperCase()}
                </button>
              ))}
            </div>
          )}
          {auth.user ? (
            <div className="account-menu-wrap" ref={accountWrapRef}>
              <button
                className="account-avatar"
                onClick={() => setAccountOpen((open) => !open)}
                aria-label="Account"
                aria-haspopup="menu"
                aria-expanded={accountOpen}
                title={auth.user.email ?? 'Account'}
              >
                {typeof auth.user.user_metadata?.avatar_url === 'string' ? (
                  <img src={auth.user.user_metadata.avatar_url} alt="" referrerPolicy="no-referrer" />
                ) : (
                  <span>{(auth.user.email ?? '?').charAt(0).toUpperCase()}</span>
                )}
              </button>
              {accountOpen && (
                <div className="account-menu" role="menu">
                  <div className="account-email">{auth.user.email}</div>
                  <div className="account-count">
                    {favourites.ids.size} favourite{favourites.ids.size === 1 ? '' : 's'}
                  </div>
                  <button
                    role="menuitem"
                    className="account-signout"
                    onClick={() => {
                      setAccountOpen(false)
                      setGenreFilter((current) => (current?.kind === 'favourites' ? null : current))
                      void auth.signOut()
                    }}
                  >
                    <LogOut size={13} />
                    Sign out
                  </button>
                  <a className="account-privacy" href="/privacy.html">
                    Privacy policy
                  </a>
                </div>
              )}
            </div>
          ) : (
            auth.available &&
            !auth.loading && (
              <div className="account-menu-wrap" ref={accountWrapRef}>
                <button
                  className={`account-avatar is-guest ${accountOpen ? 'open' : ''}`}
                  onClick={() => setAccountOpen((open) => !open)}
                  aria-label="Account"
                  aria-haspopup="menu"
                  aria-expanded={accountOpen}
                  title="Account"
                >
                  <UserRound size={15} />
                </button>
                {accountOpen && (
                  <div className="account-menu" role="menu">
                    <div className="account-count">Sign in with Google to save favourite artists</div>
                    <button
                      role="menuitem"
                      className="account-signout account-signin"
                      onClick={() => {
                        setAccountOpen(false)
                        void auth.signIn()
                      }}
                    >
                      <LogIn size={13} />
                      Sign in
                    </button>
                    <a className="account-privacy" href="/privacy.html">
                      Privacy policy
                    </a>
                  </div>
                )}
              </div>
            )
          )}
        </div>
      </header>

      <section
        ref={mapStageRef}
        className={`map-stage ${selectedBand || tasteOpen ? 'has-side-panel' : ''}`}
        aria-label="Interactive artist similarity map"
      >
        <div className="map-grid" />
        <div className="map-vignette" />
        <div className="map-crosshair crosshair-one" />
        <div className="map-crosshair crosshair-two" />

        {loading && (
          <div className="loading-state" role="status">
            <span className="loading-orbit">
              <span />
            </span>
            <span>{loadProgress === 1 ? 'Drawing the map…' : 'Gathering the constellation…'}</span>
            <span
              className="loading-progress"
              role="progressbar"
              aria-label="Loading the artist map"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={loadProgress === null ? undefined : Math.round(loadProgress * 100)}
            >
              <span
                className={loadProgress === null ? 'indeterminate' : undefined}
                style={loadProgress === null ? undefined : { transform: `scaleX(${loadProgress})` }}
              />
            </span>
            {loadProgress !== null && <span className="loading-percent">{Math.round(loadProgress * 100)}%</span>}
          </div>
        )}
        {loadError && (
          <div className="load-error" role="alert">
            <strong>Couldn’t load the music map</strong>
            <span>{loadError}</span>
            <button className="live-retry" onClick={retryLoad}>
              Try again
            </button>
          </div>
        )}
        {!loading && !loadError && viewMode === '3d' && (!globePositions || !globeViewState) && (
          <div className={globeError ? 'load-error' : 'loading-state'} role={globeError ? 'alert' : 'status'}>
            {globeError ? (
              <>
                <strong>Couldn’t load the globe</strong>
                <span>{globeError}</span>
                <button className="live-retry" onClick={retryLoad}>
                  Try again
                </button>
              </>
            ) : (
              <>
                <span className="loading-orbit">
                  <span />
                </span>
                <span>Wrapping the universe into a globe…</span>
              </>
            )}
          </div>
        )}
        {viewMode === '3d' && stars && globeViewState && (
          // Stars behind the globe, drifting a little as it turns (lib/starfield).
          <div
            className="globe-stars"
            aria-hidden="true"
            style={{
              backgroundImage: `url(${stars.near.url}), url(${stars.far.url})`,
              backgroundSize: `${stars.near.width}px ${stars.near.height}px, ${stars.far.width}px ${stars.far.height}px`,
              backgroundPosition: starOffsets(skyLongitude(globeViewState.longitude), globeViewState.latitude),
              '--globe-limb': `${globeLimb.toFixed(1)}px`,
              // Echoes' dots float above the globe: keep the stars clear of them.
              '--star-clear': 1 + 0.3 * (1 - morph),
            } as CSSProperties}
          />
        )}
        {viewMode === '3d' && globeLimb > 0 && (
          // Light from the globe's edge, fading out into the sky.
          <div
            className="globe-glow"
            aria-hidden="true"
            style={{ width: 2 * GLOW_REACH * globeLimb, height: 2 * GLOW_REACH * globeLimb }}
          />
        )}
        {viewMode === '3d' && universePositions && globeViewState && (
          <div className="globe-switch" role="group" aria-label="Globe">
            {(
              [
                ['universe', 'Echoes'],
                ['world', 'Origins'],
              ] as const
            ).map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                className={`globe-switch-option ${globeKind === kind ? 'active' : ''}`}
                aria-pressed={globeKind === kind}
                onClick={() => void switchGlobe(kind)}
              >
                {kind === 'world' && worldLoading ? 'Loading…' : label}
              </button>
            ))}
            <span className={`globe-switch-thumb ${globeKind}`} aria-hidden="true" />
          </div>
        )}
        {viewMode === '3d' && globeKind === 'world' && globeViewState && (
          <button
            type="button"
            className={`globe-compass ${northUp ? 'north-up' : 'free'}`}
            aria-pressed={northUp}
            aria-label={northUp ? 'North up: on. Switch to free rotation' : 'Free rotation: on. Switch to north up'}
            title={northUp ? 'North up — click for free rotation' : 'Free rotation — click for north up'}
            onClick={toggleNorthUp}
          >
            <svg
              viewBox="0 0 40 40"
              aria-hidden="true"
              style={{ transform: `rotate(${northAngle(globeViewState, stageSize.width, stageSize.height)}deg)` }}
            >
              <path className="globe-compass-north" d="M20 5 L25.5 20 L14.5 20 Z" />
              <path className="globe-compass-south" d="M20 35 L25.5 20 L14.5 20 Z" />
              <circle cx="20" cy="20" r="2" />
            </svg>
          </button>
        )}
        {worldError && (
          <div className="globe-switch-error" role="alert">
            {worldError}
            <button aria-label="Dismiss" onClick={() => setWorldError('')}>
              <X size={13} />
            </button>
          </div>
        )}
        {anyFilterActive && !loading && !(isMobile && (selectedBand || tasteOpen)) && (
          <div className={`filter-count ${matchCount ? '' : 'is-empty'}`} role="status">
            {matchCount ? (
              `${matchCount.toLocaleString()} ${matchCount === 1 ? 'artist matches' : 'artists match'}` +
              (genreFilter?.kind === 'genre' ? ` · ${genreFilter.value}` : '')
            ) : (
              <>
                No artists match these filters.
                <button onClick={clearAllFilters}>Clear all</button>
              </>
            )}
          </div>
        )}
        {!loading && !loadError && (viewMode === '2d' || (globePositions && globeViewState)) && (
          <DeckGL
            key={viewMode === '3d' ? `3d-${deckRecovery.epoch}` : '2d'}
            views={viewMode === '3d' ? (worldNorthUp ? GLOBE_VIEW_NORTH_UP : GLOBE_VIEW) : MAP_VIEW}
            layers={viewMode === '3d' ? globeLayers : layers}
            viewState={viewMode === '3d' && globeViewState ? globeViewState : viewState}
            // A fingertip covers far more than a small dot: on touch screens a tap
            // selects the nearest artist within this many pixels.
            pickingRadius={isMobile ? 16 : 3}
            onHover={(info, event) => {
              // Touch has no hover: a finger landing on a dot (the first tap of a
              // double tap, or a double-tap-drag zoom) must not ring it as if selected.
              // deck.gl hovers from mouse events, which phones also send after a tap.
              const source = event?.srcEvent as PointerEvent | undefined
              if (source?.pointerType === 'touch' || touchedRecently()) {
                setHoveredBand((current) => (current ? null : current))
                return
              }
              // No new hover while the globe or map is moving: each one re-renders the
              // map, which made fast drags stutter. The card returns on the next pointer
              // move once the camera stops.
              if (cameraMovingRef.current) {
                setHoveredBand((current) => (current ? null : current))
                return
              }
              setHoveredBand(
                info.object
                  ? { band: info.object as MapPoint, x: info.x, y: info.y }
                  : null,
              )
            }}
            onClick={(info) => {
              // deck.gl's delayed click for the first tap of a double tap.
              if (!info.object || doubleTapZoom.isTapSuppressed()) return
              flyToBand(info.object as MapPoint)
            }}
            onAfterRender={() => {
              deckRecovery.noteRender()
            }}
            onInteractionStateChange={(state) => {
              noteCameraMoving(
                Boolean(
                  state.isDragging ||
                    state.isPanning ||
                    state.isZooming ||
                    state.isRotating ||
                    state.inTransition,
                ),
              )
            }}
            onViewStateChange={({ viewState: nextViewState, interactionState }) => {
              const userInput =
                interactionState.isDragging ||
                interactionState.isPanning ||
                interactionState.isZooming ||
                interactionState.isRotating
              if (userInput) noteCameraMoving(true)
              // The map moved under the pointer (a trackpad scroll or a camera flight
              // fires no pointer move), so the hover card would point at the wrong
              // place: hide it until the pointer moves again.
              setHoveredBand((current) => (current ? null : current))
              if (userInput) {
                // A real pan/zoom takes over from an in-progress camera flight.
                cancelFlight()
              } else if (flightRef.current !== null) {
                // Ignore deck.gl's own echoes (e.g. leftover scroll-zoom updates) mid-flight.
                return
              }
              if (viewMode === '3d') {
                const next = nextViewState as unknown as GlobeState
                // Never store a broken camera (it would freeze the globe for good).
                if (
                  ![next.longitude, next.latitude, next.zoom, next.bearing ?? 0].every(Number.isFinite)
                ) {
                  deckRecovery.rebuild('invalid camera')
                  return
                }
                deckRecovery.noteViewChange()
                setGlobeViewState(next)
              } else {
                setViewState(nextViewState as MapState)
              }
            }}
            style={{
              position: 'absolute',
              top: '0',
              right: '0',
              bottom: '0',
              left: '0',
              zIndex: '3',
            }}
          />
        )}

        <div className="map-instructions">
          <span className="pan-icon">
            <ArrowDownRight size={14} />
          </span>
          <span>{viewMode === '3d' ? 'Drag to rotate' : 'Drag to explore'}</span>
          <span className="instruction-dot">·</span>
          <span>Scroll to zoom</span>
        </div>

        {isMobile && searchPanel}

        {!isMobile && (
        <div className="filter-dock">
        <div className={`genre-legend ${legendOpen ? 'is-open' : 'is-closed'}`}>
          <button
            className="legend-heading"
            onClick={() => togglePanel('genres')}
            aria-expanded={legendOpen}
          >
            <span className="legend-heading-left">
              <SlidersHorizontal size={14} />
              <span>GENRES</span>
            </span>
            {legendOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
          </button>
          {legendOpen && (
            <div className="legend-list">
              {genreItems}
            </div>
          )}
          <div className="size-key" aria-label="Dot size shows popularity within the genre">
            <span className="size-key-dots" aria-hidden="true">
              <i style={{ width: 4, height: 4 }} />
              <i style={{ width: 7, height: 7 }} />
              <i style={{ width: 12, height: 12 }} />
            </span>
            <span>
              DOT SIZE · <b>underground</b> → <b>legend</b> of its genre
            </span>
          </div>
          <div className="legend-footer">
            <span className="legend-footer-line" />
            <span>CLICK TO ISOLATE · ▸ FOR SUBGENRES</span>
          </div>
        </div>

        {renderExplore(false)}
        {renderStage(false)}
        <div className={`festival-panel ${festivalsOpen ? 'is-open' : 'is-closed'}`}>
          <button
            className="legend-heading"
            onClick={() => togglePanel('festivals')}
            aria-expanded={festivalsOpen}
          >
            <span className="legend-heading-left">
              <Ticket size={14} />
              <span>FESTIVALS {festivals[0]?.edition ?? ''}</span>
            </span>
            <span className="festival-heading-right">
              {activeFestival && (
                <span className="festival-active-chip" title="Festival filter is on">
                  {activeFestival.name}
                </span>
              )}
              {festivalsOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </span>
          </button>
          {festivalsOpen && (
            <div className="legend-list festival-list">
              {festivalSection}
            </div>
          )}
          {festivalsOpen && (
            <div className="legend-footer">
              <span className="legend-footer-line" />
              <span>HIGHLIGHT ANNOUNCED ACTS · CLICK AGAIN TO CLEAR</span>
            </div>
          )}
        </div>
        <button
          className="clear-all-filters"
          onClick={clearAllFilters}
          disabled={!anyFilterActive}
          title={anyFilterActive ? 'Remove every filter' : 'No filters are on'}
        >
          <X size={13} />
          <span>Clear all filters</span>
        </button>
        </div>
        )}

        {isMobile && (
          <>
            <div className={`mobile-filter-bar ${selectedBand || tasteOpen ? 'is-hidden' : ''}`}>
              <button
                className={`mobile-filter-button ${anyFilterActive ? 'is-active' : ''}`}
                onClick={() => setFilterSheetOpen(true)}
              >
                <SlidersHorizontal size={16} />
                <span>Filters</span>
                {activeFilterTabs.size > 0 && (
                  <span className="mobile-filter-badge">{activeFilterTabs.size}</span>
                )}
              </button>
              {anyFilterActive && (
                <button className="mobile-filter-clear" onClick={clearAllFilters}>
                  Clear all
                </button>
              )}
            </div>
            <MobileFilterSheet
              open={filterSheetOpen}
              onClose={() => setFilterSheetOpen(false)}
              tab={filterTab}
              onTab={setFilterTab}
              activeTabs={activeFilterTabs}
              matchCount={matchCount}
              onClearAll={clearAllFilters}
              content={{
                genres: (
                  <div className="genre-legend is-open is-embedded">
                    <div className="legend-list">{genreItems}</div>
                  </div>
                ),
                explore: renderExplore(true),
                stage: renderStage(true),
                festivals: (
                  <div className="festival-panel is-open is-embedded">
                    <div className="legend-list festival-list">{festivalSection}</div>
                  </div>
                ),
              }}
            />
          </>
        )}

        {hoveredBand && !isMobile && (
          <div
            className="map-tooltip"
            style={{
              left: Math.min(hoveredBand.x + 10, window.innerWidth - 250),
              top: Math.max(hoveredBand.y - 8, 72),
            }}
          >
            <span className="tooltip-pulse" />
            <span className="tooltip-copy">
              <strong>{hoveredBand.band.name}</strong>
              <span>
                {hoveredBand.band.g} ·{' '}
                {popularityTier(hoveredBand.band.fp, familyOf(hoveredBand.band.f).label).label}
              </span>
            </span>
          </div>
        )}

        {tasteOpen && !selectedBand && (
          <TastePanel
            isMobile={isMobile}
            onClose={closeTaste}
            mode={sharedTaste ? 'shared' : 'own'}
            sharedCount={sharedTaste?.ids.length ?? 0}
            onOpenOwn={() => {
              leaveSharedTaste()
              focusTaste('all')
            }}
            authAvailable={auth.available}
            authLoading={auth.loading}
            signedIn={auth.user !== null}
            onSignIn={() => {
              try {
                window.sessionStorage.setItem(TASTE_RETURN_KEY, '1')
              } catch {
                // The panel just won't reopen after sign-in.
              }
              void auth.signIn()
            }}
            loaded={favourites.loaded}
            error={favourites.error}
            onRetry={favourites.retry}
            picks={tastePicks}
            centres={tasteCentres.map((centre) => ({ home: centre.home, count: centre.members.length }))}
            activeCentre={activeCentre}
            onChooseCentre={(index) => {
              setTasteActive(index)
              focusTaste(index)
              if (globeKind === 'world') void switchGlobe('universe')
            }}
            spread={tasteView.spread}
            nearby={tasteView.nearby}
            filters={nearFilters}
            onFilters={setNearFilters}
            stretch={tasteView.stretch}
            onAddPick={(bandId) => favourites.toggle(bandId)}
            onOpenArtist={flyToBand}
            onShowCentre={() => {
              focusTaste(tasteCentres.length > 1 ? activeCentre : 'all')
              if (globeKind === 'world') void switchGlobe('universe')
            }}
            onShare={() => void shareTaste()}
            shareNote={shareNote?.id === 'taste' ? shareNote.text : null}
          />
        )}
        <ArtistPanel
          band={selectedBand}
          panelRef={detailPanelRef}
          scrollRef={detailScrollRef}
          isMobile={isMobile}
          expanded={detailExpanded}
          setExpanded={setDetailExpanded}
          onClose={closeDetails}
          authAvailable={auth.available}
          signedIn={Boolean(auth.user)}
          favourites={favourites}
          onToggleFavourite={toggleFavourite}
          signInPrompt={signInPrompt}
          onDismissSignIn={() => setSignInPrompt(null)}
          shareNote={shareNote}
          onShare={(band) => void shareArtist(band)}
          metadata={selectedMetadata}
          loading={detailLoading}
          error={detailError}
          bioMetadata={bioMetadata}
          bio={bio}
          panelTab={panelTab}
          onTab={(tab) => selectedBand && setPanelTabState({ id: selectedBand.id, tab })}
          liveTotal={liveTotal}
          live={live}
          player={player}
          similar={nearestNeighbors}
          offOrigins={offOrigins}
          onShowOnEchoes={() => void switchGlobe('universe')}
          onRetry={() => selectedBand && void selectBand(selectedBand)}
          onOpenArtist={flyToBand}
        />

        <div className="map-credit">
          <span>ARTIST DATA: MUSICBRAINZ &amp; DISCOGS</span>
        </div>
      </section>
      {aboutOpen && <AboutPanel onClose={closeAbout} onShowGuide={showGuide} />}
      {arrivalNote && !welcomeOpen && (
        <div className="arrival-note" role="status">
          <span>
            {arrivalNote === 'welcome'
              ? 'My Music Universe maps 155,000 artists by sound: similar artists sit close together.'
              : 'That artist link isn’t on the map. Try searching for the name instead.'}
          </span>
          {arrivalNote === 'welcome' && (
            <button
              className="arrival-note-more"
              onClick={() => {
                setArrivalNote(null)
                setWelcomeOpen(true)
              }}
            >
              How it works
            </button>
          )}
          <button className="arrival-note-close" aria-label="Dismiss" onClick={dismissArrivalNote}>
            <X size={14} />
          </button>
        </div>
      )}
      {welcomeOpen && (
        <WelcomePanel onClose={closeWelcome} onOpenAbout={welcomeToAbout} isMobile={isMobile} />
      )}
      {/* Single shared element so only one preview plays at a time. */}
      <audio ref={player.audioRef} preload="none" />
    </main>
  )
}

export default App
