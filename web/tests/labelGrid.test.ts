import { describe, expect, it } from 'vitest'
import { besideBox, LabelGrid } from '../src/lib/labelGrid'
import { zoomScale } from '../src/mapLayers'

describe('besideBox', () => {
  it('puts a label right of its dot when that side is free', () => {
    const slot = besideBox(new LabelGrid(), 100, 50, 5, 60, 400)
    expect(slot).toEqual({ box: { left: 105, top: 41, right: 165, bottom: 59 }, onLeft: false })
  })

  it('falls back to the left side when a name already sits on the right', () => {
    const grid = new LabelGrid([{ left: 120, top: 40, right: 200, bottom: 58 }])
    const slot = besideBox(grid, 100, 50, 5, 60, 400)
    expect(slot).toEqual({ box: { left: 35, top: 41, right: 95, bottom: 59 }, onLeft: true })
    expect(grid.collides(slot!.box)).toBe(false)
  })

  it('uses the left side when the right one would run off the screen', () => {
    const slot = besideBox(new LabelGrid(), 380, 50, 5, 60, 400)
    expect(slot?.onLeft).toBe(true)
    expect(slot?.box.right).toBe(375)
  })

  it('gives up when both sides are taken', () => {
    const grid = new LabelGrid([
      { left: 110, top: 40, right: 200, bottom: 58 },
      { left: 0, top: 40, right: 90, bottom: 58 },
    ])
    expect(besideBox(grid, 100, 50, 5, 60, 400)).toBeNull()
  })

  it('never lets a left label run off the screen', () => {
    const grid = new LabelGrid([{ left: 30, top: 40, right: 200, bottom: 58 }])
    expect(besideBox(grid, 20, 50, 5, 60, 400)).toBeNull()
  })
})

describe('zoomScale', () => {
  it('holds at 1.5× through normal zooms and grows a little when zoomed right in', () => {
    expect(zoomScale(4)).toBe(1.5)
    expect(zoomScale(6)).toBe(1.5)
    expect(zoomScale(7)).toBeGreaterThan(1.5)
    expect(zoomScale(11)).toBe(2.2)
  })
})
