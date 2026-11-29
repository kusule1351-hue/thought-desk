import { expect, test } from '@playwright/test';

const FILES = {
  windows: 'Thought.Desk_0.10.0_x64-setup.exe',
  mac: 'Thought.Desk_0.10.0_universal.dmg',
  linux: 'Thought.Desk_0.10.0_amd64.AppImage',
  deb: 'Thought.Desk_0.10.0_amd64.deb',
};

test('the install page shows the files, sizes and checksums of the latest release', async ({ page, request }) => {
  expect((await request.get('/install')).status()).toBe(200);
  await page.goto('/install');
  for (const name of Object.values(FILES)) await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect(page.locator('[data-installer="windows"]')).toContainText('4.6 MB');
  await expect(page.locator('[data-installer="windows"] code.full')).toHaveText('a'.repeat(64));
  await expect(page.locator('[data-installer="mac"] code.full')).toHaveText('b'.repeat(64));
  await expect(page.locator('[data-installer="linux"] code.full').first()).toHaveText('c'.repeat(64));
  await expect(page.locator('[data-installer="windows"] summary')).toContainText('aaaaaaaaaaaa…');
  await expect(page.locator('a[data-release]').first()).toHaveAttribute('href', 'https://github.com/kusule1351-hue/thought-desk/releases/tag/v0.10.0');
});

test('the SmartScreen note is in the Windows card only', async ({ page }) => {
  await page.goto('/install');
  await expect(page.getByText('Smart App Control')).toHaveCount(1);
  await expect(page.locator('[data-installer="windows"]').getByText('Smart App Control')).toHaveCount(1);
  await expect(page.locator('[data-installer="windows"]').getByText('protected your PC')).toHaveCount(1);
  for (const other of ['mac', 'linux']) await expect(page.locator(`[data-installer="${other}"]`)).not.toContainText('SmartScreen');
});

test('/download stays a redirect', async ({ request }) => {
  for (const path of ['/download', '/download/windows', '/download/mac', '/download/linux-deb']) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(302);
  }
  const win = await request.get('/download/windows', { maxRedirects: 0 });
  expect(win.headers().location).toContain(FILES.windows);
});

test('no page claims a 4 MB download', async ({ request }) => {
  for (const path of ['/', '/install']) {
    const html = await (await request.get(path)).text();
    expect(html, path).not.toMatch(/\b4 MB\b/);
  }
  const home = await (await request.get('/')).text();
  expect(home).toContain('4.6 MB');
});

test("the visitor's system comes first", async ({ browser }) => {
  const context = await browser.newContext({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15' });
  const page = await context.newPage();
  await page.goto('http://localhost:8790/install');
  await expect(page.locator('.installer').first()).toHaveAttribute('data-installer', 'mac');
  await context.close();
});
