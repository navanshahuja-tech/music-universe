import { describe, expect, it } from 'vitest'
import { buildSearchIndex, createSearcher, matchRange, prefixDistance, searchArtists } from '../src/lib/search'
import type { MapPoint } from '../src/mapLayers'

const band = (name: string, p: number) =>
  ({ id: name, name, g: 'rock', x: 0, y: 0, p }) as unknown as MapPoint
// Most popular first, as the app builds it.
const bands = [
  band('The Beatles', 2290),
  band('Pink Floyd', 1970),
  band('Radiohead', 1740),
  band('Metallica', 1500),
  band('AC/DC', 1400),
  band('Björk', 900),
  band('Children of Bodom', 400),
  band('Opeth', 300),
  band('Radio Moscow', 90),
  band('Floyd Cramer', 30),
  band('Dopethrone', 20),
  band('Rad', 10),
  band('Latinos y Metálicos', 40),
]
const index = buildSearchIndex(bands)
const names = (query: string, limit = 8) => searchArtists(index, query, limit).map((r) => r.name)

describe('searchArtists', () => {
  it('finds an artist from the first letters', () => {
    expect(names('rad')[0]).toBe('Radiohead')
    expect(names('r')).toContain('Radiohead')
  })
  it('puts exact names and name starts before matches inside the name', () => {
    expect(names('opeth')).toEqual(['Opeth', 'Dopethrone'])
  })
  it('matches a later word, and lets a much better known artist lead', () => {
    expect(names('floyd')).toEqual(['Pink Floyd', 'Floyd Cramer'])
    expect(names('bodom')).toEqual(['Children of Bodom'])
  })
  it('ignores a leading "the", case, accents and punctuation', () => {
    expect(names('beat')[0]).toBe('The Beatles')
    expect(names('the beat')[0]).toBe('The Beatles')
    expect(names('BJORK')).toEqual(['Björk'])
    expect(names('acdc')).toEqual(['AC/DC'])
    expect(names('ac/dc')).toEqual(['AC/DC'])
  })
  it('treats "&", "+" and "and" alike, with or without them', () => {
    const list = [band('Simon & Garfunkel', 900), band('Belle and Sebastian', 500), band('Florence + the Machine', 700)]
    const search = createSearcher(buildSearchIndex(list))
    const first = (query: string) => search(query, 8)[0]?.name
    for (const query of ['simon and garfunkel', 'simon & garfunkel', 'simon garfunkel', 'simon &', 'simon an']) {
      expect(first(query)).toBe('Simon & Garfunkel')
    }
    expect(first('belle & sebastian')).toBe('Belle and Sebastian')
    expect(first('florence and the machine')).toBe('Florence + the Machine')
    expect(first('florence the machine')).toBe('Florence + the Machine')
  })
  it('finds names with symbols or letters that are hard to type', () => {
    const list = [band('P!nk', 900), band('Ke$ha', 800), band('A$AP Rocky', 700), band('!!!', 90), band('MØL', 50)]
    const search = createSearcher(buildSearchIndex(list))
    expect(search('pink', 8)[0].name).toBe('P!nk')
    expect(search('p!nk', 8)[0].name).toBe('P!nk')
    expect(search('kesha', 8)[0].name).toBe('Ke$ha')
    expect(search('asap', 8)[0].name).toBe('A$AP Rocky')
    expect(search('!!!', 8)[0].name).toBe('!!!')
    expect(search('mol', 8)[0].name).toBe('MØL')
  })
  it('finds names in other scripts by their English spelling, once each', () => {
    const list = [band('Пётр Ильич Чайковский', 575), band('宇多田ヒカル', 240), band('Utada', 20)]
    const aliases = {
      'Пётр Ильич Чайковский': ['Pyotr Ilyich Tchaikovsky', 'Tchaikovsky Pyotr Ilyich'],
      宇多田ヒカル: ['Hikaru Utada', 'Utada Hikaru'],
    }
    const search = createSearcher(buildSearchIndex(list, aliases))
    const found = search('tchaikovsky', 8)
    expect(found.map((r) => r.name)).toEqual(['Пётр Ильич Чайковский'])
    expect(found[0].alias).toBe('Tchaikovsky Pyotr Ilyich')
    expect(search('tchaikovksy', 8)[0].name).toBe('Пётр Ильич Чайковский')
    expect(search('utada hik', 8).map((r) => r.name)).toEqual(['宇多田ヒカル'])
    expect(search('чайк', 8)).toHaveLength(1)
    expect(search('чайк', 8)[0].alias).toBeUndefined()
  })
  it('forgives typos, but does not pad good matches with them', () => {
    expect(names('metalica')[0]).toBe('Metallica')
    expect(names('radiohed')[0]).toBe('Radiohead')
    expect(names('metalic')[0]).toBe('Metallica')
    expect(names('radiohead')).toEqual(['Radiohead'])
  })
  it('returns nothing for a blank query and respects the limit', () => {
    expect(names('  ')).toEqual([])
    expect(names('r', 2)).toEqual(['Radiohead', 'Radio Moscow'])
  })
})

describe('createSearcher', () => {
  it('narrows as you type and gives the same answers as a fresh search', () => {
    const search = createSearcher(index)
    for (const query of ['r', 'ra', 'rad', 'radi', 'radio', 'radiom', 'r', 'me', 'met', 'metal']) {
      expect(search(query, 8).map((r) => r.name)).toEqual(names(query))
    }
  })
})

describe('prefixDistance', () => {
  it('measures edits against the closest start of the name', () => {
    expect(prefixDistance('metalica', 'metallica', 2)).toBe(1)
    expect(prefixDistance('radohead', 'radiohead', 1)).toBe(1)
    expect(prefixDistance('raidohead', 'radiohead', 1)).toBe(1) // swapped letters
    expect(prefixDistance('metal', 'radiohead', 1)).toBe(Infinity)
  })
})

describe('matchRange', () => {
  it('finds the matched letters in the original name', () => {
    expect(matchRange('Radiohead', 'rad')).toEqual([0, 3])
    expect(matchRange('Pink Floyd', 'floyd')).toEqual([5, 10])
    expect(matchRange('Björk', 'bjo')).toEqual([0, 3])
    expect(matchRange('Metallica', 'metalica')).toBeNull()
  })
})
