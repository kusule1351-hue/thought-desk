// The real two-computer sync test (tests/real): two debug builds of the app,
// driven over WebView2's remote debugging, with the real Rust side, real
// encryption and real files, through the local test relay. It needs the
// windows, the relay and Vite that scripts/sync-real.ps1 starts, so run it
// through that script:
//
//   pwsh scripts/sync-real.ps1
//
// `npm run e2e` (playwright.config.ts) never picks these up: its testDir is tests/e2e.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/real',
  timeout: 300_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: { actionTimeout: 15_000 },
});
