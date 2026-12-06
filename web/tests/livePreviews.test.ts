import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchLivePreviews } from '../src/lib/itunes'

function song(artistName: string, trackName: string, id: number) {
  return {
    trackId: id,
    artistName,
    trackName,
    collectionName: 'Album',
    previewUrl: `https://audio.example/${id}.m4a`,
    trackViewUrl: `https://music.example/${id}`,
    artworkUrl100: 'https://art.example/100x100bb.jpg',
  }
}

/** iTunes answers by song title in the search term. */
const catalogue: Record<string, ReturnType<typeof song>[]> = {
  'Harmony Korine': [song('Steven Wilson', 'Harmony Korine', 1)],
  'Ancestral': [song('Someone Else', 'Ancestral', 2)],
  'Pariah': [song('Steven Wilson', 'Pariah', 3)],
  'Drive Home': [song('Steven Wilson', 'Drive Home', 4)],
  'Luminol': [song('Steven Wilson', 'Luminol', 5)],
}

afterEach(() => vi.unstubAllGlobals())

describe('fetchLivePreviews', () => {
  it('keeps setlist order, skips songs by other artists and stops at 3', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      const term = decodeURIComponent(new URL(url).searchParams.get('term') ?? '')
      const title = term.replace(/^Steven Wilson /, '')
      return new Response(JSON.stringify({ results: catalogue[title] ?? [] }))
    })
    const tracks = await fetchLivePreviews('Steven Wilson', [
      'Harmony Korine',
      'Ancestral',
      'Pariah',
      'Drive Home',
      'Luminol',
    ])
    expect(tracks.map((t) => t.trackName)).toEqual(['Harmony Korine', 'Pariah', 'Drive Home'])
    expect(tracks.every((t) => t.fromLive)).toBe(true)
  })

  it('returns nothing when no song has a preview', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ results: [] })))
    expect(await fetchLivePreviews('Nobody', ['A song'])).toEqual([])
  })
})
