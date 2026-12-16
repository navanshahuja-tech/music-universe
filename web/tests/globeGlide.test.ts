import { describe, expect, it } from 'vitest'
import { GLIDE_TIME_CONSTANT, glideDistance, glideSpeed, liftOffVelocity, releaseVelocity } from '../src/globe'

describe('releaseVelocity', () => {
  it('keeps a flick', () => {
    const samples = Array.from({ length: 10 }, (_, index) => ({ time: index * 16, x: index * 30, y: 0 }))
    const [x, y] = releaseVelocity(samples, 150)
    expect(x).toBeGreaterThan(1.5)
    expect(y).toBe(0)
  })

  it('has no inertia after holding still', () => {
    const samples = [
      { time: 0, x: 0, y: 0 },
      { time: 16, x: 30, y: 0 },
      { time: 32, x: 60, y: 0 },
    ]
    expect(releaseVelocity(samples, 400)).toEqual([0, 0])
  })

  it('ignores a finger shifting as it lifts off after a hold', () => {
    // Held at x = 60 from 32 ms; two tiny moves just before release.
    const samples = [
      { time: 32, x: 60, y: 0 },
      { time: 392, x: 62, y: 1 },
      { time: 400, x: 65, y: 1 },
    ]
    expect(releaseVelocity(samples, 401)).toEqual([0, 0])
  })

  it('has none for no movement', () => {
    expect(releaseVelocity([], 100)).toEqual([0, 0])
  })
})

describe('glide after a flick', () => {
  it('starts at the release speed and slows smoothly to a stop', () => {
    expect(glideSpeed(2, 0)).toBe(2)
    const speeds = [0, 100, 200, 400, 800, 1600].map((elapsed) => glideSpeed(2, elapsed))
    for (let i = 1; i < speeds.length; i++) expect(speeds[i]).toBeLessThan(speeds[i - 1])
    expect(glideSpeed(2, GLIDE_TIME_CONSTANT)).toBeCloseTo(2 / Math.E)
    expect(glideSpeed(2, 3000)).toBeLessThan(0.01)
  })

  it('travels further for a faster flick, and no further than its limit', () => {
    expect(glideDistance(2, 0)).toBe(0)
    expect(glideDistance(1, 5000)).toBeLessThan(glideDistance(2, 5000))
    expect(glideDistance(2, 1e6)).toBeCloseTo(2 * GLIDE_TIME_CONSTANT)
    // A wild flick is capped.
    expect(glideDistance(100, 1e6)).toBe(glideDistance(5, 1e6))
  })

  it('moves at the glide speed', () => {
    const elapsed = 300
    const rate = (glideDistance(2, elapsed + 0.01) - glideDistance(2, elapsed)) / 0.01
    expect(rate).toBeCloseTo(glideSpeed(2, elapsed), 3)
  })
})

describe('liftOffVelocity (macOS three-finger drag)', () => {
  it('glides when a fast drag suddenly stops moving', () => {
    const samples = Array.from({ length: 11 }, (_, index) => ({ time: index * 8, x: index * 16, y: 0 }))
    const [x, y] = liftOffVelocity(samples)
    expect(x).toBeGreaterThan(0.5)
    expect(y).toBe(0)
  })

  it('does not glide when the drag slowed to a stop', () => {
    const samples = [
      { time: 0, x: 0, y: 0 },
      { time: 100, x: 200, y: 0 },
      { time: 160, x: 203, y: 0 },
      { time: 220, x: 205, y: 0 },
    ]
    expect(liftOffVelocity(samples)).toEqual([0, 0])
  })

  it('has none for no movement', () => {
    expect(liftOffVelocity([])).toEqual([0, 0])
  })
})
