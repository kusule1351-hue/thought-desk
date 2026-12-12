// The README's pictures (readme.spec.ts here), taken from the interface in the browser
// preview, as a release build shows it: Canvas, the assistant and sync on, as
// .github/workflows/release.yml builds it; Share to web off.
//
//   npm --prefix server ci                                      once: the test relay's packages
//   npx playwright test -c tests/shots/playwright.config.ts --workers=1
//
// It starts its own preview (port 1420) and test relay (port 8788) from this checkout and
// stops them when it ends; it won't use servers already running there, so stop those first.
// The pictures are written to .github/readme/, and PNG copies to SHOTS_PNG_DIR
// (~/td-shots-view/after by default).
import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig({
  testDir: '.',
  testMatch: 'readme.spec.ts',
  outputDir: path.join(ROOT, 'test-results', 'shots'),
  timeout: 360_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:1420',
    locale: 'en-US',
    actionTimeout: 10_000,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npx vite --port 1420 --strictPort',
      cwd: ROOT,
      url: 'http://localhost:1420',
      reuseExistingServer: false,
      timeout: 90_000,
      // As release.yml sets them. VITE_PUBLISH is cleared so Share to web stays out whatever the shell has.
      env: { VITE_CANVAS: '1', VITE_ASSISTANT: '1', VITE_SYNC: '1', VITE_PUBLISH: '' },
    },
    {
      // The live-session relay (server/) in test mode, as playwright.config.ts at the root starts it.
      command: 'npm --prefix server run test-relay',
      cwd: ROOT,
      url: 'http://localhost:8788',
      reuseExistingServer: false,
      timeout: 120_000,
      env: { WRANGLER_SEND_METRICS: 'false' },
    },
  ],
});
