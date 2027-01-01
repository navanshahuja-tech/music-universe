import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

test('no text is set smaller than 11 px', () => {
  const css = readFileSync(new URL('../src/App.css', import.meta.url), 'utf8')
  const sizes = [...css.matchAll(/font-size:\s*([\d.]+)px/g)].map((match) => Number(match[1]))
  expect(sizes.length).toBeGreaterThan(50)
  expect(sizes.filter((size) => size < 11)).toEqual([])
})
