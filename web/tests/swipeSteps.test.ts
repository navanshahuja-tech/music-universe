import { describe, expect, it } from 'vitest'
import { SWIPE_DISTANCE, swipeStep } from '../src/lib/useSwipeSteps'

describe('swipeStep', () => {
  it('a swipe from right to left is the next step, like the → arrow', () => {
    expect(swipeStep(-(SWIPE_DISTANCE + 10), 5)).toBe(1)
  })
  it('a swipe from left to right is the step before', () => {
    expect(swipeStep(SWIPE_DISTANCE + 10, -5)).toBe(-1)
  })
  it('a short movement is no swipe', () => {
    expect(swipeStep(SWIPE_DISTANCE - 1, 0)).toBe(0)
  })
  it('a mostly up-and-down movement scrolls instead', () => {
    expect(swipeStep(80, 70)).toBe(0)
  })
})
