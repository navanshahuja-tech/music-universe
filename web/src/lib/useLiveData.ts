import { useCallback, useEffect, useState } from 'react'
import type { LiveSummary, RecentShow, TopSong } from '../../functions/_lib/setlists'
import { track } from './track'

// One definition of the /api/live response, shared with the Pages Function.
export type LiveShow = RecentShow
export type LiveSong = TopSong
export type LiveData = LiveSummary | { status: 'empty' }

export type LiveState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; data: LiveData }

/** Session cache: artist id -> summary from /api/live (errors are not cached). */
const cache = new Map<string, LiveData>()
/** Requests in flight, so the Live tab and the overview's fallback share one. */
const pending = new Map<string, Promise<LiveData>>()
/** Artists whose Live tab was already reported to analytics this visit. */
const tracked = new Set<string>()

/** Give up on a request that hangs, so the tab can offer Retry. */
const TIMEOUT_MS = 20_000

type Fetched = { data: LiveData | null; cached: boolean; ms: number }

async function request(mbid: string): Promise<Fetched> {
  const started = performance.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  const response = await fetch(`/api/live/${encodeURIComponent(mbid)}`, {
    headers: { accept: 'application/json' },
    signal: controller.signal,
  })
  const body = (await response.json().catch(() => null)) as
    | (LiveData & { cached?: boolean })
    | { status: string }
    | null
  clearTimeout(timer)
  const ms = Math.round(performance.now() - started)
  const cached = Boolean(body && 'cached' in body && body.cached)
  const data = body as LiveData | null
  const complete =
    data?.status === 'empty' ||
    (data?.status === 'ok' && Array.isArray(data.recent) && Array.isArray(data.topSongs))
  if (!response.ok || !data || !complete) return { data: null, cached, ms }
  // Browsers may still hold a copy from before `upcoming` existed.
  return { data: data.status === 'ok' && !Array.isArray(data.upcoming) ? { ...data, upcoming: [] } : data, cached, ms }
}

/** Reports the first Live tab view of an artist this visit. */
function reportTab(mbid: string, status: string, cached: boolean, ms: number) {
  if (tracked.has(mbid)) return
  tracked.add(mbid)
  track('live_tab_opened', mbid, { status, cached, ms })
}

/**
 * The artist's summary, from the session cache or /api/live. `fromTab`: the Live tab
 * asked (reported to analytics); otherwise the overview needs songs to preview.
 */
export function loadLiveData(mbid: string, fromTab = false): Promise<LiveData> {
  const known = cache.get(mbid)
  if (known) {
    if (fromTab) reportTab(mbid, known.status, true, 0)
    return Promise.resolve(known)
  }
  let shared = pending.get(mbid)
  if (!shared) {
    shared = request(mbid)
      .catch((): Fetched => ({ data: null, cached: false, ms: 0 }))
      .then(({ data, cached, ms }) => {
        if (data) cache.set(mbid, data)
        if (fromTab) reportTab(mbid, data ? data.status : 'error', cached, ms)
        if (!data) throw new Error('Live data unavailable')
        return data
      })
      .finally(() => pending.delete(mbid))
    pending.set(mbid, shared)
  } else if (fromTab) {
    void shared.then(
      (data) => reportTab(mbid, data.status, true, 0),
      () => reportTab(mbid, 'error', false, 0),
    )
  }
  return shared
}

/**
 * setlist.fm summary for an artist, fetched only once `enabled` is true (the Live tab is
 * open), so no setlist.fm request is made for panels where nobody looks at it. (The
 * overview also loads it, through loadLiveData, for artists iTunes has no previews for.)
 */
export function useLiveData(mbid: string | null, enabled: boolean) {
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState<{ mbid: string; attempt: number } | null>(null)
  const [, setLoadedCount] = useState(0)

  const cached = mbid ? cache.get(mbid) : undefined
  useEffect(() => {
    if (!mbid || !enabled) return
    if (cache.has(mbid)) {
      void loadLiveData(mbid, true) // only reports the tab view
      return
    }
    let current = true
    loadLiveData(mbid, true).then(
      () => {
        // The cache is outside React state; bump a counter so this hook re-renders.
        if (current) setLoadedCount((n) => n + 1)
      },
      () => {
        if (current) setFailed({ mbid, attempt })
      },
    )
    return () => {
      current = false
      // A failure only describes the attempt that made it: when the user leaves and
      // comes back (or retries), show loading again rather than the old error.
      setFailed((previous) => (previous?.mbid === mbid ? null : previous))
    }
  }, [attempt, enabled, mbid])

  let state: LiveState
  if (!mbid || !enabled) state = { status: 'idle' }
  else if (cached) state = { status: 'loaded', data: cached }
  else if (failed?.mbid === mbid && failed.attempt === attempt) state = { status: 'error' }
  else state = { status: 'loading' }

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { state, retry }
}

/** Show count for an artist already loaded this visit (for the tab badge). */
export function cachedLiveTotal(mbid: string): number | null {
  const data = cache.get(mbid)
  return data?.status === 'ok' ? data.total : data?.status === 'empty' ? 0 : null
}
