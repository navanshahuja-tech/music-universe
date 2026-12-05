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
/** Artists whose Live tab was already reported to analytics this visit. */
const tracked = new Set<string>()

async function load(mbid: string): Promise<LiveData> {
  const started = performance.now()
  const response = await fetch(`/api/live/${encodeURIComponent(mbid)}`, {
    headers: { accept: 'application/json' },
  })
  const body = (await response.json().catch(() => null)) as
    | (LiveData & { cached?: boolean })
    | { status: string }
    | null
  const ms = Math.round(performance.now() - started)
  const ok = response.ok && (body?.status === 'ok' || body?.status === 'empty')
  if (!tracked.has(mbid)) {
    tracked.add(mbid)
    track('live_tab_opened', mbid, {
      status: ok ? body!.status : 'error',
      cached: Boolean(body && 'cached' in body && body.cached),
      ms,
    })
  }
  if (!ok) throw new Error('Live data unavailable')
  const data = body as LiveData
  // Browsers may still hold a copy from before `upcoming` existed.
  if (data.status === 'ok' && !Array.isArray(data.upcoming)) return { ...data, upcoming: [] }
  return data
}

/**
 * setlist.fm summary for an artist, fetched only once `enabled` is true (the Live tab is
 * open), so no setlist.fm request is made for panels where nobody looks at it.
 */
export function useLiveData(mbid: string | null, enabled: boolean) {
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState<{ mbid: string; attempt: number } | null>(null)
  const [, setLoadedCount] = useState(0)

  const cached = mbid ? cache.get(mbid) : undefined
  useEffect(() => {
    if (!mbid || !enabled || cache.has(mbid)) return
    let current = true
    load(mbid).then(
      (data) => {
        cache.set(mbid, data)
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
