import { describe, expect, it } from 'vitest'
import { besideBox, LabelGrid } from '../src/lib/labelGrid'

describe('besideBox for names already shown', () => {
  it('keeps a name on the side it was on', () => {
    const grid = new LabelGrid()
    expect(besideBox(grid, 400, 300, 6, 80, 1000)?.onLeft).toBe(false)
    expect(besideBox(grid, 400, 300, 6, 80, 1000, { onLeft: true, leeway: 0 })?.onLeft).toBe(true)
  })

  it('lets a shown name overlap a little before it is dropped', () => {
    const grid = new LabelGrid()
    // A name just above: labels keep 5 px apart, and a box beside a dot at y = 300
    // (291–309) comes 3 px too close on either side of the dot.
    grid.add({ left: 300, top: 270, right: 520, bottom: 288 })
    expect(besideBox(grid, 410, 300, 6, 80, 1000)).toBeNull()
    // Already on screen: 4 px of leeway keeps it.
    expect(besideBox(grid, 410, 300, 6, 80, 1000, { onLeft: false, leeway: 4 })).not.toBeNull()
  })
})
