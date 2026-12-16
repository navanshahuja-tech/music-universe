import { describe, expect, it } from 'vitest'
import { fadeOpacity, LABEL_FADE_MS, nextLabelFades, type LabelFade } from '../src/lib/labelFades'

type Item = { id: string }
const idOf = (item: Item) => item.id
const a = { id: 'a' }
const b = { id: 'b' }
const NONE = new Set<string>()

function step(previous: Map<string, LabelFade<Item>>, labels: Item[], now: number, left = NONE) {
  return nextLabelFades(previous, labels, left, idOf, now)
}

describe('nextLabelFades', () => {
  it('fades new names in', () => {
    const fades = step(new Map(), [a], 1000)
    expect(fadeOpacity(fades.get('a')!, 1000)).toBe(0)
    expect(fadeOpacity(fades.get('a')!, 1000 + LABEL_FADE_MS / 2)).toBeCloseTo(0.5)
    expect(fadeOpacity(fades.get('a')!, 1000 + LABEL_FADE_MS)).toBe(1)
  })

  it('fades a name out when it is no longer placed, then drops it', () => {
    const shown = step(new Map(), [a, b], 0)
    const later = step(shown, [b], 1000)
    const out = later.get('a')!
    expect(out.direction).toBe(-1)
    expect(fadeOpacity(out, 1000)).toBe(1)
    expect(fadeOpacity(out, 1000 + LABEL_FADE_MS)).toBe(0)
    expect(step(later, [b], 1000 + LABEL_FADE_MS).has('a')).toBe(false)
  })

  it('draws names on their way out before the names that stay', () => {
    const shown = step(new Map(), [a, b], 0)
    expect([...step(shown, [b], 1000).keys()]).toEqual(['a', 'b'])
  })

  it('turns a fade round from the opacity it has', () => {
    const shown = step(new Map(), [a], 0)
    const leaving = step(shown, [], 1000)
    const quarter = 1000 + LABEL_FADE_MS / 4
    const back = step(leaving, [a], quarter).get('a')!
    expect(back.direction).toBe(1)
    expect(fadeOpacity(back, quarter)).toBeCloseTo(0.75)
    // And a name leaving half-way through its fade-in leaves from there.
    const joining = step(new Map(), [b], 0)
    const gone = step(joining, [], LABEL_FADE_MS / 2).get('b')!
    expect(fadeOpacity(gone, LABEL_FADE_MS / 2)).toBeCloseTo(0.5)
  })

  it('keeps a steady name as it is, and follows its side', () => {
    const shown = step(new Map(), [a], 0)
    const same = step(shown, [a], 1000)
    expect(same.get('a')).toBe(shown.get('a'))
    expect(step(shown, [a], 1000, new Set(['a'])).get('a')!.left).toBe(true)
  })
})
