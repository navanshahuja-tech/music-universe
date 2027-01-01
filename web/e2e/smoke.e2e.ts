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
  await page.route(/itunes\.apple\.com\/search/, (route) => {
    // The artist search returns one Radiohead song; song searches find nothing.
    const artistSearch = route.request().url().includes('attribute=artistTerm')
    const results = artistSearch
      ? [
          {
            trackId: 1,
            trackName: 'Paranoid Android',
            artistName: 'Radiohead',
            collectionName: 'OK Computer',
            previewUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a',
            trackViewUrl: 'https://music.apple.com/us/album/1?i=1',
            artworkUrl100: '',
          },
        ]
      : []
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ results }) })
  })
  await page.route(/\/api\/live\//, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        status: 'ok',
        total: 1,
        sampleSize: 1,
        from: '2026-01-01',
        to: '2026-01-01',
        upcoming: [],
        recent: [1, 2, 3, 4].map((day) => ({
          date: `2026-01-0${day}`,
          venue: `Venue ${day}`,
          city: 'Oxford',
          country: 'United Kingdom',
          countryCode: 'GB',
          tour: null,
          songs: 20,
          url: null,
        })),
        topSongs: ['Idioteque', 'Airbag', 'Lucky', 'Bodysnatchers', 'Nude', 'Reckoner'].map((name) => ({
          name,
          count: 1,
          cover: false,
          coverOf: null,
        })),
        artistUrl: 'https://www.setlist.fm/',
        statsUrl: 'https://www.setlist.fm/',
      }),
    }),
  )
  await page.route(/wikipedia\.org|audio-ssl\.itunes/, (route) => route.abort())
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

/** The search box says how many artists there are once the map has them. */
const mapLoaded = (page: Page) =>
  expect(page.getByLabel('Search artists')).toHaveAttribute('placeholder', /^Search [\d,]+ artists…$/, {
    timeout: 20_000,
  })

test('the map loads and search opens an artist', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await stubServices(page, false)
  await page.goto('/?map=flat')
  await mapLoaded(page)
  await expect(page.getByLabel('Search artists')).toHaveAttribute(
    'placeholder',
    `Search ${POINTS.length.toLocaleString('en-US')} artists…`,
  )
  await expect(page.locator('canvas').first()).toBeVisible()

  await page.getByLabel('Search artists').fill('Radiohead')
  await page.locator('.search-result', { hasText: 'Radiohead' }).first().click()
  await expect(page.locator('.detail-panel.visible h2')).toHaveText('Radiohead')
  // Radiohead has its own page address.
  await expect(page).toHaveURL(/\/artist\/radiohead\?map=flat$/)

  // Each top preview links to Apple Music and to a YouTube search for the song.
  const row = page.locator('.preview-row', { hasText: 'Paranoid Android' })
  await expect(row.getByRole('link', { name: /Apple Music/ })).toHaveAttribute('href', 'https://music.apple.com/us/album/1?i=1')
  await expect(row.getByRole('link', { name: /YouTube/ })).toHaveAttribute(
    'href',
    'https://www.youtube.com/results?search_query=Radiohead%20Paranoid%20Android',
  )

  // Each most-played live song shows an Apple Music icon, then a YouTube icon.
  await page.getByRole('tab', { name: /Live/ }).click()
  const icons = page.locator('.live-song', { hasText: 'Idioteque' }).locator('.live-song-links a')
  await expect(icons).toHaveCount(2)
  await expect(icons.nth(0)).toHaveAccessibleName('Open Idioteque in Apple Music')
  await expect(icons.nth(0)).toHaveAttribute(
    'href',
    'https://music.apple.com/search?term=Radiohead%20Idioteque',
  )
  await expect(icons.nth(1)).toHaveAccessibleName('Search YouTube for Idioteque')
  await expect(icons.nth(1)).toHaveAttribute(
    'href',
    'https://www.youtube.com/results?search_query=Radiohead%20Idioteque',
  )
  expect(errors).toEqual([])
})

