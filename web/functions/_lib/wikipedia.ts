import { firstSentences } from '../../src/lib/bio'

const TIMEOUT_MS = 3000

export type Bio = { text: string; url: string }

/**
 * The first sentences of an English Wikipedia article; null when there is nothing to
 * show. Throws when Wikipedia can't be reached, so the caller can try again sooner.
 */
export async function fetchBio(title: string): Promise<Bio | null> {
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

/**
 * The same for a genre: "Rock music", then "Rock", unless `exact` gives the title. The
 * article must be about music, as names like "House" and "Trance" mean other things too.
 */
export async function fetchGenreIntro(name: string, exact = false): Promise<Bio | null> {
  const title = name.charAt(0).toUpperCase() + name.slice(1)
  let failure: unknown = null
  for (const candidate of exact ? [title] : [`${title} music`, title]) {
    try {
      const bio = await fetchBio(candidate)
      if (bio && /\b(music|musical|genre|subgenre|style of rock)\b/i.test(bio.text)) return bio
    } catch (error) {
      failure = error
    }
  }
  if (failure) throw failure
  return null
}
