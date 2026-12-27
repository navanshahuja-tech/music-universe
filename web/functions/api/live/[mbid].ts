/**
 * GET /api/live/<musicbrainz id> — recent concerts and most-played songs from setlist.fm.
 *
 * Keeps the setlist.fm API key on the server (Pages secret SETLISTFM_API_KEY) and caches
 * each artist's summary at the edge: fresh for 24 hours, then refetched, with the old
 * copy (kept up to 7 days) served if setlist.fm fails or hits its rate limit.
 * setlist.fm allows a limited number of requests a day, so only artists we know are
 * looked up, and a failure is remembered for a minute instead of being asked again.
 */
import { queryBands, type BandsEnv } from '../../_lib/bands'
import { summarise, type LiveSummary, type SetlistPage } from '../../_lib/setlists'

type Env = BandsEnv & {
  SETLISTFM_API_KEY?: string
  /** Test-only override of the setlist.fm API base URL. */
  SETLISTFM_BASE?: string
}

type Cached = LiveSummary | { status: 'empty' }
type Stored = { fetchedAt: number; body: Cached }

const FRESH_MS = 24 * 60 * 60 * 1000
/** A one-page summary (page 2 failed, e.g. rate limit) is refreshed after an hour. */
const PARTIAL_FRESH_MS = 60 * 60 * 1000
const KEEP_SECONDS = 7 * 24 * 60 * 60
const PAGE_GAP_MS = 600
/** How long a failure is remembered: for the artist, and for everyone after a 429. */
const ERROR_SECONDS = 60
const UPSTREAM_TIMEOUT_MS = 8000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const API_BASE = 'https://api.setlist.fm/rest/1.0'
const USER_AGENT = 'MyMusicUniverse/1.0 (https://www.mymusicuniverse.com)'

class UpstreamError extends Error {
  status: number
  constructor(status: number) {
    super(`setlist.fm ${status}`)
    this.status = status
  }
}

/** False only when the database says there is no such artist. */
async function isKnownArtist(env: Env, mbid: string): Promise<boolean> {
  try {
    const rows = await queryBands<unknown>(env, `select=id&id=eq.${mbid}`)
    return !Array.isArray(rows) || rows.length > 0
  } catch {
    return true
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      // The edge cache below does the caching; browsers keep a short copy of good
      // answers only, so Retry after an error always reaches the server.
      'cache-control': status < 400 ? 'public, max-age=300' : 'no-store',
    },
  })
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function fetchPage(env: Env, mbid: string, page: number): Promise<SetlistPage | null> {
  const base = env.SETLISTFM_BASE || API_BASE
  const response = await fetch(`${base}/artist/${mbid}/setlists?p=${page}`, {
    headers: {
      'x-api-key': env.SETLISTFM_API_KEY ?? '',
      accept: 'application/json',
      'user-agent': USER_AGENT,
    },
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new UpstreamError(response.status)
  return (await response.json()) as SetlistPage
}

async function fetchSummary(env: Env, mbid: string): Promise<{ body: Cached; partial: boolean }> {
  const first = await fetchPage(env, mbid, 1)
  if (!first || !Array.isArray(first.setlist) || !first.setlist.length) {
    return { body: { status: 'empty' }, partial: false }
  }
  const pages = [first]
  let partial = false
  if ((first.total ?? 0) > (first.itemsPerPage ?? 20)) {
    await sleep(PAGE_GAP_MS)
    try {
      const second = await fetchPage(env, mbid, 2)
      if (second) pages.push(second)
    } catch {
      // One page is still a useful (smaller) sample, but try again sooner.
      partial = true
    }
  }
  return { body: summarise(pages), partial }
}

export const onRequestGet = async (context: {
  request: Request
  env: Env
  params: { mbid?: string | string[] }
  waitUntil: (promise: Promise<unknown>) => void
}): Promise<Response> => {
  const raw = context.params.mbid
  const mbid = (Array.isArray(raw) ? raw[0] : raw ?? '').toLowerCase()
  if (!UUID.test(mbid)) return json({ status: 'error', retryable: false, message: 'Bad artist id' }, 400)
  if (!context.env.SETLISTFM_API_KEY) return json({ status: 'unavailable' }, 503)

  const cache = (globalThis.caches as unknown as { default: Cache }).default
  // v2: summaries gained `upcoming`; older cached copies are not reused.
  const cacheKey = new Request(`https://cache.internal/live/v2/${mbid}`)
  let stored: Stored | null = null
  try {
    const hit = await cache.match(cacheKey)
    if (hit) stored = (await hit.json()) as Stored
  } catch {
    stored = null
  }
  if (stored && Date.now() - stored.fetchedAt < FRESH_MS) {
    return json({ ...stored.body, cached: true, stale: false, fetchedAt: stored.fetchedAt })
  }

  let reason = 'failed a moment ago'
  const failed = () =>
    stored
      ? json({ ...stored.body, cached: true, stale: true, fetchedAt: stored.fetchedAt })
      : json({ status: 'error', retryable: true, reason }, 503)
  const errorKey = new Request(`https://cache.internal/live/v2/error/${mbid}`)
  const limitKey = new Request('https://cache.internal/live/v2/limited')
  const remember = (key: Request) =>
    context.waitUntil(cache.put(key, new Response('1', { headers: { 'cache-control': `public, max-age=${ERROR_SECONDS}` } })))
  try {
    if ((await cache.match(limitKey)) || (await cache.match(errorKey))) return failed()
  } catch {
    // The cache is only a saving; ask setlist.fm.
  }
  if (!stored && !(await isKnownArtist(context.env, mbid))) {
    return json({ status: 'error', retryable: false, message: 'Unknown artist' }, 404)
  }

  try {
    const { body, partial } = await fetchSummary(context.env, mbid)
    const fetchedAt = Date.now()
    // A partial summary is stored as if older, so it counts as fresh for an hour only.
    const record: Stored = { fetchedAt: partial ? fetchedAt - FRESH_MS + PARTIAL_FRESH_MS : fetchedAt, body }
    context.waitUntil(
      cache.put(
        cacheKey,
        new Response(JSON.stringify(record), {
          headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${KEEP_SECONDS}` },
        }),
      ),
    )
    return json({ ...body, cached: false, stale: false, fetchedAt })
  } catch (error: unknown) {
    // Without this, a refused key (403) looks the same as a busy setlist.fm.
    reason = error instanceof UpstreamError ? `setlist.fm ${error.status}` : 'setlist.fm unreachable'
    console.error('Concert lookup failed:', reason)
    remember(error instanceof UpstreamError && error.status === 429 ? limitKey : errorKey)
    return failed()
  }
}
