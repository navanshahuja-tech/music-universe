import { describe, expect, it } from 'vitest'
import { youTubeSearchUrl } from '../src/lib/youtube'

describe('youTubeSearchUrl', () => {
  it('searches for the artist and the song', () => {
    expect(youTubeSearchUrl('Opeth', 'Ghost of Perdition')).toBe(
      'https://www.youtube.com/results?search_query=Opeth%20Ghost%20of%20Perdition',
    )
  })

  it('encodes &, accents and question marks', () => {
    const url = new URL(youTubeSearchUrl('Sigur Rós', 'Hoppípolla & Með blóðnasir?'))
    expect(url.searchParams.get('search_query')).toBe('Sigur Rós Hoppípolla & Með blóðnasir?')
  })

  it('turns Unicode hyphens into plain ones and tidies spaces', () => {
    const url = new URL(youTubeSearchUrl('blink‐182', '  All the  Small Things '))
    expect(url.searchParams.get('search_query')).toBe('blink-182 All the Small Things')
  })
})
