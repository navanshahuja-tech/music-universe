import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchJsonWithProgress } from '../src/lib/fetchWithProgress'

function streamOf(parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const part of parts) controller.enqueue(encoder.encode(part))
      controller.close()
    },
  })
}

afterEach(() => vi.unstubAllGlobals())

describe('fetchJsonWithProgress', () => {
  it('reports progress against the expected size and parses the JSON', async () => {
    const text = '[{"id":"a"},{"id":"b"}]'
    vi.stubGlobal('fetch', async () => new Response(streamOf([text.slice(0, 10), text.slice(10)])))
    const seen: (number | null)[] = []
    const data = await fetchJsonWithProgress<{ id: string }[]>('/x.json', text.length, (f) => seen.push(f))
    expect(data.map((row) => row.id)).toEqual(['a', 'b'])
    expect(seen[0]).toBe(0)
    expect(seen[1]).toBeCloseTo(10 / text.length)
    expect(seen.at(-1)).toBe(1)
    expect(seen.slice(0, -1).every((f) => f !== null && f < 1)).toBe(true)
  })

  it('reports unknown progress without a size, and still finishes at 1', async () => {
    vi.stubGlobal('fetch', async () => new Response(streamOf(['[1,', '2]']), { headers: { 'Content-Encoding': 'br' } }))
    const seen: (number | null)[] = []
    expect(await fetchJsonWithProgress<number[]>('/x.json', 0, (f) => seen.push(f))).toEqual([1, 2])
    expect(seen.slice(0, -1).every((f) => f === null)).toBe(true)
    expect(seen.at(-1)).toBe(1)
  })

  it('fails on an error status', async () => {
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 503 }))
    await expect(fetchJsonWithProgress('/map_points.json?v=1', 10, () => {})).rejects.toThrow(
      'Could not load /map_points.json (503)',
    )
  })
})
