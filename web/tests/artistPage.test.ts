import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { onRequestGet } from '../functions/artist/[slug]'
import {
  notFoundPage,
  pageDescription,
  renderArtistPage,
  toSimilar,
  structuredData,
  summaryLine,
  type ArtistRow,
} from '../functions/_lib/artistPage'
import { artistPath, slugFromPath } from '../src/lib/artistSlugs'

const INDEX = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

const OPETH: ArtistRow = {
  id: 'c14b4180-dc87-481e-b17a-64e4150f90f6',
  name: 'Opeth',
  type: 'Group',
  country: 'SE',
  begin_year: 1990,
  end_year: null,
  ended: false,
  primary_genre: 'progressive metal',
  wiki_title: 'Opeth',
  tags: ['progressive metal', 'death metal', 'opeth', '1990', 'swedish', 'art rock'],
  city: 'Stockholm',
}
const SIMILAR = [
  { name: 'Katatonia', slug: 'katatonia' },
  { name: 'Porcupine Tree', slug: 'porcupine-tree' },
  { name: 'Unlinked & Co', slug: null },
]

describe('artist page', () => {
  it('describes the artist in one line', () => {
    expect(summaryLine(OPETH)).toBe('Progressive metal band from Sweden, formed in 1990.')
    expect(summaryLine({ ...OPETH, type: 'Person', primary_genre: null, country: null })).toBe(
      'Artist, born 1990.',
    )
    expect(summaryLine({ ...OPETH, type: 'Person', ended: true, begin_year: 1947, end_year: 2016 })).toBe(
      'Progressive metal artist from Sweden (1947–2016).',
    )
    expect(summaryLine({ ...OPETH, ended: true, end_year: 2001 })).toBe(
      'Progressive metal band from Sweden, 1990–2001.',
    )
  })

  it('names similar artists in the description', () => {
    expect(pageDescription(OPETH, SIMILAR)).toContain('Artists like Opeth: Katatonia, Porcupine Tree, Unlinked & Co.')
  })

  it('fills in the title, description, canonical address, data and readable text', () => {
    const html = renderArtistPage(INDEX, OPETH, 'opeth', SIMILAR)
    expect(html).toContain('<title>Opeth: similar artists, songs &amp; setlists | My Music Universe</title>')
    expect(html).toContain('<link rel="canonical" href="https://www.mymusicuniverse.com/artist/opeth" />')
    expect(html).toContain('<meta property="og:url" content="https://www.mymusicuniverse.com/artist/opeth" />')
    expect(html).toContain('<h1 style="color: #dce8ed; font-size: 22px">Opeth</h1>')
    expect(html).toContain('<a href="/artist/porcupine-tree"')
    expect(html).toContain('<li>Unlinked &amp; Co</li>')
    expect(html).not.toContain('an interactive map of music</h1>')
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]
    expect(JSON.parse(json)).toMatchObject({ '@type': 'MusicGroup', name: 'Opeth', foundingDate: '1990' })
    // Everything else in the page (the app's scripts and styles) is left as it was.
    expect(html.match(/<script/g)?.length).toBe(INDEX.match(/<script/g)?.length)
  })

  it('escapes names and keeps structured data safe', () => {
    const tricky = { ...OPETH, name: 'AC/DC <script>"x"</script>', type: 'Person' }
    const html = renderArtistPage(INDEX, tricky, 'ac-dc', [])
    expect(html).toContain('<h1 style="color: #dce8ed; font-size: 22px">AC/DC &lt;script&gt;&quot;x&quot;&lt;/script&gt;</h1>')
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]
    expect(json).not.toContain('</script>')
    expect(JSON.parse(json)['@type']).toBe('Person')
    expect(structuredData(tricky, 'ac-dc').sameAs).toContain('https://en.wikipedia.org/wiki/Opeth')
  })

  it('keeps unknown artist addresses out of search results', () => {
    expect(notFoundPage(INDEX)).toContain('<meta name="robots" content="noindex" />')
  })
})

describe('the richer artist page', () => {
  const EARTH: ArtistRow = {
    ...OPETH,
    id: 'earth',
    name: 'Barren Earth',
    country: 'FI',
    begin_year: 2007,
    tags: ['Death Metal', 'progressive metal', 'folk metal'],
  }

  it('shows the bio with its source, sounds, home city and what similar artists share', () => {
    const html = renderArtistPage(INDEX, OPETH, 'opeth', [toSimilar(OPETH, EARTH, 'barren-earth')], {
      bio: { text: 'Opeth are a <band>.', url: 'https://en.wikipedia.org/wiki/Opeth' },
      more: [{ name: 'Katatonia', slug: 'katatonia' }],
    })
    expect(html).toContain('Opeth are a &lt;band&gt;. <a href="https://en.wikipedia.org/wiki/Opeth"')
    expect(html).toContain('<p>progressive metal, death metal, art rock</p>')
    expect(html).toContain('<p>Stockholm</p>')
    expect(html).toContain(
      'Barren Earth</a>: Progressive metal band from Finland, formed in 2007. In common with Opeth: progressive metal, death metal.</li>',
    )
    expect(html).toContain('<a href="/artist/katatonia"')
  })

  it('leaves out what is not known', () => {
    const html = renderArtistPage(INDEX, { ...OPETH, tags: null, city: null }, 'opeth', [])
    expect(html).not.toContain('<h2')
  })

  it('gives the English spelling of a name in another script', () => {
    const joe = { ...OPETH, name: '久石譲', english: 'Joe Hisaishi' }
    const html = renderArtistPage(INDEX, joe, 'joe', [toSimilar(OPETH, joe, null)])
    expect(html).toContain('<title>久石譲 (Joe Hisaishi): similar artists')
    expect(html).toContain('<li>久石譲 (Joe Hisaishi): ')
    expect(structuredData(joe, 'joe')).toMatchObject({ name: '久石譲', alternateName: 'Joe Hisaishi' })
  })

  it('gives a single year once', () => {
    expect(summaryLine({ ...OPETH, ended: true, begin_year: 1997, end_year: 1997 })).toMatch(/, 1997\.$/)
  })
})

