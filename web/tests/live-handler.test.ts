import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet } from '../functions/api/live/[mbid]'

const MBID = 'c14b4180-dc87-481e-b17a-64e4150f90f6'

/** Minimal stand-in for the Workers Cache API. */
function fakeCache() {
  const store = new Map<string, string>()
  return {
    store,
    match: async (request: Request) => {
      const body = store.get(request.url)
      return body === undefined ? undefined : new Response(body)
    },
    put: async (request: Request, response: Response) => {
      store.set(request.url, await response.text())
    },
  }
}

function setlistPage(total: number) {
  return {
    total,
    itemsPerPage: 20,
    setlist: [
      {
        eventDate: '11-11-2026',
        venue: { name: 'Arena', city: { name: 'Mexico City', country: { code: 'MX', name: 'Mexico' } } },
        sets: { set: [{ song: [{ name: 'Deliverance' }] }] },
      },
    ],
  }
}

const setlistCalls = (mock: { mock: { calls: unknown[][] } }) =>
  mock.mock.calls.filter(([url]) => String(url).includes('setlist.fm')).length

async function call() {
  const pending: Promise<unknown>[] = []
  const response = await onRequestGet({
    request: new Request(`https://x/api/live/${MBID}`),
    env: { SETLISTFM_API_KEY: 'test-key' },
    params: { mbid: MBID },
    waitUntil: (promise) => pending.push(promise),
  })
  await Promise.all(pending)
  return { response, body: (await response.json()) as Record<string, unknown> }
}

describe('/api/live handler', () => {
  let cache: ReturnType<typeof fakeCache>
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    cache = fakeCache()
    vi.stubGlobal('caches', { default: cache })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('rejects ids that are not UUIDs, without caching the error', async () => {
    const response = await onRequestGet({
      request: new Request('https://x/api/live/nope'),
      env: { SETLISTFM_API_KEY: 'k' },
      params: { mbid: 'nope' },
      waitUntil: () => {},
    })
    expect(response.status).toBe(400)
    expect(response.headers.get('cache-control')).toBe('no-store')
  })

  it('returns 503 with no-store when setlist.fm fails and nothing is cached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 429 })))
    const { response, body } = await call()
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toMatchObject({ status: 'error', retryable: true, reason: 'setlist.fm 429' })
  })

  it('stores a one-page summary as fresh for about an hour when page 2 fails', async () => {
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('p=1') ? Response.json(setlistPage(45)) : new Response('', { status: 429 }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const promise = call()
    await vi.runAllTimersAsync()
    const { body } = await promise
    expect(body.status).toBe('ok')
    const stored = JSON.parse([...cache.store.values()][0]) as { fetchedAt: number }
    const ageMs = Date.now() - stored.fetchedAt
    // Stored as 23 h old, so it is refreshed after one more hour.
    expect(ageMs).toBeGreaterThan(22.9 * 3600_000)
    expect(ageMs).toBeLessThan(23.1 * 3600_000)
  })

  it('serves a fresh cached copy without calling setlist.fm', async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json(setlistPage(1)))
    vi.stubGlobal('fetch', fetchMock)
    await call()
    const second = await call()
    expect(setlistCalls(fetchMock)).toBe(1)
    expect(second.body).toMatchObject({ status: 'ok', cached: true })
  })

  it('does not ask setlist.fm about an artist that is not ours', async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json([]))
    vi.stubGlobal('fetch', fetchMock)
    const { response } = await call()
    expect(response.status).toBe(404)
    expect(setlistCalls(fetchMock)).toBe(0)
  })

  it('remembers a failure for a moment instead of asking again', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response('', { status: 429 }))
    vi.stubGlobal('fetch', fetchMock)
    await call()
    const { response } = await call()
    expect(response.status).toBe(503)
    expect(setlistCalls(fetchMock)).toBe(1)
  })

  it('treats a 404 as no concerts', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })))
    const { body } = await call()
    expect(body).toMatchObject({ status: 'empty' })
  })
})
