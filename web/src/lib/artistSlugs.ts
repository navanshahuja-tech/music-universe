/**
 * Artist page addresses (`/artist/<slug>`), for the artists that have one. The list,
 * public/artist_slugs.json ({slug: id}), comes from pipeline/build_artist_pages.py.
 * It is loaded once: straight away on an artist address, otherwise after the map.
 */
import { dataUrl } from '../dataUrl'

export type ArtistSlugs = { bySlug: Map<string, string>; byId: Map<string, string> }

let loading: Promise<ArtistSlugs> | null = null

export function loadArtistSlugs(): Promise<ArtistSlugs> {
  loading ??= fetch(dataUrl('artist_slugs.json'))
    .then((response) => {
      if (!response.ok) throw new Error(`artist_slugs.json: ${response.status}`)
      return response.json() as Promise<Record<string, string>>
    })
    .then((data) => {
      const bySlug = new Map(Object.entries(data))
      return { bySlug, byId: new Map([...bySlug].map(([slug, id]) => [id, slug])) }
    })
    .catch((error: unknown) => {
      loading = null
      throw error
    })
  return loading
}

/** The slug in an `/artist/<slug>` address, or null on any other page. */
export function slugFromPath(pathname: string): string | null {
  const match = /^\/artist\/([^/]+)\/?$/.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1]).normalize('NFC')
  } catch {
    return match[1]
  }
}

export const artistPath = (slug: string) => `/artist/${encodeURIComponent(slug)}`
