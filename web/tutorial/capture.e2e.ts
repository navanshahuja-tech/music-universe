import { mkdirSync, readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'

/**
 * Screenshots for the first-visit tutorial, with Opeth as the example artist. Every
 * outside service is answered from tutorial/fixtures (real data, collected once), so
 * the shots can be retaken offline whenever the UI changes.
 */
const fixture = (name: string) => readFileSync(new URL(`fixtures/${name}`, import.meta.url))
const json = (name: string) => JSON.parse(fixture(name).toString('utf8'))
const BAND = json('opeth-band.json')
const LIVE = json('opeth-live.json')
const ITUNES_TOP = json('opeth-itunes-top.json')
const ITUNES_GRAND = json('opeth-itunes-grand-conjuration.json')
const WIKI = json('opeth-wikipedia.json')
const OUT = new URL('out/', import.meta.url)
mkdirSync(OUT, { recursive: true })

type Point = { id: string; name: string; x: number; y: number; g: string; p: number }
const POINTS: Point[] = JSON.parse(
  readFileSync(new URL('../public/map_points.json', import.meta.url), 'utf8'),
)

const COVERS: Record<string, string> = {
  'mzi.blsuoftj': 'cover-ghost-reveries.jpg',
  '828768291122': 'cover-damnation.jpg',
  '828768291221': 'cover-blackwater-park.jpg',
}

/** 30 s of silence as a WAV file, so previews really play (and the progress bar moves). */
function silentWav(seconds = 30, rate = 8000): Buffer {
  const samples = seconds * rate
  const buffer = Buffer.alloc(44 + samples, 128)
  buffer.write('RIFF', 0)
  buffer.writeUInt32LE(36 + samples, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(rate, 24)
  buffer.writeUInt32LE(rate, 28)
  buffer.writeUInt16LE(1, 32)
  buffer.writeUInt16LE(8, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(samples, 40)
  return buffer
}
const AUDIO = silentWav()

const now = Math.floor(Date.now() / 1000)
const SESSION = {
  access_token: 'tutorial.token.value',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: now + 3600,
  refresh_token: 'refresh',
  user: {
    id: '00000000-0000-4000-8000-000000000002',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'tutorial@example.com',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-01-01T00:00:00Z',
  },
}

async function stub(page: Page, signedIn: boolean) {
  await page.route(/supabase\.co/, async (route) => {
    const url = route.request().url()
    const send = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    if (url.includes('/rest/v1/bands')) {
      const id = /id=eq\.([0-9a-f-]+)/.exec(url)?.[1] ?? ''
      if (id === BAND.id) return send(BAND)
      const point = POINTS.find((p) => p.id === id)
      return send({
        ...BAND,
        id,
        name: point?.name ?? 'Unknown',
        primary_genre: point?.g ?? 'metal',
        x: point?.x ?? 0,
        y: point?.y ?? 0,
        popularity: point?.p ?? 1,
        similar_ids: [],
        wikidata_id: null,
        wiki_title: null,
      })
    }
    if (url.includes('/rest/v1/favourites')) {
      return send(signedIn ? [{ band_id: BAND.id }] : [])
    }
    if (url.includes('/rest/v1/events')) return route.fulfill({ status: 201, body: '' })
    return send({})
  })
  await page.route(/wikipedia\.org/, (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(WIKI) }),
  )
  await page.route(/upload\.wikimedia\.org/, (route) =>
    route.fulfill({ contentType: 'image/jpeg', body: fixture('wiki-thumb.jpg') }),
  )
  await page.route(/itunes\.apple\.com\/search/, (route) => {
    const url = decodeURIComponent(route.request().url())
    const body = url.includes('attribute=artistTerm')
      ? ITUNES_TOP
      : url.includes('Grand Conjuration')
        ? ITUNES_GRAND
        : { results: [] }
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.route(/mzstatic\.com/, (route) => {
    const url = route.request().url()
    const key = Object.keys(COVERS).find((part) => url.includes(part))
    return key
      ? route.fulfill({ contentType: 'image/jpeg', body: fixture(COVERS[key]) })
      : route.abort()
  })
  await page.route(/audio-ssl\.itunes\.apple\.com/, (route) =>
    route.fulfill({ contentType: 'audio/wav', body: AUDIO }),
  )
  await page.route(/\/api\/live\//, (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(LIVE) }),
  )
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

type Box = { x: number; y: number; width: number; height: number }

/** Saves a screenshot, cut to `clip` (CSS pixels) when given. */
const shot = (page: Page, name: string, clip?: Box) =>
  page.screenshot({ path: new URL(`${name}.png`, OUT).pathname, clip })

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).first().boundingBox()
  if (!found) throw new Error(`${selector} is not visible`)
  return found
}

async function waitForMap(page: Page) {
  await expect(page.locator('.meta-number')).not.toHaveText('—', { timeout: 60_000 })
  await expect(page.locator('.loading-state')).toHaveCount(0, { timeout: 60_000 })
}

test.describe('desktop', () => {
  test.skip(({ isMobile }) => isMobile, 'desktop shots')

test('1: the globe', async ({ page }) => {
  await stub(page, false)
  await page.goto('/')
  await waitForMap(page)
  await page.mouse.move(1270, 790)
  await page.waitForTimeout(2500)
  await shot(page, '1-globe')
})

test('2: search', async ({ page }) => {
  await stub(page, false)
  await page.goto('/')
  await waitForMap(page)
  await page.getByLabel('Search artists').pressSequentially('opeth', { delay: 60 })
  await expect(page.locator('.search-result').first()).toContainText('Opeth')
  await page.waitForTimeout(600)
  const search = await box(page, '.search-panel')
  await shot(page, '2-search', { x: search.x - 24, y: 0, width: search.width + 48, height: (search.width + 48) * 0.625 })
})

test('3-6: favourite, previews and live', async ({ page }) => {
  await stub(page, true)
  await page.goto(`/?artist=${BAND.id}`)
  await waitForMap(page)
  const panel = page.locator('.detail-panel.visible')
  await expect(panel.locator('h2')).toHaveText('Opeth')
  await expect(panel.locator('.preview-row').first()).toBeVisible()
  await page.waitForTimeout(4000)
  await page.mouse.move(1270, 790)
  const card = await box(page, '.detail-panel.visible')

  // 3: the gold star in the header, beside Opeth's dot on the map.
  const right = card.x + card.width + 8
  const width = 880
  await shot(page, '3-favourite', { x: right - width, y: card.y - 8, width, height: width * 0.625 })

  // 4: the top previews, with the first one playing in the player bar.
  await panel.locator('.preview-row').last().scrollIntoViewIfNeeded()
  await page.waitForTimeout(500)
  const previews = await box(page, '.detail-panel.visible .preview-list')
  const top4 = previews.y - 60
  await shot(page, '4-previews', { x: card.x - 8, y: top4, width: card.width + 16, height: card.y + card.height + 8 - top4 })

  // 5: the Live tab's concerts.
  await panel.getByRole('tab', { name: /Live/ }).click()
  await expect(panel.locator('.live-show').first()).toBeVisible()
  await page.waitForTimeout(800)
  await shot(page, '5-live', { x: card.x - 8, y: card.y - 8, width: card.width + 16, height: Math.min(card.height + 16, 520) })

  // 6: a most-played song's ▶ playing.
  const play = panel.getByRole('button', { name: 'Play a preview of The Grand Conjuration' })
  await play.scrollIntoViewIfNeeded()
  await play.click()
  await expect(
    panel.getByRole('button', { name: 'Pause a preview of The Grand Conjuration' }),
  ).toBeVisible()
  await page.waitForTimeout(3000)
  const songs = await box(page, '.detail-panel.visible .live-song-list')
  const top6 = Math.max(card.y, songs.y - 60)
  await shot(page, '6-setlist', { x: card.x - 8, y: top6, width: card.width + 16, height: card.y + card.height + 8 - top6 })
})
})

/** Scrolls the element's scrolling container so the element's top sits at `top` (CSS px). */
async function scrollTo(page: Page, selector: string, top: number) {
  await page.locator(selector).first().evaluate((element, wanted) => {
    let parent = element.parentElement
    while (parent && !(parent.scrollHeight > parent.clientHeight && getComputedStyle(parent).overflowY !== 'visible')) {
      parent = parent.parentElement
    }
    if (parent) parent.scrollTop += element.getBoundingClientRect().top - wanted
  }, top)
  await page.waitForTimeout(500)
}

/**
 * Phone shots (iPhone 13), shown by the tutorial on phones: each is the full screen width
 * cut to 4:3 around what the step explains.
 */
test.describe('mobile', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone shots')

  test('phone shots', async ({ page }) => {
    const { width, height } = page.viewportSize()!
    const cut = (y: number) => {
      const h = Math.round(width * 0.75)
      return { x: 0, y: Math.max(0, Math.min(height - h, y)), width, height: h }
    }
    await stub(page, true)
    await page.goto('/')
    await waitForMap(page)
    await page.waitForTimeout(2500)
    const globeTop = (await box(page, '.search-panel')).y
    await shot(page, '1-globe-mobile', cut(globeTop + 70))

    await page.getByLabel('Search artists').pressSequentially('opeth', { delay: 60 })
    await expect(page.locator('.search-result').first()).toContainText('Opeth')
    await page.waitForTimeout(800)
    await shot(page, '2-search-mobile', cut(globeTop - 12))

    // 3: the gold star in the peek sheet, below Opeth's dot on the map.
    await page.locator('.search-result', { hasText: 'Opeth' }).first().click()
    const panel = page.locator('.detail-panel.visible')
    await expect(panel.locator('h2')).toHaveText('Opeth')
    await expect(panel.locator('.preview-row').first()).toBeAttached()
    await page.waitForTimeout(4000)
    const name = await box(page, '.detail-panel.visible h2')
    await shot(page, '3-favourite-mobile', cut(name.y + name.height + 2 - width * 0.75))

    // 4: the expanded sheet's top previews above the player bar.
    await page.getByRole('button', { name: 'Expand artist panel' }).click()
    await page.waitForTimeout(1000)
    await scrollTo(page, '.detail-panel.visible .preview-list', height - width * 0.75 + 36)
    await shot(page, '4-previews-mobile', cut(height))

    // 5: the Live tab's concerts, under the artist's name.
    await panel.getByRole('tab', { name: /Live/ }).click()
    await expect(panel.locator('.live-show').first()).toBeVisible()
    await page.waitForTimeout(800)
    await shot(page, '5-live-mobile', cut((await box(page, '.detail-panel.visible h2')).y - 14))

    // 6: a most-played song's ▶ playing, above the player bar.
    const play = panel.getByRole('button', { name: 'Play a preview of The Grand Conjuration' })
    await scrollTo(page, '.detail-panel.visible .live-song-list', height - width * 0.75 + 36)
    await play.click()
    await expect(
      panel.getByRole('button', { name: 'Pause a preview of The Grand Conjuration' }),
    ).toBeVisible()
    await page.waitForTimeout(3000)
    await shot(page, '6-setlist-mobile', cut(height))
  })
})
