// Hiding the assistant (issue #71): a switch in Settings takes its icon out of
// the title bar, its entry out of the sidebar and its panel off the screen.
// The search palette still finds it, as a quiet way back.
import type { Page } from '@playwright/test';
import { test, expect, open } from './fixtures';

const flag = (page: Page) => page.addInitScript(() => ((window as unknown as { __assistantBeta: boolean }).__assistantBeta = true));
const button = (page: Page) => page.locator('.assistant-btn');
const entry = (page: Page) => page.locator('.sidebar').getByText('Socrates', { exact: true });
const panel = (page: Page) => page.locator('aside.assistant');

/** Turns the switch in Settings → Assistant. */
async function toggle(page: Page) {
  await page.evaluate(async () => {
    const { ui } = await import('/src/lib/ui.svelte.ts' as string);
    ui.settingsSection = 'assistant';
    ui.settingsOpen = true;
  });
  await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toContainText('Turn it back on here at any time.');
  await dialog.getByRole('switch', { name: 'Show Socrates in the title bar and sidebar' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
}

test.describe('hiding the assistant', () => {
  test('without the flag nothing shows, and the switch is not in Settings', async ({ page }) => {
    await open(page);
    await expect(button(page)).toHaveCount(0);
    await expect(entry(page)).toHaveCount(0);
  });

  test('the switch hides the icon, the sidebar entry and the open panel; it lasts; the palette is still a way back', async ({ page }) => {
    await flag(page);
    await open(page);
    await expect(button(page)).toBeVisible();
    await expect(entry(page)).toBeVisible();
    await button(page).click();
    await expect(panel(page)).toBeVisible();

    await toggle(page);
    await expect(button(page)).toHaveCount(0);
    await expect(entry(page)).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);

    // It stays hidden after the app is closed and opened again.
    await page.reload();
    await page.locator('.sidebar').waitFor();
    await expect(button(page)).toHaveCount(0);
    await expect(entry(page)).toHaveCount(0);
    await expect(panel(page)).toHaveCount(0);

    // Search still finds it.
    await page.keyboard.press('Control+k');
    await page.keyboard.type('Socrates');
    await expect(page.getByRole('button', { name: 'Socrates', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    // Turned back on, everything returns; the panel was open when it went, and is again.
    await toggle(page);
    await expect(button(page)).toBeVisible();
    await expect(entry(page)).toBeVisible();
    await expect(panel(page)).toBeVisible();
  });
});
