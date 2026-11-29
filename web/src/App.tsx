import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DeckGL from '@deck.gl/react'
import { OrthographicView } from '@deck.gl/core'
import { supabase } from './lib/supabase'
import {
  ArrowDownRight,
  ArrowUpRight,
  AudioLines,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Compass,
  ExternalLink,
  Headphones,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import type { OrthographicViewState } from '@deck.gl/core'
import { createMapLayers, dotRadiusPixels, type MapPoint } from './mapLayers'
import { popularityTier, rankPopularity, type RawMapPoint } from './popularity'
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

type SearchResult = {
  id: string
  name: string
  primary_genre: string
  x: number
  y: number
  popularity: number
}

type BandMetadata = {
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
}

type HoveredBand = {
  band: MapPoint
  x: number
  y: number
}

type MapState = OrthographicViewState
type Rect = { left: number; top: number; right: number; bottom: number }

/** Floating UI that sits on top of the map; labels are never placed underneath it. */
const OVERLAY_SELECTOR =
  '.map-heading, .search-panel, .search-results, .genre-legend, .map-stats, .detail-panel.visible, .map-credit, .map-instructions'
const MAP_VIEW = new OrthographicView({
  id: 'music-map',
  controller: true,
  flipY: false,
})

function formatListeners(listeners: number): string {
  return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(
    listeners,
  )
}

const SEARCH_LIMIT = 6
const MAX_LABELS = 320
const MAX_TAGS = 24
const INITIAL_ZOOM = -1.55
/** Zoom used when jumping to an artist: close enough that neighbours read as separate dots. */
const FOCUS_ZOOM = 6.3
const FLIGHT_DURATION_MS = 1100
/** Bright "stars" on screen at the initial zoom; ×4 per zoom level (constant density). */
const STARS_AT_INITIAL_ZOOM = 2500

function normalizeName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleLowerCase()
    .trim()
}

const WIDE_CHARACTER = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/

/** Approximate 12px label width; CJK/Hangul glyphs are roughly twice as wide. */
function estimateLabelWidth(name: string): number {
  let width = 0
  for (const character of name) width += WIDE_CHARACTER.test(character) ? 12.5 : 6.6
  return width
}

const SUBGENRES_PER_FAMILY = 12
const SIMILAR_SHOWN = 6

function toSearchResult(band: MapPoint): SearchResult {
  return {
    id: band.id,
    name: band.name,
    primary_genre: band.g,
    x: band.x,
    y: band.y,
    popularity: band.p,
  }
}

/** Static fallback search over map_points.json: prefix matches first, then substrings. */
function searchLocal(
  index: ReadonlyArray<readonly [string, MapPoint]>,
  query: string,
  limit: number,
): SearchResult[] {
  const needle = normalizeName(query)
  if (!needle) return []
  const prefix: MapPoint[] = []
  const contains: MapPoint[] = []
  for (const [name, band] of index) {
    if (name.startsWith(needle)) {
      prefix.push(band)
      if (prefix.length >= limit) break
    } else if (contains.length < limit && name.includes(needle)) {
      contains.push(band)
    }
  }
  return [...prefix, ...contains].slice(0, limit).map(toSearchResult)
}

