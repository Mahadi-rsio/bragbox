import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  use: {
    baseURL: 'http://127.0.0.1:4410',
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
  },
  webServer: {
    command: 'pnpm start',
    url: 'http://127.0.0.1:4410/healthz',
    env: {
      PORT: '4410', SITE_URL: 'http://127.0.0.1:4410', DATABASE_URL: '',
      MEDIA_DIR: 'test-results/media', SQLITE_FILE: ':memory:', BOOTSTRAP_SECRET: 'playwright-local-setup-key',
      BETTER_AUTH_SECRET: 'playwright-test-session-key-over-32-characters'
    }
  }
})
