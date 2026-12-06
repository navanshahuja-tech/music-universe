import { describe, expect, it } from 'vitest'
import { dragZoomDelta } from '../src/lib/useDoubleTapDragZoom'

describe('double-tap drag zoom direction', () => {
  it('zooms in when the finger slides down', () => {
    expect(dragZoomDelta(400, 520)).toBe(1)
  })

  it('zooms out when the finger slides up', () => {
    expect(dragZoomDelta(400, 280)).toBe(-1)
  })
})
