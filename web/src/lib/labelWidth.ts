const WIDE_CHARACTER =
  /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/

const cache = new Map<string, number>()

/**
 * Approximate width of a 12 px label; CJK/Hangul glyphs are roughly twice as wide.
 * Cached per name: label placement asks for thousands of widths every frame.
 */
export function labelTextWidth(name: string): number {
  let width = cache.get(name)
  if (width === undefined) {
    width = 0
    for (const character of name) width += WIDE_CHARACTER.test(character) ? 12.5 : 6.6
    cache.set(name, width)
  }
  return width
}