test('the artist panel shows its similar artists without scrolling, and opens them', async ({ page }) => {
  await stubServices(page, false)
  const band = byName('Radiohead')
  const tags = ['rock', 'art rock', 'alternative rock', 'electronic', 'experimental', 'britpop', 'post-rock']
  await page.route(/\/rest\/v1\/bands/, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        id: band.id, name: band.name, type: 'Group', country: 'GB', begin_year: 1985, end_year: null,
        ended: false, primary_genre: band.g, tags, x: band.x, y: band.y, popularity: band.p,
        similar_ids: POINTS.filter((p) => p.id !== band.id).slice(0, 5).map((p) => p.id),
        wikidata_id: null, wiki_title: null,
      }),
    }),
  )
  await page.goto(`/?map=flat&artist=${band.id}`)
  const panel = page.locator('.detail-panel.visible')
  await expect(panel.locator('.neighbor-row')).toHaveCount(5, { timeout: 20_000 })
  await expect(panel.locator('.section-title')).toHaveText(['MUSIC DNA', 'TOP PREVIEWS', 'SIMILAR ARTISTS'])
  await expect(panel.locator('.neighbor-row').last()).toBeInViewport({ ratio: 1 })

  // Five tags, and the rest behind a button.
  await expect(panel.locator('span.tag-pill')).toHaveCount(5)
  await panel.getByRole('button', { name: '+2 more' }).click()
  await expect(panel.locator('span.tag-pill')).toHaveCount(7)

  const next = (await panel.locator('.neighbor-row strong').first().textContent()) ?? ''
  await panel.locator('.neighbor-row').first().click()
  await expect(panel.locator('h2')).toHaveText(next)
})

test('a signed-in user with three favourites gets a taste centre', async ({ page }) => {
  await stubServices(page, true)
  // Its button is hidden for now (SHOW_TASTE_CENTRE): open it the way signing in does.
  await page.addInitScript(() => window.sessionStorage.setItem('mu-taste-return', '1'))
  await page.goto('/?map=flat')
  await mapLoaded(page)
  const panel = page.locator('.taste-panel')
  await expect(panel.locator('.taste-home')).toContainText(/^Your centre sits in \S/)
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
  await page.goto(`/?taste=${link}&map=flat`)
  // The shared link is applied once the map has loaded, which is slow on CI machines.
  await mapLoaded(page)
  const panel = page.locator('.taste-panel')
  await expect(panel.locator('h2')).toHaveText('A shared taste centre', { timeout: 15_000 })
  await expect(panel.locator('.taste-home')).toContainText(/^Their centre sits in \S/)
  await expect(panel.locator('.taste-near-row')).toHaveCount(10)
  await expect(panel.locator('.taste-spread-label')).toContainText('Taste spread')

  // The visitor's own is hidden for now; closing drops the shared one from the address.
  await expect(panel.getByRole('button', { name: 'Find your own' })).toHaveCount(0)
  await panel.getByRole('button', { name: 'Close taste centre' }).click()
  await expect(panel).toHaveCount(0)
  await expect(page).not.toHaveURL(/taste=/)
})

