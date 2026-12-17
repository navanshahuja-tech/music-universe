export type Rect = { left: number; top: number; right: number; bottom: number }

/** Spacing kept between labels (and around panels), in pixels. */
const GAP_X = 8
const GAP_Y = 5
const CELL = 48

/**
 * Spatial hash for label collision checks. Gives exactly the same answers as testing
 * a box against every accepted box (with the GAP_X/GAP_Y spacing), but only looks at
 * nearby cells — label placement runs every frame while the map moves, and checking
 * thousands of candidates against hundreds of labels one by one stalled phones.
 */
export class LabelGrid {
  private cells = new Map<number, Rect[]>()

  constructor(obstacles: Rect[] = []) {
    for (const rect of obstacles) this.add(rect)
  }

  private key(cx: number, cy: number): number {
    return (cx + 4096) * 8192 + (cy + 4096)
  }

  private span(rect: Rect, padX: number, padY: number) {
    return {
      x0: Math.floor((rect.left - padX) / CELL),
      x1: Math.floor((rect.right + padX) / CELL),
      y0: Math.floor((rect.top - padY) / CELL),
      y1: Math.floor((rect.bottom + padY) / CELL),
    }
  }

  add(rect: Rect) {
    const { x0, x1, y0, y1 } = this.span(rect, 0, 0)
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        const key = this.key(cx, cy)
        const list = this.cells.get(key)
        if (list) list.push(rect)
        else this.cells.set(key, [rect])
      }
    }
  }

  /** True when `box` (plus spacing) overlaps any accepted box. */
  collides(box: Rect): boolean {
    const { x0, x1, y0, y1 } = this.span(box, GAP_X, GAP_Y)
    for (let cx = x0; cx <= x1; cx += 1) {
      for (let cy = y0; cy <= y1; cy += 1) {
        const list = this.cells.get(this.key(cx, cy))
        if (!list) continue
        for (const other of list) {
          if (
            box.left < other.right + GAP_X &&
            box.right + GAP_X > other.left &&
            box.top < other.bottom + GAP_Y &&
            box.bottom + GAP_Y > other.top
          ) {
            return true
          }
        }
      }
    }
    return false
  }
}

/** Labels that were placed, and the ids of those that sit left of their dot. */
export type PlacedLabels<T> = { labels: T[]; left: Set<string> }

/**
 * A free slot for a label beside its dot at (x, y): right of the dot when there is
 * room, else left of it (on narrow phone screens the right side is often taken by a
 * neighbour's name). `offset` is the gap from the dot's centre to the text.
 * The box is not added to the grid.
 *
 * A name already on screen passes `keep`: it tries the side it was on first, and its
 * overlap test allows `keep.leeway` pixels on each edge, so a name does not flicker
 * off and on while the globe turns past a borderline overlap.
 */
export function besideBox(
  grid: LabelGrid,
  x: number,
  y: number,
  offset: number,
  labelWidth: number,
  stageWidth: number,
  keep?: { onLeft: boolean; leeway: number },
): { box: Rect; onLeft: boolean } | null {
  const top = y - 9
  const bottom = y + 9
  const slack = keep?.leeway ?? 0
  const fits = (box: Rect) =>
    !grid.collides(
      slack ? { left: box.left + slack, top: box.top + slack, right: box.right - slack, bottom: box.bottom - slack } : box,
    )
  const right = (): { box: Rect; onLeft: boolean } | null => {
    const start = x + offset
    if (start + labelWidth > stageWidth) return null
    const box = { left: start, top, right: start + labelWidth, bottom }
    return fits(box) ? { box, onLeft: false } : null
  }
  const left = (): { box: Rect; onLeft: boolean } | null => {
    const end = x - offset
    if (end - labelWidth < 0) return null
    const box = { left: end - labelWidth, top, right: end, bottom }
    return fits(box) ? { box, onLeft: true } : null
  }
  return keep?.onLeft ? (left() ?? right()) : (right() ?? left())
}