function isSearchResult(value: unknown): value is SearchResult {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return (
    typeof row.id === 'string' &&
    typeof row.name === 'string' &&
    typeof row.primary_genre === 'string' &&
    typeof row.x === 'number' &&
    typeof row.y === 'number' &&
    typeof row.popularity === 'number'
  )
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

function App() {
  const [bands, setBands] = useState<MapPoint[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])
  const [searchBusy, setSearchBusy] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [selectedBand, setSelectedBand] = useState<MapPoint | null>(null)
  const [selectedMetadata, setSelectedMetadata] = useState<BandMetadata | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [hoveredBand, setHoveredBand] = useState<HoveredBand | null>(null)
  const [genreFilter, setGenreFilter] = useState<GenreFilter>(null)
  const [expandedFamily, setExpandedFamily] = useState<string | null>(null)
  const [legendOpen, setLegendOpen] = useState(true)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const mapStageRef = useRef<HTMLElement>(null)
  const detailRequestRef = useRef(0)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [overlayRects, setOverlayRects] = useState<Rect[]>([])
  const [viewState, setViewState] = useState<MapState>({
    target: [0, 0, 0],
    zoom: INITIAL_ZOOM,
    minZoom: -2.5,
    maxZoom: 9,
  })

  useEffect(() => {
    let active = true
    fetch('/map_points.json')
      .then((response) => {
        if (!response.ok) throw new Error(`Could not load map_points.json (${response.status})`)
        return response.json() as Promise<RawMapPoint[]>
      })
      .then((data) => {
        if (!active) return
        const ranks = rankPopularity(data)
        setBands(
          data.map((point) => {
            const rank = ranks.get(point.id)
            return { ...point, s: rank?.sizeScore ?? 0, fp: rank?.familyPercentile ?? 0 }
          }),
        )
      })
      .catch((error: unknown) => {
        if (active) {
          setLoadError(error instanceof Error ? error.message : 'Could not load the artist map.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    const query = searchQuery.trim()
    if (!searchOpen || !query) return
    if (!supabase) return

    const client = supabase
    let active = true
    const timeout = window.setTimeout(async () => {
      setSearchResults([])
      setSearchBusy(true)
      setSearchError('')
      try {
        const { data, error } = await client.rpc('search_bands', {
          query_text: query,
          max_results: SEARCH_LIMIT,
        })
        if (!active) return
        if (error) {
          setSearchResults([])
          setSearchError(error.message)
        } else {
          setSearchResults(Array.isArray(data) ? data.filter(isSearchResult) : [])
        }
      } catch (error: unknown) {
        if (!active) return
        setSearchResults([])
        setSearchError(
          error instanceof Error ? error.message : 'The artist search request failed.',
        )
      } finally {
        if (active) setSearchBusy(false)
      }
    }, 220)

    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [searchOpen, searchQuery])

  const selectBand = useCallback(async (band: MapPoint) => {
    const requestId = ++detailRequestRef.current
    setSelectedBand(band)
    setSelectedMetadata(null)
    setDetailLoading(true)
    setDetailError('')
    setSearchQuery(band.name)
    setSearchOpen(false)
    setHoveredBand(null)

    const client = supabase
    if (!client) {
      setDetailLoading(false)
      setDetailError('Supabase is not configured for artist details.')
      return
    }

    try {
      const { data, error } = await client
        .from('bands')
        .select(
          'id, name, type, country, begin_year, end_year, ended, primary_genre, tags, x, y, popularity, similar_ids',
        )
        .eq('id', band.id)
        .single()

      if (requestId !== detailRequestRef.current) return
      if (error) {
        setDetailLoading(false)
        setDetailError(error.message)
        return
      }
      if (!data) {
        setDetailLoading(false)
        setDetailError('No metadata was found for this artist.')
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
      setDetailError(
        error instanceof Error ? error.message : 'The artist metadata request failed.',
      )
    }
  }, [])

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        searchInputRef.current?.focus()
        setSearchOpen(true)
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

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
    return bands
      .filter((band) => band.id !== selectedBand.id)
      .map((band) => ({
        band,
        distance: Math.hypot(band.x - selectedBand.x, band.y - selectedBand.y),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, SIMILAR_SHOWN)
      .map((entry) => entry.band)
  }, [bands, selectedBand, similarFromTags])

  // Re-measure overlays when they can move or appear (panels animate in, so twice).
  const searchResultsOpen = searchOpen && searchQuery.trim() !== ''
  useEffect(() => {
    const stage = mapStageRef.current
    if (!stage) return
    const measure = () => {
      const origin = stage.getBoundingClientRect()
      const rects: Rect[] = []
      stage.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR).forEach((element) => {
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
  }, [stageSize, selectedBand, legendOpen, expandedFamily, searchResultsOpen, loading])

  // Sorted once per dataset; reused by label placement and the static search fallback.
  // Ordered by size score (popularity within the genre), so each genre's legends
  // get labels and stay bright when zoomed out, not just globally popular artists.
  const bandsByPopularity = useMemo(
    () => [...bands].sort((a, b) => b.s - a.s || b.p - a.p || a.name.localeCompare(b.name)),
    [bands],
  )
  // Least popular first, so the big "legend" dots are drawn on top.
  const bandsDrawOrder = useMemo(() => [...bandsByPopularity].reverse(), [bandsByPopularity])
  const searchIndex = useMemo(
    () => bandsByPopularity.map((band) => [normalizeName(band.name), band] as const),
    [bandsByPopularity],
  )

  const visibleLabels = useMemo(() => {
    if (!stageSize.width || !stageSize.height) return []
    const targetX = viewState.target?.[0] ?? 0
    const targetY = viewState.target?.[1] ?? 0
    const zoom = typeof viewState.zoom === 'number' ? viewState.zoom : INITIAL_ZOOM
    const scale = 2 ** zoom
    const accepted: Rect[] = [...overlayRects]
    const labels: MapPoint[] = []

    for (const band of bandsByPopularity) {
      if (labels.length >= MAX_LABELS) break
      if (!matchesFilter(band, genreFilter)) continue
      const x = stageSize.width / 2 + (band.x - targetX) * scale
      const y = stageSize.height / 2 - (band.y - targetY) * scale
      if (x < 0 || y < 9 || x > stageSize.width || y > stageSize.height - 9) continue
      const width = Math.max(26, estimateLabelWidth(band.name))
      const left = x + dotRadiusPixels(band, zoom) + 4
      const box = { left, top: y - 9, right: left + width, bottom: y + 9 }
      if (
        box.right > stageSize.width ||
        accepted.some(
          (other) =>
            box.left < other.right + 8 &&
            box.right + 8 > other.left &&
            box.top < other.bottom + 5 &&
            box.bottom + 5 > other.top,
        )
      ) {
        continue
      }
      accepted.push(box)
      labels.push(band)
    }
    return labels
  }, [bandsByPopularity, genreFilter, overlayRects, stageSize, viewState.target, viewState.zoom])

  // Without Supabase (or when it fails) search falls back to the static map data.
  const useLocalSearch = !supabase || Boolean(searchError)
  const trimmedQuery = searchQuery.trim()
  const localResults = useMemo(
    () => (useLocalSearch && trimmedQuery ? searchLocal(searchIndex, trimmedQuery, SEARCH_LIMIT) : []),
    [searchIndex, trimmedQuery, useLocalSearch],
  )
  const displayedResults = useLocalSearch ? localResults : searchResults

  // Camera flights are animated here rather than with deck.gl view-state transitions,
  // which report the final zoom immediately and stall when React re-renders mid-flight.
  const flightRef = useRef<number | null>(null)
  const cancelFlight = useCallback(() => {
    if (flightRef.current !== null) cancelAnimationFrame(flightRef.current)
    flightRef.current = null
  }, [])
  useEffect(() => cancelFlight, [cancelFlight])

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

  const flyToBand = useCallback(
    (band: MapPoint) => {
      void selectBand(band)
      const zoom = typeof viewState.zoom === 'number' ? viewState.zoom : INITIAL_ZOOM
      flyTo(band.x, band.y, Math.max(FOCUS_ZOOM, zoom))
    },
    [flyTo, selectBand, viewState.zoom],
  )

  const currentZoom = typeof viewState.zoom === 'number' ? viewState.zoom : INITIAL_ZOOM
  // Quantized so the 75k-point attribute update only happens every half zoom level.
  const zoomStep = Math.round(currentZoom * 2) / 2
  const starThreshold = useMemo(() => {
    const stars = Math.round(STARS_AT_INITIAL_ZOOM * 4 ** (zoomStep - INITIAL_ZOOM))
    return stars >= bandsByPopularity.length ? -1 : bandsByPopularity[stars].s
  }, [bandsByPopularity, zoomStep])
  const selectedBandId = selectedBand?.id ?? null
  const hoveredBandId = hoveredBand?.band.id ?? null
  const layers = useMemo(
    () =>
      createMapLayers({
        bands: bandsDrawOrder,
        visibleLabels,
        filter: genreFilter,
        selectedBandId,
        hoveredBandId,
        zoom: currentZoom,
        starThreshold,
      }),
    [
      bandsDrawOrder,
      currentZoom,
      genreFilter,
      starThreshold,
      hoveredBandId,
      selectedBandId,
      visibleLabels,
    ],
  )

  const clearSearch = () => {
    setSearchQuery('')
    setSearchOpen(false)
  }

  const closeDetails = () => {
    detailRequestRef.current += 1
    setSelectedBand(null)
    setSelectedMetadata(null)
    setDetailLoading(false)
    setDetailError('')
  }

  return (
    <main className="app-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <header className="topbar">
        <a className="brand" href="#" aria-label="Sonic Atlas home">
          <span className="brand-mark">
            <AudioLines size={18} strokeWidth={2.2} />
          </span>
          <span className="brand-copy">
            <span className="brand-name">sonic atlas</span>
            <span className="brand-caption">a map of music taste</span>
          </span>
        </a>
        <div className="topbar-center">
          <span className="live-dot" />
          <span>LISTENING UNIVERSE</span>
          <span className="topbar-divider">/</span>
          <span className="topbar-soft">MUSICBRAINZ EDITION</span>
        </div>
        <div className="topbar-meta">
          <span className="meta-number">{bands.length ? bands.length.toLocaleString() : '—'}</span>
          <span className="meta-label">artists mapped</span>
          <span className="topbar-meta-divider" />
          <span className="map-coordinate">UMAP&nbsp; · &nbsp;2D</span>
        </div>
      </header>

      <section
        ref={mapStageRef}
        className="map-stage"
        aria-label="Interactive artist similarity map"
      >
        <div className="map-grid" />
        <div className="map-vignette" />
        <div className="map-crosshair crosshair-one" />
        <div className="map-crosshair crosshair-two" />

        {loading && (
          <div className="loading-state">
            <span className="loading-orbit">
              <span />
            </span>
            <span>Gathering the constellation…</span>
          </div>
        )}
        {loadError && (
          <div className="load-error" role="alert">
            <strong>Couldn’t load the music map</strong>
            <span>{loadError}</span>
          </div>
        )}
        {!loading && !loadError && (
          <DeckGL
            views={MAP_VIEW}
            layers={layers}
            viewState={viewState}
            onHover={(info) => {
              setHoveredBand(
                info.object
                  ? { band: info.object as MapPoint, x: info.x, y: info.y }
                  : null,
              )
            }}
            onClick={(info) => {
              if (info.object) void selectBand(info.object as MapPoint)
            }}
            onViewStateChange={({ viewState: nextViewState, interactionState }) => {
              const userInput =
                interactionState.isDragging ||
                interactionState.isPanning ||
                interactionState.isZooming ||
                interactionState.isRotating
              if (userInput) {
                // A real pan/zoom takes over from an in-progress camera flight.
                cancelFlight()
              } else if (flightRef.current !== null) {
                // Ignore deck.gl's own echoes (e.g. leftover scroll-zoom updates) mid-flight.
                return
              }
              setViewState(nextViewState as MapState)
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

        <div className="map-heading">
          <div className="eyebrow">
            <Sparkles size={12} />
            <span>SONIC LANDSCAPE</span>
          </div>
          <h1>Find your frequency.</h1>
          <p>Artists drift closer together as their sound and listeners align.</p>
        </div>

        <div className="map-instructions">
          <span className="pan-icon">
            <ArrowDownRight size={14} />
          </span>
          <span>Drag to explore</span>
          <span className="instruction-dot">·</span>
          <span>Scroll to zoom</span>
        </div>

        <div className="search-panel">
          <div className="search-box">
            <Search size={17} className="search-icon" />
            <input
              ref={searchInputRef}
              aria-label="Search artists"
              placeholder="Find an artist..."
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value)
                setSearchOpen(true)
              }}
              onFocus={() => setSearchOpen(true)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && displayedResults[0]) {
                  flyToBand(resultToBand(displayedResults[0]))
                }
                if (event.key === 'Escape') setSearchOpen(false)
              }}
            />
            {searchQuery ? (
              <button className="search-clear" onClick={clearSearch} aria-label="Clear search">
                <X size={15} />
              </button>
            ) : (
              <span className="search-shortcut">⌘ K</span>
            )}
          </div>
          {searchOpen && searchQuery.trim() && (
            <div className="search-results">
              {displayedResults.length ? (
                displayedResults.map((band) => (
                  <button
                    className="search-result"
                    key={band.id}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => flyToBand(resultToBand(band))}
                  >
                    <span
                      className="result-dot"
                      style={{
                        backgroundColor: rgb(familyOf(bandsById.get(band.id)?.f).color),
                      }}
                    />
                    <span className="result-copy">
                      <strong>{band.name}</strong>
                      <span>{band.primary_genre}</span>
                    </span>
                    <span className="result-listeners">{formatListeners(band.popularity)}</span>
                    <ArrowUpRight size={14} className="result-arrow" />
                  </button>
                ))
              ) : searchBusy && !useLocalSearch ? (
                <div className="no-results">Searching Supabase…</div>
              ) : (
                <div className="no-results">No artists found. Try another spelling.</div>
              )}
            </div>
          )}
          <div className="search-footnote">
            <span className="search-footnote-dot" />
            <span>
              Search across {bands.length.toLocaleString()} artists
              {useLocalSearch ? ' · offline index' : ''}
            </span>
          </div>
        </div>

        <div className="map-stats">
          <div className="stat-icon">
            <Compass size={16} />
          </div>
          <div>
            <span className="stat-value">{bands.length.toLocaleString()}</span>
            <span className="stat-label">artists in orbit</span>
          </div>
          <span className="stat-divider" />
          <div>
            <span className="stat-value">{familyStats.length}</span>
            <span className="stat-label">sound families</span>
          </div>
        </div>

        <div className={`genre-legend ${legendOpen ? 'is-open' : 'is-closed'}`}>
          <button
            className="legend-heading"
            onClick={() => setLegendOpen((open) => !open)}
            aria-expanded={legendOpen}
          >
            <span className="legend-heading-left">
              <SlidersHorizontal size={14} />
              <span>GENRE CONSTELLATIONS</span>
            </span>
            {legendOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
          </button>
          {legendOpen && (
            <div className="legend-list">
              <button
                className={`legend-item ${genreFilter === null ? 'active' : ''}`}
                onClick={() => setGenreFilter(null)}
              >
                <span className="legend-swatch all-swatch" />
                <span className="legend-name">All sounds</span>
                <span className="legend-count">{bands.length.toLocaleString()}</span>
              </button>
              {familyStats.map(({ family, count, genres }) => (
                <LegendFamily
                  key={family.id}
                  family={family}
                  count={count}
                  genres={genres}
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

        {hoveredBand && !selectedBand && (
          <div
            className="map-tooltip"
            style={{
              left: Math.min(hoveredBand.x + 16, window.innerWidth - 250),
              top: Math.max(hoveredBand.y - 54, 72),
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
            <span className="tooltip-listeners">{formatListeners(hoveredBand.band.p)}</span>
          </div>
        )}

        <aside className={`detail-panel ${selectedBand ? 'visible' : ''}`}>
          {selectedBand && (
            <>
              <div className="panel-topline">
                <span>
                  <span className="panel-live-dot" />
                  ARTIST SIGNAL
                </span>
                <button
                  className="panel-close"
                  aria-label="Close artist details"
                  onClick={closeDetails}
                >
                  <X size={17} />
                </button>
              </div>
              <div className="artist-identity">
                <div className="artist-art">
                  <span className="art-ring art-ring-one" />
                  <span className="art-ring art-ring-two" />
                  <span className="art-core">
                    <Headphones size={27} strokeWidth={1.5} />
                  </span>
                  <span className="art-spark art-spark-one" />
                  <span className="art-spark art-spark-two" />
                </div>
                <div className="artist-copy">
                  <span className="artist-kicker">CURRENTLY TUNED TO</span>
                  <h2>{selectedBand.name}</h2>
                  <span className="artist-genre">
                    <span
                      className="genre-dot"
                      style={{
                        backgroundColor: rgb(familyOf(selectedBand.f).color),
                      }}
                    />
                    {selectedBand.g}
                  </span>
                </div>
              </div>

              {detailLoading && (
                <div className="no-results" role="status">Loading full metadata from Supabase…</div>
              )}
              {detailError && (
                <div className="no-results" role="alert">{detailError}</div>
              )}

              {selectedMetadata && (
                <>
              <div className="listener-card">
                <div className="listener-card-top">
                  <span>POPULARITY SIGNAL</span>
                  <span className="signal-live">
                    <span />
                    MUSICBRAINZ
                  </span>
                </div>
                <div className="listener-total">{formatListeners(selectedMetadata.popularity)}</div>
                <div className="listener-caption">
                  <span>
                    {(() => {
                      const tier = popularityTier(
                        selectedBand.fp,
                        familyOf(selectedBand.f).label,
                      )
                      return `${tier.label} · ${tier.detail}`
                    })()}
                  </span>
                  <span className="signal-bars" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                </div>
              </div>

              <div className="detail-section">
                <div className="section-title">
                  <span>ARTIST DETAILS</span>
                  <span>{selectedMetadata.type || 'UNKNOWN TYPE'}</span>
                </div>
                <div className="listener-caption">
                  <span>{selectedMetadata.country || 'Country unknown'}</span>
                  <span>
                    {[selectedMetadata.begin_year, selectedMetadata.end_year]
                      .filter((year): year is number => year !== null)
                      .join(' – ') || 'Years unknown'}
                  </span>
                </div>
              </div>

              <div className="detail-section">
                <div className="section-title">
                  <span>SONIC DNA</span>
                  <span>{selectedMetadata.tags.length.toString().padStart(2, '0')} TAGS</span>
                </div>
                <div className="tag-list">
                  {selectedMetadata.tags.slice(0, MAX_TAGS).map((tag, index) => (
                    <span
                      className={`tag-pill ${index === 0 ? 'primary-tag' : ''}`}
                      key={`${index}-${tag}`}
                    >
                      {index === 0 && <span className="tag-spark">✳</span>}
                      {tag}
                    </span>
                  ))}
                  {selectedMetadata.tags.length > MAX_TAGS && (
                    <span className="tag-pill">+{selectedMetadata.tags.length - MAX_TAGS} more</span>
                  )}
                </div>
              </div>
                </>
              )}

              <div className="neighbor-section">
                <div className="section-title neighbor-title">
                  <span>SIMILAR ARTISTS</span>
                  <span>{similarFromTags.length ? 'BY SOUND TAGS' : 'NEARBY ON MAP'}</span>
                </div>
                <div className="neighbor-list">
                  {nearestNeighbors.map((band, index) => {
                    const color = familyOf(band.f).color
                    return (
                      <button
                        className="neighbor-row"
                        key={band.id}
                        onClick={() => flyToBand(band)}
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
                        <span className="neighbor-listeners">
                          {formatListeners(band.p)}
                        </span>
                        <ArrowUpRight size={14} className="neighbor-arrow" />
                      </button>
                    )
                  })}
                </div>
              </div>

              <a
                className="lastfm-link"
                href={`https://musicbrainz.org/artist/${encodeURIComponent(selectedBand.id)}`}
                target="_blank"
                rel="noreferrer"
              >
                <span className="lastfm-icon">mb</span>
                <span>Explore on MusicBrainz</span>
                <ExternalLink size={14} />
              </a>
              <div className="panel-coordinate">
                <span>POSITION IN THE ATLAS</span>
                <span>
                  {selectedBand.x.toFixed(1)} <i>/</i> {selectedBand.y.toFixed(1)}
                </span>
              </div>
            </>
          )}
        </aside>

        <div className="map-credit">
          <span className="credit-mark">S</span>
          <span>BUILT FROM LISTENING PATTERNS</span>
        </div>
      </section>
    </main>
  )
}

export default App
