import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet } from '../functions/genre/[slug]'
import { genreNotFoundPage, renderGenrePage, renderGenresPage, type Genre } from '../functions/_lib/genrePage'
import { fetchGenreIntro } from '../functions/_lib/wikipedia'

const artist = (n: string, more = {}) => ({ n, s: n.toLowerCase().replace(/ /g, '-'), ...more })
const RNB: Genre = {
  name: 'r&b', slug: 'r-and-b', label: 'R&B', family: 'rnb', total: 1234,
  countries: [['US', 900], ['GB', 100]],
  top: [artist('Ciara', { t: 'p', c: 'US', b: 1985 }), artist('A <b>'), artist('王菲', { e: 'Faye Wong', t: 'g', b: 1990 })],
  newer: [artist('One')],
  places: [{ c: 'GB', artists: [artist('Local')] }],
  related: ['soul', 'no page'],
  updated: '2026-12-27',
}
const SOUL: Genre = { ...RNB, name: 'soul', slug: 'soul', label: 'soul', related: [] }

const summary = (extract: string) => Response.json({ type: 'standard', extract })

describe('genre pages', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('lists the artists, with links to them, the globe and related genres', () => {
    const html = renderGenrePage(RNB, [RNB, SOUL], { text: 'R&B is music.', url: 'https://en.wikipedia.org/wiki/R' })
    expect(html).toContain('<title>R&amp;B artists: 3 of the best known | My Music Universe</title>')
    expect(html).toContain('<link rel="canonical" href="https://www.mymusicuniverse.com/genre/r-and-b" />')
    expect(html).toContain('<a href="/artist/ciara">Ciara</a><small>United States, born 1985</small>')
    expect(html).toContain('王菲 (Faye Wong)</a><small>formed in 1990</small>')
    expect(html).toContain('of the 1,234 R&amp;B artists')
    // The artists come before the Wikipedia text.
    expect(html.indexOf('R&amp;B is music.')).toBeGreaterThan(html.indexOf('/artist/local'))
    expect(html).toContain('href="/?genre=r%26b"')
    expect(html).toContain('More R&amp;B artists from the United Kingdom')
    expect(html).toContain('<a href="/genre/soul">Soul</a>')
    expect(html).not.toContain('no page')
    expect(html).not.toContain('<b>')
    const data = JSON.parse(/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1])
    expect(data['@graph'][1].itemListElement[0].url).toBe('https://www.mymusicuniverse.com/artist/ciara')
  })

  it('lists every genre, and keeps unknown ones out of search results', () => {
    expect(renderGenresPage([RNB, SOUL])).toContain('<a href="/genre/r-and-b">R&amp;B</a>')
    expect(genreNotFoundPage()).toContain('content="noindex"')
  })

  it('takes only a Wikipedia article about music', async () => {
    const answers: Record<string, () => Response> = {
      House_music: () => summary('House is a genre of electronic dance music.'),
      Trance: () => summary('Trance is a state of mind.'),
    }
    vi.stubGlobal('fetch', async (url: string) => (answers[url.split('/').pop()!] ?? (() => new Response('', { status: 404 })))())
    expect((await fetchGenreIntro('house'))?.url).toBe('https://en.wikipedia.org/wiki/House_music')
    expect(await fetchGenreIntro('trance')).toBeNull()
  })

  it('answers with the page, a redirect to its one address, or 404', async () => {
    vi.stubGlobal('fetch', async () => Promise.reject(new Error('down')))
    const get = (slug: string) =>
      onRequestGet({
        request: new Request(`https://x/genre/${slug}`),
        env: { ASSETS: { fetch: async () => Response.json([RNB, SOUL]) } },
        params: { slug },
        waitUntil: () => {},
      })
    const page = await get('soul')
    expect(page.status).toBe(200)
    expect(page.headers.get('cache-control')).toContain('s-maxage=3600')
    const moved = await get('R-and-B')
    expect([moved.status, moved.headers.get('location')]).toEqual([301, 'https://x/genre/r-and-b'])
    expect((await get('nope')).status).toBe(404)
  })
})
