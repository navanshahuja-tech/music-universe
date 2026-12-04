import { useEffect, useState } from 'react'

export type WikiBio = {
  /** Plain-text extract from the article summary (not yet shortened). */
  extract: string
  thumbnail: string | null
  url: string
}

type Entry = WikiBio | null

/** Session cache: title -> summary (null = no usable article). */
const cache = new Map<string, Entry>()
const inFlight = new Map<string, Promise<Entry>>()

const SUMMARY_URL = 'https://en.wikipedia.org/api/rest_v1/page/summary/'
const USER_AGENT = 'MusicUniverse/1.0 (https://www.mymusicuniverse.com)'

type Summary = {
  type?: string
  extract?: string
  thumbnail?: { source?: string }
  content_urls?: { desktop?: { page?: string } }
}

function fetchSummary(title: string): Promise<Entry> {
  const cached = inFlight.get(title)
  if (cached) return cached
  const request = fetch(`${SUMMARY_URL}${encodeURIComponent(title.replace(/ /g, '_'))}`, {
    headers: { 'Api-User-Agent': USER_AGENT },
  })
    .then(async (response) => {
      if (!response.ok) return null
      const summary = (await response.json()) as Summary
      const extract = summary.extract?.trim() ?? ''
      if (summary.type === 'disambiguation' || !extract) return null
      return {
        extract,
        thumbnail: summary.thumbnail?.source ?? null,
        url:
          summary.content_urls?.desktop?.page ??
          `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
      }
    })
    .then(
      (entry) => {
        cache.set(title, entry)
        return entry
      },
      // Network errors aren't cached: the next open of this artist retries.
      () => null,
    )
    .finally(() => inFlight.delete(title))
  inFlight.set(title, request)
  return request
}

export type WikiBioState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'wiki'; bio: WikiBio }
  | { status: 'none' }

/**
 * English Wikipedia summary for an artist's linked article. `title` undefined means
 * the artist's metadata hasn't loaded yet; null or '' means there is no article.
 */
export function useWikiBio(title: string | null | undefined): WikiBioState {
  const [result, setResult] = useState<{ title: string; entry: Entry } | null>(null)

  useEffect(() => {
    if (!title || cache.has(title)) return
    let active = true
    void fetchSummary(title).then((entry) => {
      if (active) setResult({ title, entry })
    })
    return () => {
      active = false
    }
  }, [title])

  if (title === undefined) return { status: 'idle' }
  if (!title) return { status: 'none' }
  const entry = cache.has(title)
    ? cache.get(title) ?? null
    : result?.title === title
      ? result.entry
      : undefined
  if (entry === undefined) return { status: 'loading' }
  return entry ? { status: 'wiki', bio: entry } : { status: 'none' }
}