test('a first visit shows the tutorial once', async ({ page }) => {
  await stubServices(page, false)
  // stubServices marks the intro as seen; undo that for the first load only.
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem('tutorial-test')) return
    window.sessionStorage.setItem('tutorial-test', '1')
    window.localStorage.removeItem('mu-welcome-seen')
  })
  await page.goto('/?map=flat')
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('#welcome-title')).toHaveText('Every dot is an artist')
  await page.keyboard.press('ArrowRight')
  await expect(dialog.locator('#welcome-title')).toHaveText('Search for your artist')
  await dialog.getByRole('button', { name: 'Back' }).click()
  await expect(dialog.locator('#welcome-title')).toHaveText('Every dot is an artist')
  // The arrows on the screenshot move like Back and Next.
  await dialog.getByRole('button', { name: 'Next step' }).click()
  await expect(dialog.locator('#welcome-title')).toHaveText('Search for your artist')
  // At 1440×900 the whole card fits on screen, with nothing to scroll, even with the
  // longest step's text.
  await expect(dialog.getByRole('button', { name: 'Next', exact: true })).toBeInViewport({ ratio: 1 })
  const body = dialog.locator('.tutorial-body')
  expect(await body.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
  await dialog.getByRole('button', { name: 'Previous step' }).click()
  await expect(dialog.locator('#welcome-title')).toHaveText('Every dot is an artist')
  await expect(dialog.getByRole('button', { name: 'Next', exact: true })).toBeInViewport({ ratio: 1 })
  expect(await body.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
  for (let step = 0; step < 2; step += 1) await dialog.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(dialog.locator('#welcome-title')).toHaveText('Hear who sounds alike')
  await expect(dialog.locator('.tutorial-count')).toHaveText('Step 3 of 3')
  await dialog.getByRole('button', { name: 'Start exploring' }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  // Loading and drawing the map takes a while on CI machines.
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('Skip tutorial closes it for good', async ({ page }) => {
  await stubServices(page, false)
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem('tutorial-test')) return
    window.sessionStorage.setItem('tutorial-test', '1')
    window.localStorage.removeItem('mu-welcome-seen')
  })
  await page.goto('/?map=flat')
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('#welcome-title')).toHaveText('Every dot is an artist')
  await dialog.getByRole('button', { name: 'Skip tutorial' }).click()
  await expect(dialog).toHaveCount(0)
  await page.reload()
  // Loading and drawing the map takes a while on CI machines.
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('the map is the globe only, with a profile menu last in the top bar', async ({ page }) => {
  await stubServices(page, false)
  // An old link that asked for the 2D map opens the globe, and the address drops `view`.
  const sphere = page.waitForRequest(/map_points_sphere\.json/)
  await page.goto('/?view=2d')
  await sphere
  await expect(page.locator('.globe-glow')).toBeVisible()
  await expect(page).not.toHaveURL(/view=2d/)
  await expect(page.getByRole('group', { name: 'Map view' })).toHaveCount(0)
  await expect(page.getByText(/\b[23]D\b/)).toHaveCount(0)

  // Signed out, the far-right control is a profile icon; only its menu's Sign in goes to Google.
  const authorize: string[] = []
  await page.route('**/auth/v1/authorize**', (route) => {
    authorize.push(route.request().url())
    return route.fulfill({ status: 200, body: 'google sign-in' })
  })
  const account = page.locator('.topbar-meta > :last-child').getByRole('button', { name: 'Account' })
  await account.click()
  const menu = page.getByRole('menu')
  await expect(menu.getByRole('menuitem', { name: 'Sign in' })).toBeVisible()
  expect(authorize).toEqual([])
  await page.mouse.click(640, 500)
  await expect(menu).toHaveCount(0)
  await account.click()
  await menu.getByRole('menuitem', { name: 'Sign in' }).click()
  await expect.poll(() => authorize.length).toBe(1)
  expect(authorize[0]).toContain('provider=google')
})

test('on a phone the profile icon is not left highlighted after closing its menu', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await context.newPage()
  await stubServices(page, false)
  await page.goto('/')
  const account = page.getByRole('button', { name: 'Account' })
  const colour = () => account.evaluate((element) => getComputedStyle(element).color)
  const muted = await colour()
  await account.tap()
  await expect(page.getByRole('menu')).toBeVisible()
  expect(await colour()).not.toBe(muted)
  await account.tap()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect.poll(colour).toBe(muted)
  await context.close()
})

