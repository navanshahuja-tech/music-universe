import { describe, expect, it } from 'vitest'
import {
  isoDate,
  playedSongs,
  songKey,
  statsUrl,
  summarise,
  type Setlist,
  type SetlistPage,
} from '../functions/_lib/setlists'

const TODAY = '2026-12-05'

function show(date: string, songs: string[], extra: Partial<Setlist> = {}): Setlist {
  return {
    eventDate: date,
    url: `https://www.setlist.fm/setlist/x/${date}.html`,
    venue: { name: 'Hall', city: { name: 'Stockholm', country: { code: 'SE', name: 'Sweden' } } },
    artist: { name: 'Opeth', url: 'https://www.setlist.fm/setlists/opeth-1bd6b5d8.html' },
    sets: { set: [{ song: songs.map((name) => ({ name })) }] },
    ...extra,
  }
}

describe('isoDate', () => {
  it('converts setlist.fm dates', () => {
    expect(isoDate('23-08-2026')).toBe('2026-08-23')
  })
  it('rejects impossible or malformed dates', () => {
    expect(isoDate('00-00-2026')).toBeNull()
    expect(isoDate('31-13-2026')).toBeNull()
    expect(isoDate('2026-08-23')).toBeNull()
    expect(isoDate(undefined)).toBeNull()
    expect(isoDate(20260823)).toBeNull()
  })
})

describe('songKey', () => {
  it('merges case, quote, dash, ampersand and punctuation variants', () => {
    expect(songKey('Ghost of Perdition')).toBe(songKey('ghost of perdition!'))
    expect(songKey('Don’t Stop')).toBe(songKey("Don't Stop"))
    expect(songKey('Rock & Roll')).toBe(songKey('Rock and Roll'))
    expect(songKey('Café – Live')).toBe(songKey('cafe - live'))
  })
})

describe('playedSongs', () => {
  it('skips tape entries, blanks and malformed data', () => {
    const setlist = {
      sets: {
        set: [
          { song: [{ name: 'Intro', tape: true }, { name: '  ' }, { name: 'Deliverance' }, { name: 42 }] },
          { song: 'not a list' },
          null,
        ],
      },
    } as unknown as Setlist
    expect(playedSongs(setlist).map((song) => song.name)).toEqual(['Deliverance'])
    expect(playedSongs({ sets: { set: {} } } as unknown as Setlist)).toEqual([])
  })
})

describe('statsUrl', () => {
  it('turns the artist setlists URL into the stats URL', () => {
    expect(statsUrl('https://www.setlist.fm/setlists/opeth-1bd6b5d8.html')).toBe(
      'https://www.setlist.fm/stats/opeth-1bd6b5d8.html',
    )
    expect(statsUrl(undefined)).toBeNull()
  })
})

describe('summarise', () => {
  const page: SetlistPage = {
    total: 1445,
    setlist: [
      show('01-06-2027', []),
      show('20-03-2027', []),
      show('11-11-2026', ['Ghost of Perdition', 'Deliverance', 'Deliverance']),
      show('04-10-2026', ['ghost of perdition', 'Demon of the Fall']),
      show('01-10-2026', []),
      show('29-08-2026', ['Ghost of Perdition', 'Cusp of Eternity', 'Moonlight Shadow'].map((n) => n), {
        sets: {
          set: [
            {
              song: [
                { name: 'Ghost of Perdition' },
                { name: 'Moonlight Shadow', cover: { name: 'Mike Oldfield' } },
              ],
            },
          ],
        },
      }),
    ],
  }
  const summary = summarise([page], TODAY)

  it('lists future shows as upcoming, soonest first, and keeps them out of recent', () => {
    expect(summary.upcoming.map((s) => s.date)).toEqual(['2027-03-20', '2027-06-01'])
    expect(summary.recent.map((s) => s.date)).toEqual([
      '2026-11-11',
      '2026-10-04',
      '2026-10-01',
      '2026-08-29',
    ])
  })

  it('counts each song once per show over shows that have songs', () => {
    expect(summary.sampleSize).toBe(3)
    expect(summary.topSongs[0]).toEqual({ name: 'Ghost of Perdition', count: 3, cover: false, coverOf: null })
    expect(summary.topSongs.find((s) => s.name === 'Deliverance')?.count).toBe(1)
  })

  it('flags covers and reports the date range and stats link', () => {
    expect(summary.topSongs.find((s) => s.name === 'Moonlight Shadow')).toMatchObject({
      cover: true,
      coverOf: 'Mike Oldfield',
    })
    expect(summary.from).toBe('2026-08-29')
    expect(summary.to).toBe('2026-11-11')
    expect(summary.total).toBe(1445)
    expect(summary.statsUrl).toBe('https://www.setlist.fm/stats/opeth-1bd6b5d8.html')
  })

  it('shows a setlist with no songs as 0 songs and survives malformed pages', () => {
    expect(summary.recent[2].songs).toBe(0)
    const odd = summarise([{ setlist: 'oops' } as unknown as SetlistPage, show('01-01-2026', ['A']) as never], TODAY)
    expect(odd.recent).toEqual([])
  })
})
