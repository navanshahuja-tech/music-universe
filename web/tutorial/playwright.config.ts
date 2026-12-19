import { defineConfig, devices } from '@playwright/test'

/**
 * Captures the tutorial's screenshots (tutorial/capture.e2e.ts) from the production
 * build, with Opeth's real data served from tutorial/fixtures. Kept apart from the e2e
 * config so normal test runs skip it. Run after `npm run build`:
 *   npx playwright test -c tutorial/playwright.config.ts
 * It runs twice: on desktop (1280×800) and as an iPhone 13, whose shots the tutorial
 * shows on phones. Raw PNGs land in tutorial/out/; `python3 tutorial/encode.py` turns them into the WebP
 * files in src/assets/tutorial/.
 */
export default defineConfig({
  testDir: '.',
  testMatch: 'capture.e2e.ts',
  timeout: 120_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'off',
    launchOptions: {
      args: [
        '--use-gl=swiftshader',
        '--enable-unsafe-swiftshader',
        '--autoplay-policy=no-user-gesture-required',
      ],
      ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
    },
  },
  projects: [
    // 3× pixels: desktop shots are cut small (capture.e2e.ts FRAME), so they still fill
    // the tutorial's frame sharply on a 2× screen.
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 3 } },
    { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } },
  ],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: true,
    timeout: 30_000,
    cwd: '..',
  },
})
