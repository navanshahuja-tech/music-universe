import { describe, expect, it } from 'vitest'
import { visitProps } from '../src/lib/visit'

const DAY = 24 * 60 * 60 * 1000
const NOW = Date.UTC(2026, 11, 8, 12)

describe('visitProps', () => {
  it('marks a first visit as new', () => {
    expect(visitProps(null, NOW)).toEqual({ returning: false })
  })

  it('counts whole days since the last visit', () => {
    expect(visitProps(NOW - 3 * DAY - 1000, NOW)).toEqual({ returning: true, days_since_last: 3 })
    expect(visitProps(NOW - 1000, NOW)).toEqual({ returning: true, days_since_last: 0 })
  })

  it('ignores a stored time that is unreadable or in the future', () => {
    expect(visitProps(Number('garbage'), NOW)).toEqual({ returning: false })
    expect(visitProps(NOW + DAY, NOW)).toEqual({ returning: false })
  })
})
