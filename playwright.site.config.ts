// The website's tests (site/): the Worker in `wrangler dev`, pointed at a fake
// "latest release" so nothing asks the real GitHub.
//
//   cd site; npm test        (or: npx playwright test -c playwright.site.config.ts)
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/site',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-site' }]] : 'list',
  outputDir: 'test-results-site',
  use: {
    baseURL: 'http://localhost:8790',
    viewport: { width: 1280, height: 820 },
    locale: 'en-US',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 820 } } }],
  webServer: [
    {
      command: 'node tests/site/fixture-release.mjs',
      url: 'http://127.0.0.1:8791/releases/latest',
      reuseExistingServer: false,
      timeout: 15_000,
    },
    {
      command: 'npx wrangler dev --port 8790 --var RELEASES_API:http://127.0.0.1:8791/releases/latest',
      cwd: 'site',
      url: 'http://localhost:8790/pricing',
      reuseExistingServer: false,
      timeout: 90_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
  ],
});
