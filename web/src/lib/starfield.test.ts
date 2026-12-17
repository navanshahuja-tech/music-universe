import { describe, expect, it } from 'vitest'
import { longitudeUnwrapper } from './starfield'

describe('longitudeUnwrapper', () => {
  it('keeps counting across the date line instead of jumping', () => {
    const unwrap = longitudeUnwrapper()
    expect(unwrap(170)).toBe(170)
    expect(unwrap(179)).toBe(179)
    expect(unwrap(-179)).toBeCloseTo(181)
    expect(unwrap(-170)).toBeCloseTo(190)
    expect(unwrap(175)).toBeCloseTo(175)
  })
})
