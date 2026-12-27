import { describe, expect, it } from 'vitest'
import { fallbackLine, firstSentences } from '../src/lib/bio'

describe('firstSentences', () => {
  it('keeps the first two sentences', () => {
    expect(firstSentences('One here. Two here. Three here.')).toBe('One here. Two here.')
  })
  it('does not split on initials, acronyms or abbreviations', () => {
    expect(firstSentences('A. R. Rahman is a composer. He scores films. Third.')).toBe(
      'A. R. Rahman is a composer. He scores films.',
    )
    expect(firstSentences('R.E.M. was a band from Athens. They split. Third.')).toBe(
      'R.E.M. was a band from Athens. They split.',
    )
    expect(firstSentences('Formed in St. Louis by Dr. Smith. Second. Third.')).toBe(
      'Formed in St. Louis by Dr. Smith. Second.',
    )
  })
  it('caps long text with an ellipsis at a word boundary', () => {
    const long = `${'word '.repeat(100)}end.`
    const result = firstSentences(long, 2, 50)
    expect(result.length).toBeLessThanOrEqual(50)
    expect(result.endsWith('…')).toBe(true)
  })
})

describe('fallbackLine', () => {
  const meta = { type: 'Person', country: 'GB', begin_year: 1947, end_year: null, ended: false, primary_genre: 'art rock' }
  it('gives a person’s years as birth and death, not as a career', () => {
    expect(fallbackLine(meta, [])).toBe('Artist from United Kingdom, born 1947. Plays art rock.')
    expect(fallbackLine({ ...meta, end_year: 2016, ended: true }, [])).toMatch(/^Artist from United Kingdom \(1947–2016\)\./)
  })
  it('gives a group’s years as active years', () => {
    expect(fallbackLine({ ...meta, type: 'Group' }, [])).toMatch(/active 1947–present\./)
  })
})