describe('artist addresses', () => {
  it('reads and writes /artist/<slug>, including other scripts', () => {
    expect(slugFromPath('/artist/opeth')).toBe('opeth')
    expect(slugFromPath('/artist/opeth/')).toBe('opeth')
    expect(slugFromPath('/')).toBeNull()
    expect(slugFromPath('/artist/a/b')).toBeNull()
    expect(artistPath('坂本龍一')).toBe('/artist/%E5%9D%82%E6%9C%AC%E9%BE%8D%E4%B8%80')
    expect(slugFromPath(artistPath('坂本龍一'))).toBe('坂本龍一')
  })

  it('has a slug for every listed artist that is on the map', () => {
    const slugs = JSON.parse(readFileSync(new URL('../public/artist_slugs.json', import.meta.url), 'utf8')) as Record<string, string>
    const ids = new Set(
      (JSON.parse(readFileSync(new URL('../public/map_points.json', import.meta.url), 'utf8')) as { id: string }[]).map((p) => p.id),
    )
    const entries = Object.entries(slugs)
    expect(entries.length).toBeGreaterThan(20_000)
    expect(new Set(Object.values(slugs)).size).toBe(entries.length)
    expect(entries.every(([slug, id]) => slug.length > 0 && !slug.includes('/') && ids.has(id))).toBe(true)
    expect(slugs['opeth']).toBe('c14b4180-dc87-481e-b17a-64e4150f90f6')
  })
})

describe('/artist/<slug> handler', () => {
  afterEach(() => vi.unstubAllGlobals())
  const store = new Map<string, Response>()
  const ASSETS: Record<string, unknown> = {
    'artist_slugs.json': { opeth: OPETH.id },
    'genres.json': [{ name: 'death metal', slug: 'death-metal' }],
  }
  const page = async (build: string) => {
    const env = {
      ASSETS: {
        fetch: async (url: Request | string) =>
          String(url).endsWith('.json')
            ? Response.json(ASSETS[String(url).split('/').pop()!] ?? {})
            : new Response(INDEX.replace('/src/main.tsx', `/assets/index-${build}.js`)),
      },
    }
    const pending: Promise<unknown>[] = []
    const response = await onRequestGet({
      request: new Request('https://x/artist/opeth'),
      env,
      params: { slug: 'opeth' },
      waitUntil: (promise) => pending.push(promise),
    })
    await Promise.all(pending)
    return { status: response.status, text: await response.text(), headers: response.headers }
  }
  const stub = (answer: () => Response) => {
    store.clear()
    vi.stubGlobal('caches', {
      default: {
        match: async (request: Request) => store.get(request.url)?.clone(),
        put: async (request: Request, response: Response) => void store.set(request.url, response),
      },
    })
    vi.stubGlobal('fetch', vi.fn(async () => answer()))
  }

  it('never serves a page cached before a deploy', async () => {
    stub(() => Response.json({ artist: OPETH, similar: [], more: [{ id: OPETH.id, name: 'More' }, { id: 'no-page', name: 'Hidden' }] }))
    expect((await page('AAA')).text).toContain('/assets/index-AAA.js')
    expect((await page('BBB')).text).toContain('/assets/index-BBB.js')
  })

  it('still answers when Wikipedia is down, and tries again sooner', async () => {
    stub(() => Response.json({ artist: OPETH, similar: [], more: [{ id: OPETH.id, name: 'More' }, { id: 'no-page', name: 'Hidden' }] }))
    const answers = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).includes('wikipedia.org')) throw new Error('down')
      return answers(url, init)
    })
    const { status, headers, text } = await page('AAA')
    expect(status).toBe(200)
    expect(text).toContain('Stockholm')
    expect(text).toContain('>More</a>')
    expect(text).not.toContain('Hidden')
    expect(text).toContain('<a href="/genre/death-metal"')
    expect(headers.get('cache-control')).toContain('s-maxage=3600')
  })

  it('answers 503, uncached, when the database is down', async () => {
    stub(() => new Response('', { status: 500 }))
    const { status, headers } = await page('AAA')
    expect(status).toBe(503)
    expect(headers.get('cache-control')).toBe('no-store')
    expect(store.size).toBe(0)
  })
})
