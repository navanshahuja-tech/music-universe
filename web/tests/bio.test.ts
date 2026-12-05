import { describe, expect, it } from 'vitest'
import { firstSentences } from '../src/lib/bio'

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
