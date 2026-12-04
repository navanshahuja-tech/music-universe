import { useCallback, useEffect, useState } from 'react'
import { track } from './track'

export type LiveShow = {
  date: string | null
  venue: string
  city: string
  country: string
  countryCode: string
  tour: string | null
  songs: number
  url: string | null
}

export type LiveSong = { name: string; count: number; cover: boolean; coverOf: string | null }

export type LiveData =
  | {
      status: 'ok'
      total: number
      sampleSize: number
      from: string | null
      to: string | null
      recent: LiveShow[]
      topSongs: LiveSong[]
      artistUrl: string | null
      statsUrl: string | null
    }
  | { status: 'empty' }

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
  return body as LiveData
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
