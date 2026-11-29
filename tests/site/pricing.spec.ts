import { expect, test } from '@playwright/test';

test('the pricing page loads and the home page links to it', async ({ page, request }) => {
  expect((await request.get('/pricing')).status()).toBe(200);
  await page.goto('/');
  await expect(page.locator('a[href="/pricing"]').first()).toBeAttached();
});

test('the toggle switches the price, the state and the Pro link', async ({ page }) => {
  await page.goto('/pricing');
  const monthly = page.getByRole('button', { name: 'Monthly' });
  const annual = page.getByRole('button', { name: /Annual/ });
  const pro = page.locator('.plan.pro');
  await expect(monthly).toHaveAttribute('aria-pressed', 'true');
  await expect(pro).toContainText('$9.99');
  await expect(pro.getByRole('link', { name: /Get Pro/ })).toHaveAttribute('href', 'thoughtdesk://pro?cadence=monthly');
  await expect(page.getByText('(save 34%)')).toBeVisible();

  await annual.click();
  await expect(annual).toHaveAttribute('aria-pressed', 'true');
  await expect(monthly).toHaveAttribute('aria-pressed', 'false');
  await expect(pro).toContainText('$79');
  await expect(pro).toContainText('about $6.58 a month');
  await expect(pro.locator('[data-cadence="monthly"]')).toBeHidden();
  await expect(pro.getByRole('link', { name: /Get Pro/ })).toHaveAttribute('href', 'thoughtdesk://pro?cadence=yearly');
  await expect(page).toHaveURL(/\?cadence=yearly/);

  await monthly.click();
  await expect(pro).toContainText('$9.99');
  await expect(page).not.toHaveURL(/cadence/);
});

test('?cadence=yearly opens on the annual price', async ({ page }) => {
  await page.goto('/pricing?cadence=yearly');
  await expect(page.getByRole('button', { name: /Annual/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.plan.pro')).toContainText('$79');
});

test('the toggle does not animate when motion is reduced', async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  await page.goto('http://localhost:8790/pricing');
  for (const button of await page.locator('.cadence button').all()) {
    const duration = await button.evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(['0s', 'none']).toContain(duration.split(',')[0].trim());
  }
  await context.close();
});

test('the assistant caps are never shown', async ({ page }) => {
  await page.goto('/pricing');
  const text = await page.locator('body').innerText();
  const html = await page.content();
  for (const cap of ['$0.10', '$3.00', '$0.50']) {
    expect(text).not.toContain(cap);
    expect(html).not.toContain(cap);
  }
});

test('sync storage: 1 GB free, 10 GB on Pro, and no page promises it for good', async ({ page, request }) => {
  for (const path of ['/pricing', '/']) {
    await page.goto(path);
    await expect(page.locator('.plan').first(), path).toContainText('1 GB encrypted sync, free');
    await expect(page.locator('.plan.pro'), path).toContainText('10 GB encrypted sync');
  }
  for (const path of ['/', '/pricing', '/install', '/terms', '/privacy', '/pro/welcome']) {
    const html = await (await request.get(path)).text();
    expect(html, path).not.toMatch(/free for good|forever/i);
  }
});