test('an artist page address opens that artist, and selecting another moves the address', async ({ page }) => {
  await stubServices(page, false)
  await page.goto('/artist/radiohead?map=flat')
  await expect(page.locator('.detail-panel.visible h2')).toHaveText('Radiohead', { timeout: 20_000 })
  await expect(page).toHaveURL(/\/artist\/radiohead\?map=flat$/)

  await page.getByLabel('Search artists').fill('Sigur')
  await page.locator('.search-result', { hasText: 'Sigur Rós' }).first().click()
  await expect(page.locator('.detail-panel.visible h2')).toHaveText('Sigur Rós')
  await expect(page).toHaveURL(/\/artist\/sigur-ros\?map=flat$/)

  await page.goBack()
  await expect(page.locator('.detail-panel.visible h2')).toHaveText('Radiohead')
  await expect(page).toHaveURL(/\/artist\/radiohead\?map=flat$/)

  // An unknown address still opens the map.
  await page.goto('/artist/not-a-real-artist-xyz?map=flat')
  await mapLoaded(page)
  await expect(page.locator('.detail-panel.visible')).toHaveCount(0)
})

test('the globe opens straight away, even while the session is still being refreshed', async ({ page }) => {
  await stubServices(page, true)
  await page.addInitScript((session) => {
    const expired = { ...session, expires_at: 1_700_000_000 }
    window.localStorage.setItem('sb-bgampwegdzazptfejnle-auth-token', JSON.stringify(expired))
  }, SESSION)
  await page.route(/auth\/v1\/token/, () => {}) // never answers
  await page.goto('/artist/radiohead')
  await expect(page.getByRole('group', { name: 'Globe' })).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('.detail-panel.visible h2')).toHaveText('Radiohead', { timeout: 20_000 })
  await expect(page).toHaveTitle(/^Radiohead:/)

  // The logo goes home.
  await page.getByRole('link', { name: 'My Music Universe home' }).click()
  await expect(page.locator('.detail-panel.visible')).toHaveCount(0)
  await expect(page).toHaveURL(/:\d+\/$/)
  await expect(page).toHaveTitle(/^My Music Universe/)
})

test('an artist with no home city says so on Origins', async ({ page }) => {
  await stubServices(page, false)
  await page.goto('/artist/rihanna')
  await expect(page.locator('.detail-panel.visible h2')).toHaveText('Rihanna', { timeout: 20_000 })
  const origins = page.getByRole('button', { name: 'Origins', exact: true })
  await origins.click({ timeout: 20_000 })
  await expect(page.locator('.off-origins')).toContainText('not on Origins', { timeout: 20_000 })
  await page.getByRole('button', { name: 'See on Echoes' }).click()
  await expect(page.locator('.off-origins')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Echoes', exact: true })).toHaveAttribute('aria-pressed', 'true')
})

test('favourites that fail to load can be tried again, and a star shows at once', async ({ page }) => {
  await stubServices(page, true)
  let broken = true
  await page.route(/rest\/v1\/favourites/, (route) => {
    if (route.request().method() !== 'GET') return route.fulfill({ status: 201, body: '' })
    if (broken) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"internal"}' })
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(FAVOURITES.map((p) => ({ band_id: p.id }))),
    })
  })
  await page.goto('/?map=flat')
  await mapLoaded(page)
  await page.getByLabel('Search artists').fill('Björk')
  await page.locator('.search-result', { hasText: 'Björk' }).first().click()
  const star = page.locator('.fav-star')
  await star.click()
  await expect(star).toHaveAttribute('aria-pressed', 'true')
  const retry = page.locator('.fav-error').getByRole('button', { name: 'Try again' })
  await expect(retry).toBeVisible({ timeout: 15_000 })
  broken = false
  await retry.click()
  await expect(retry).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.detail-panel.visible')).toHaveCount(0)
  // The three saved ones and the one starred before they arrived.
  await page.getByRole('button', { name: 'Account' }).click()
  await expect(page.locator('.account-count')).toHaveText('4 favourites')
})

