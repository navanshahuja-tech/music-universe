/**
 * The starry background behind the 3D globe: two repeating tiles of stars drawn once
 * on a canvas, a far one of many faint stars and a near one of fewer, brighter stars
 * with a few faint constellations. The globe view shifts them very slightly as it turns
 * (`starOffsets`), the near layer more than the far one, which gives the sky depth.
 */

export type StarTile = { url: string; width: number; height: number }

type TileOptions = {
  width: number
  height: number
  seed: number
  stars: number
  /** Star radius range in CSS pixels. */
  radius: [number, number]
  /** Star opacity range. */
  alpha: [number, number]
  constellations: number
}

/** Small seeded generator (mulberry32), so the sky is the same on every visit. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** A constellation: a short chain of stars, sometimes with one branch, kept within `size`. */
export function constellation(random: () => number, x: number, y: number, size: number): {
  stars: Array<[number, number]>
  lines: Array<[number, number]>
} {
  const count = 5 + Math.floor(random() * 3)
  const stars: Array<[number, number]> = [[x, y]]
  let angle = random() * Math.PI * 2
  for (let index = 1; index < count; index += 1) {
    angle += (random() - 0.5) * 1.6
    const step = size * (0.18 + random() * 0.22)
    const [px, py] = stars[index - 1]
    stars.push([px + Math.cos(angle) * step, py + Math.sin(angle) * step])
  }
  const lines: Array<[number, number]> = []
  for (let index = 1; index < count - 1; index += 1) lines.push([index - 1, index])
  // The last star branches off an earlier one instead of continuing the chain.
  const branch = 1 + Math.floor(random() * (count - 3))
  lines.push([branch, count - 1])
  const [bx, by] = stars[branch]
  const away = angle + Math.PI / 2
  stars[count - 1] = [bx + Math.cos(away) * size * 0.25, by + Math.sin(away) * size * 0.25]
  return { stars, lines }
}

function drawTile(options: TileOptions, pixelRatio: number): StarTile | null {
  if (typeof document === 'undefined') return null
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(options.width * pixelRatio)
  canvas.height = Math.round(options.height * pixelRatio)
  const context = canvas.getContext('2d')
  if (!context) return null
  context.scale(pixelRatio, pixelRatio)
  const random = seededRandom(options.seed)
  const { width, height } = options
  // Draw a star at x, y and at its copies across the tile's edges, so tiles join up.
  const star = (x: number, y: number, radius: number, alpha: number, tint: string) => {
    for (const dx of [-width, 0, width]) {
      for (const dy of [-height, 0, height]) {
        const cx = x + dx
        const cy = y + dy
        if (cx < -radius * 4 || cx > width + radius * 4 || cy < -radius * 4 || cy > height + radius * 4) continue
        if (radius > 0.9) {
          const glow = context.createRadialGradient(cx, cy, 0, cx, cy, radius * 3.5)
          glow.addColorStop(0, `rgba(${tint}, ${alpha * 0.35})`)
          glow.addColorStop(1, `rgba(${tint}, 0)`)
          context.fillStyle = glow
          context.beginPath()
          context.arc(cx, cy, radius * 3.5, 0, Math.PI * 2)
          context.fill()
        }
        context.fillStyle = `rgba(${tint}, ${alpha})`
        context.beginPath()
        context.arc(cx, cy, radius, 0, Math.PI * 2)
        context.fill()
      }
    }
  }
  const tints = ['236, 244, 255', '255, 246, 228', '214, 232, 255', '200, 255, 240']
  const tintOf = () => tints[Math.floor(random() * tints.length)]
  for (let index = 0; index < options.stars; index += 1) {
    const [minR, maxR] = options.radius
    const [minA, maxA] = options.alpha
    // Mostly small stars, a few bigger ones.
    const size = random() ** 3
    star(random() * width, random() * height, minR + (maxR - minR) * size, minA + (maxA - minA) * random(), tintOf())
  }
  for (let index = 0; index < options.constellations; index += 1) {
    // Spread the constellations out: one per band across the tile.
    const x = ((index + 0.2 + random() * 0.6) / options.constellations) * width
    const y = (0.15 + random() * 0.7) * height
    const shape = constellation(random, x, y, Math.min(width, height) * 0.45)
    context.strokeStyle = 'rgba(170, 220, 255, 0.10)'
    context.lineWidth = 0.8
    context.beginPath()
    for (const [from, to] of shape.lines) {
      context.moveTo(...shape.stars[from])
      context.lineTo(...shape.stars[to])
    }
    context.stroke()
    for (const [sx, sy] of shape.stars) star(sx, sy, 1.1 + random() * 0.5, 0.55 + random() * 0.25, tints[0])
  }
  return { url: canvas.toDataURL('image/png'), width, height }
}

let tiles: { far: StarTile; near: StarTile } | null | undefined

/** The two star tiles, drawn on first use. */
export function starTiles(): { far: StarTile; near: StarTile } | null {
  if (tiles !== undefined) return tiles
  const pixelRatio = Math.min(2, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1)
  const far = drawTile(
    { width: 720, height: 720, seed: 11, stars: 190, radius: [0.35, 0.9], alpha: [0.18, 0.55], constellations: 0 },
    pixelRatio,
  )
  const near = drawTile(
    { width: 1440, height: 1080, seed: 29, stars: 70, radius: [0.5, 1.5], alpha: [0.3, 0.8], constellations: 3 },
    pixelRatio,
  )
  tiles = far && near ? { far, near } : null
  return tiles
}

/**
 * Pixels the far and near layers move per degree the globe turns: very little, so the
 * sky drifts behind the globe without pulling the eye away from it (a full turn moves
 * the near layer about a third of a screen).
 */
export const STAR_PARALLAX = { far: 0.15, near: 0.35 }

/**
 * Longitude that keeps counting past the date line (179 → 181, not 179 → -179), so the
 * sky never jumps when the globe turns across it. Each call takes the view's longitude
 * and returns the running one; a step of more than half a turn counts the other way.
 */
export function longitudeUnwrapper(): (longitude: number) => number {
  let last: number | null = null
  let total = 0
  return (longitude) => {
    if (last !== null) total += ((((longitude - last) % 360) + 540) % 360) - 180
    else total = longitude
    last = longitude
    return total
  }
}

/**
 * CSS background positions for the two layers (near first, as in background-image),
 * from the view's centre: turning the globe east moves the sky west, a little. Pass the
 * running longitude (`longitudeUnwrapper`).
 */
export function starOffsets(longitude: number, latitude: number): string {
  const layer = (perDegree: number) => `${(-longitude * perDegree).toFixed(1)}px ${(latitude * perDegree).toFixed(1)}px`
  return `${layer(STAR_PARALLAX.near)}, ${layer(STAR_PARALLAX.far)}`
}
