/**
 * The canvas's menu and popover buttons are toggles (src/lib/trigger.ts): pressed
 * while its menu is open, a button closes it instead of opening it again. Escape
 * and a click elsewhere still close; another button closes the first and opens its own.
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { newCanvas, tool, viewport } from './canvas-kit';

const menu = (page: Page) => page.getByRole('menu');
const dialogs = (page: Page) => page.locator('.db-pop');

/** The shape button's caret: its bottom-right corner. */
async function caret(button: Locator) {
  const box = (await button.boundingBox())!;
  await button.click({ position: { x: box.width - 4, y: box.height - 4 } });
}

/** Opens, closes and opens again with the same button; `shown` is what it opens. */
async function toggles(press: () => Promise<void>, shown: Locator, gone: Locator) {
  await press();
  await expect(shown).toBeVisible();
  await press();
  await expect(gone).toHaveCount(0);
  await press();
  await expect(shown).toBeVisible();
}

test('each menu button closes its own menu: shapes, video and the zoom pill', async ({ page }) => {
  await newCanvas(page);
  const zoomPill = page.locator('.board .zb .pct');
  const menus: { name: string; press: () => Promise<void>; item: string }[] = [
    { name: 'shapes', press: () => caret(tool(page, 'shape')), item: 'Rectangle' },
    { name: 'video', press: () => tool(page, 'video').click(), item: 'Video File…' },
    { name: 'zoom', press: () => zoomPill.click(), item: 'Zoom to Fit' },
  ];
  for (const m of menus) {
    await test.step(m.name, async () => {
      await toggles(m.press, page.getByRole('menuitem', { name: m.item }), menu(page));
      // Escape still closes it, and so does a click on the board.
      await page.keyboard.press('Escape');
      await expect(menu(page)).toHaveCount(0);
      await m.press();
      await expect(menu(page)).toBeVisible();
      const vp = (await viewport(page).boundingBox())!;
      await page.mouse.click(vp.x + 40, vp.y + 40);
      await expect(menu(page)).toHaveCount(0);
    });
  }

  // The keyboard too: Enter on the focused button opens and closes it.
  await zoomPill.focus();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toBeVisible();
  await zoomPill.focus();
  await page.keyboard.press('Enter');
  await expect(menu(page)).toHaveCount(0);

  // Another button: the first menu closes and the second opens.
  await tool(page, 'video').click();
  await expect(page.getByRole('menuitem', { name: 'Video File…' })).toBeVisible();
  await zoomPill.click();
  await expect(page.getByRole('menuitem', { name: 'Zoom to Fit' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Video File…' })).toHaveCount(0);
  await expect(menu(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);

  // Closing by its button doesn't also pick the tool under it: the shape button stays as it was.
  await caret(tool(page, 'shape'));
  await expect(menu(page)).toBeVisible();
  await tool(page, 'shape').click();
  await expect(menu(page)).toHaveCount(0);
  await expect(tool(page, 'shape')).toHaveAttribute('aria-pressed', 'false');
});

test('each popover button closes its own box: page, database, link and embed', async ({ page }) => {
  await newCanvas(page);
  const boxes: { id: string; label: string }[] = [
    { id: 'page', label: 'Add a page' },
    { id: 'database', label: 'Add a database' },
    { id: 'link', label: 'Link' },
    { id: 'embed', label: 'Embed' },
  ];
  for (const b of boxes) {
    await test.step(b.id, async () => {
      await toggles(() => tool(page, b.id).click(), page.getByRole('dialog', { name: b.label, exact: true }), dialogs(page));
      await page.keyboard.press('Escape');
      await expect(dialogs(page)).toHaveCount(0);
    });
  }

  // Another button: one box at a time.
  await tool(page, 'link').click();
  await expect(page.getByRole('dialog', { name: 'Link', exact: true })).toBeVisible();
  await tool(page, 'embed').click();
  await expect(page.getByRole('dialog', { name: 'Embed', exact: true })).toBeVisible();
  await expect(dialogs(page)).toHaveCount(1);
  await tool(page, 'page').click();
  await expect(page.getByRole('dialog', { name: 'Add a page', exact: true })).toBeVisible();
  await expect(dialogs(page)).toHaveCount(1);
  // A tool closes it too, and a click on the board.
  await tool(page, 'sticky').click();
  await expect(dialogs(page)).toHaveCount(0);
  await tool(page, 'select').click();
  await tool(page, 'link').click();
  await expect(dialogs(page)).toHaveCount(1);
  const vp = (await viewport(page).boundingBox())!;
  await page.mouse.click(vp.x + 40, vp.y + 40);
  await expect(dialogs(page)).toHaveCount(0);

  // The video menu's "Video Link…" box belongs to the video button: pressing it closes the box.
  await tool(page, 'video').click();
  await page.getByRole('menuitem', { name: 'Video Link…' }).click();
  await expect(page.getByRole('dialog', { name: 'Video Link', exact: true })).toBeVisible();
  await tool(page, 'video').click();
  await expect(dialogs(page)).toHaveCount(0);
  await expect(menu(page)).toHaveCount(0);
});
