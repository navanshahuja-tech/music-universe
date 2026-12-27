import { firstSentences } from '../../src/lib/bio'

const TIMEOUT_MS = 3000

/**
 * The first sentences of an English Wikipedia article; null when there is nothing to
 * show. Throws when Wikipedia can't be reached, so the caller can try again sooner.
 */
export async function fetchBio(title: string): Promise<{ text: string; url: string } | null> {
  const path = encodeURIComponent(title.replace(/ /g, '_'))
  const response = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${path}`, {
    headers: { 'user-agent': 'MusicUniverse/1.0 (https://www.mymusicuniverse.com)', accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Wikipedia ${response.status}`)
  const summary = (await response.json()) as { type?: string; extract?: string }
  // Leaving out a pronunciation can leave a space before a comma or bracket.
  const text = summary.extract?.replace(/\s+([,;.)])/g, '$1').trim()
  if (!text || summary.type === 'disambiguation') return null
  return { text: firstSentences(text, 3, 600), url: `https://en.wikipedia.org/wiki/${path}` }
}
