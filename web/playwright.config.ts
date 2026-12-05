import { defineConfig } from '@playwright/test'

/**
 * One end-to-end smoke test (e2e/smoke.e2e.ts) against the production build, served by
 * `vite preview`. Run `npm run build` first, then `npm run e2e`. Supabase and the other
 * services are stubbed inside the test, so it never touches the real database.
 * PW_CHROMIUM can point at an already installed Chromium (e.g. in a cloud sandbox).
 */
export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    viewport: { width: 1440, height: 900 },
    trace: 'off',
    launchOptions: {
      args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'],
      ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
    },
  },
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
})
