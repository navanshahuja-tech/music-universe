import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

/**
 * Smoke test of the production build: the map loads, search opens an artist panel, and
 * a signed-in user with three favourites gets a taste centre. Supabase, Wikipedia,
 * iTunes and the Live API are stubbed, so nothing real is read or written.
 */
type Point = { id: string; name: string; x: number; y: number; g: string; p: number }
const POINTS: Point[] = JSON.parse(
  readFileSync(new URL('../public/map_points.json', import.meta.url), 'utf8'),
)
const byName = (name: string) => {
  const point = POINTS.find((p) => p.name === name)
  if (!point) throw new Error(`${name} is not on the map`)
  return point
}
const FAVOURITES = ['Radiohead', 'Sigur Rós', 'Mogwai'].map(byName)

const now = Math.floor(Date.now() / 1000)
const SESSION = {
  access_token: 'test.token.value',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: now + 3600,
  refresh_token: 'refresh',
  user: {
    id: '00000000-0000-4000-8000-000000000001',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'smoke@example.com',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
  },
}

async function stubServices(page: Page, signedIn: boolean) {
  await page.route(/supabase\.co/, async (route) => {
    const url = route.request().url()
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.includes('/rpc/search_bands')) {
      const query = String(JSON.parse(route.request().postData() ?? '{}').query_text ?? '').toLowerCase()
      return json(
        POINTS.filter((p) => p.name.toLowerCase().includes(query))
          .slice(0, 6)
          .map((p) => ({ id: p.id, name: p.name, primary_genre: p.g, x: p.x, y: p.y, popularity: p.p })),
      )
    }
    if (url.includes('/rest/v1/bands')) {
      const id = /id=eq\.([0-9a-f-]+)/.exec(url)?.[1] ?? ''
      const point = POINTS.find((p) => p.id === id)
      return json({
        id,
        name: point?.name ?? 'Unknown',
        type: 'Group',
        country: 'GB',
        begin_year: 1985,
        end_year: null,
        ended: false,
        primary_genre: point?.g ?? 'rock',
        tags: ['rock'],
        x: point?.x ?? 0,
        y: point?.y ?? 0,
        popularity: point?.p ?? 1,
        similar_ids: [],
        wikidata_id: null,
        wiki_title: null,
      })
    }
    if (url.includes('/rest/v1/favourites')) {
      return json(FAVOURITES.map((p) => ({ band_id: p.id, top: false })))
    }
    if (url.includes('/rest/v1/events')) return route.fulfill({ status: 201, body: '' })
    return json({})
  })
  await page.route(/wikipedia\.org|itunes\.apple\.com|\/api\/live\//, (route) => route.abort())
  await page.addInitScript(
    ([session, signedIn]) => {
      window.localStorage.setItem('mu-welcome-seen', '1')
      if (signedIn) {
        window.localStorage.setItem('sb-bgampwegdzazptfejnle-auth-token', JSON.stringify(session))
      }
    },
    [SESSION, signedIn] as const,
  )
}

test('the map loads and search opens an artist', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await stubServices(page, false)
  await page.goto('/?view=2d')
  await expect(page.locator('.meta-number')).toHaveText(POINTS.length.toLocaleString('en-US'))
  await expect(page.locator('canvas').first()).toBeVisible()

  await page.getByLabel('Search artists').fill('Radiohead')
  await page.locator('.search-result', { hasText: 'Radiohead' }).first().click()
  await expect(page.locator('.detail-panel.visible h2')).toHaveText('Radiohead')
  await expect(page).toHaveURL(new RegExp(`artist=${byName('Radiohead').id}`))
  expect(errors).toEqual([])
})

test('a signed-in user with three favourites gets a taste centre', async ({ page }) => {
  await stubServices(page, true)
  await page.goto('/?view=2d')
  await expect(page.locator('.meta-number')).not.toHaveText('—')
  await page.getByRole('button', { name: 'Find my taste centre' }).click()
  const panel = page.locator('.taste-panel')
  await expect(panel.locator('.taste-home')).toContainText('Your centre sits in Rock')
  await expect(panel.locator('.taste-pick-name')).toHaveText(FAVOURITES.map((p) => p.name).sort((a, b) => a.localeCompare(b)))
  await expect(panel.locator('.taste-near-row')).toHaveCount(10)

  // Opening a nearby artist swaps in the artist panel; closing it brings the taste centre back.
  const first = await panel.locator('.taste-near-row strong').first().textContent()
  await panel.locator('.taste-near-row .neighbor-row').first().click()
  await expect(page.locator('.detail-panel.visible h2')).toHaveText(first ?? '')
  await page.getByRole('button', { name: 'Close artist details' }).click()
  await expect(panel).toBeVisible()
})

test('a shared taste link shows the same taste centre to a signed-out visitor', async ({ page }) => {
  await stubServices(page, false)
  const link = FAVOURITES.map((p, index) => `${p.id}${index === 0 ? '*' : ''}`).join(',')
  await page.goto(`/?taste=${link}&view=2d`)
  const panel = page.locator('.taste-panel')
  await expect(panel.locator('h2')).toHaveText('A shared taste centre')
  await expect(panel.locator('.taste-home')).toContainText('Their centre sits in Rock')
  await expect(panel.locator('.taste-near-row')).toHaveCount(10)
  await expect(panel.locator('.taste-spread-label')).toContainText('Taste spread')

  // "Find your own" leaves the shared centre and drops it from the address.
  await panel.getByRole('button', { name: 'Find your own' }).click()
  await expect(panel.locator('h2')).toHaveText('Your taste centre')
  await expect(page).not.toHaveURL(/taste=/)
})

test('a link to a Tier 2 artist (not on the map) opens it and loads its neighbourhood', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await stubServices(page, false)
  const near = byName('Radiohead')
  const tier2 = {
    id: '00000000-0000-4000-8000-0000000000aa',
    name: 'Quiet Deep Cut',
    primary_genre: 'art rock',
    family: 'rock',
    x: near.x + 0.5,
    y: near.y + 0.5,
    popularity: 3,
  }
  const boxes: unknown[] = []
  // Registered after stubServices, so these win for Tier 2 requests.
  await page.route(/supabase\.co\/rest\/v1\/(rpc\/get_tier2_in_box|bands)/, async (route) => {
    const url = route.request().url()
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.includes('get_tier2_in_box')) {
      boxes.push(JSON.parse(route.request().postData() ?? '{}'))
      return json([tier2])
    }
    if (!url.includes(`id=eq.${tier2.id}`)) return route.fallback()
    const single = (route.request().headers()['accept'] ?? '').includes('pgrst.object')
    const row = { ...tier2, type: 'Group', country: null, begin_year: null, end_year: null, ended: false, tags: ['art rock'], similar_ids: [], wikidata_id: null, wiki_title: null }
    return json(single ? row : [tier2])
  })
  await page.goto(`/?view=2d&artist=${tier2.id}`)
  await expect(page.locator('.meta-number')).toHaveText(POINTS.length.toLocaleString('en-US'))
  // The artist is looked up only after the map is ready, so allow a slow runner more time.
  await expect(page.locator('.detail-panel.visible h2')).toHaveText(tier2.name, { timeout: 15_000 })
  await expect(page).toHaveURL(new RegExp(`artist=${tier2.id}`))
  // Zoomed in on the artist, the map asks for the Tier 2 artists around it.
  await expect.poll(() => boxes.length).toBeGreaterThan(0)
  expect(errors).toEqual([])
})
