import { normalizeName } from './search'

/** Tags people add on MusicBrainz that say nothing about the sound. */
const NOT_A_SOUND = new Set([
  'single', 'album', 'ep', 'live', 'compilation', 'demo', 'artist', 'band', 'group', 'music',
  'british', 'english', 'american', 'canadian', 'australian', 'german', 'french', 'italian', 'swedish',
  'norwegian', 'finnish', 'danish', 'dutch', 'belgian', 'irish', 'scottish', 'welsh', 'japanese', 'russian',
  'uk', 'usa', 'seen live', 'favorites', 'favourites', 'male vocalists', 'female vocalists', 'fixme',
])

/** An artist's tags for "Music DNA": without years, release types or their own name. */
export function soundTags(tags: readonly string[], artistName: string): string[] {
  const own = normalizeName(artistName)
  const seen = new Set<string>()
  return tags.filter((tag) => {
    const key = normalizeName(tag)
    if (!key || key === own || NOT_A_SOUND.has(key) || /^\d{4}$/.test(key) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}