test('a search engine keeps the readable page', async ({ browser }) => {
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  })
  const page = await context.newPage()
  const mapRequests: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('map_points')) mapRequests.push(request.url())
  })
  await page.goto('/', { waitUntil: 'load' })
  await page.waitForTimeout(1000)
  await expect(page.locator('h1')).toHaveText(/an interactive map of music/)
  await expect(page.locator('canvas')).toHaveCount(0)

  expect(mapRequests).toEqual([])
  await context.close()
})

test('a link from a genre page opens the globe on that genre', async ({ page }) => {
  await stubServices(page, false)
  await page.addInitScript(() => localStorage.setItem('mu-welcome-seen', '1'))
  await page.goto('/?genre=progressive%20metal')
  const count = POINTS.filter((point) => point.g === 'progressive metal').length
  await expect(page.locator('.filter-count')).toHaveText(`${count} artists match · progressive metal`, { timeout: 30_000 })
  await expect(page.locator('.colour-key-row.is-active')).toContainText('progressive metal')
  expect(new URL(page.url()).search).toBe('')
})

test('the colour key filters by genre, and Filters holds the rest with festivals last', async ({ page }) => {
  await stubServices(page, false)
  await page.goto('/?map=flat')
  await mapLoaded(page)
  const metal = page.locator('.colour-key-row', { hasText: 'Metal' })
  await metal.click()
  await expect(metal).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.filter-count')).toContainText('artists match')
  await metal.click()
  await expect(page.locator('.filter-count')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Clear all' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  await expect(page.locator('.filter-dock .legend-heading')).toHaveText([
    'Genres',
    'Country & type',
    'Fame & era',
    /^Festivals/,
  ])
  await expect(page.getByRole('button', { name: 'Close filters' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.locator('.colour-key')).toBeVisible()

  // The taste centre is hidden for now, its T key included.
  await page.keyboard.press('t')
  await expect(page.locator('.taste-panel')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /taste centre/i })).toHaveCount(0)
})

test('Live and About show the essentials first and the rest on request', async ({ page }) => {
  await stubServices(page, false)
  await page.goto('/?map=flat')
  await mapLoaded(page)
  await page.getByRole('button', { name: 'About this map' }).click()
  const about = page.getByRole('dialog', { name: 'About this map' })
  const legends = about.getByText('within their own genre')
  await expect(legends).toBeHidden()
  await about.getByText('How to read the map').click()
  await expect(legends).toBeVisible()
  // The tutorial opened from here has every step, each fitting the card.
  await about.getByRole('button', { name: 'Show the tutorial' }).click()
  const tutorial = page.getByRole('dialog')
  const body = tutorial.locator('.tutorial-body')
  for (let step = 1; step <= 8; step += 1) {
    await expect(tutorial.locator('.tutorial-count')).toHaveText(`Step ${step} of 8`)
    expect(await body.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeLessThanOrEqual(1)
    await tutorial.getByRole('button', { name: step < 8 ? 'Next' : 'Start exploring', exact: true }).click()
  }
  await expect(tutorial).toHaveCount(0)

  await page.getByLabel('Search artists').fill('Radiohead')
  await page.locator('.search-result', { hasText: 'Radiohead' }).first().click()
  await page.getByRole('tab', { name: /Live/ }).click()
  await expect(page.locator('.live-show')).toHaveCount(3)
  await expect(page.locator('.live-song')).toHaveCount(5)
  await page.getByRole('button', { name: 'Show all 6' }).click()
  await expect(page.locator('.live-song')).toHaveCount(6)
  await page.getByRole('button', { name: 'Show all 4' }).click()
  await expect(page.locator('.live-show')).toHaveCount(4)
  await page.getByRole('button', { name: 'Show fewer' }).first().click()
  await expect(page.locator('.live-show')).toHaveCount(3)
})
