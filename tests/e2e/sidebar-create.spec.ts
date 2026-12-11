// The sidebar's top section ends with two actions, straight after the places
// and drawn exactly like them: New canvas (only in builds with canvases) and
// New database, each with its own kind's icon. They are buttons, never marked
// current, reached with Tab and run with Enter or Space (docs/sidebar-tidy.md).
import { test, expect, open } from './fixtures';
import { canvasesList, canvasesTab, enableCanvas } from './canvas-kit';
import type { Locator, Page } from '@playwright/test';

const top = (page: Page) => page.locator('.sidebar .top');
const create = (page: Page) => top(page).getByRole('group', { name: 'Create' });
const newCanvas = (page: Page) => create(page).getByRole('button', { name: 'New canvas' });
const newDatabase = (page: Page) => create(page).getByRole('button', { name: 'New database' });
/** A place that isn't the current one, to compare the create rows with. */
const place = (page: Page, name: string) => top(page).locator('nav.views').getByRole('button', { name, exact: true });
/** What the eye sees of a row: its button's text, its icon, and the row's box. */
const look = (button: Locator) =>
  button.evaluate((el) => {
    const s = getComputedStyle(el);
    const lead = el.querySelector('.lead')!;
    const label = el.querySelector('.label')!;
    const row = el.parentElement!.getBoundingClientRect();
    return {
      color: s.color,
      weight: s.fontWeight,
      size: s.fontSize,
      padding: s.padding,
      icon: getComputedStyle(lead).color,
      iconBox: [lead.getBoundingClientRect().width, lead.getBoundingClientRect().height],
      labelX: label.getBoundingClientRect().x,
      rowX: row.x,
      rowWidth: row.width,
      height: row.height,
      radius: getComputedStyle(el.parentElement!).borderRadius,
    };
  });
const rowBackground = (button: Locator) => button.evaluate((el) => getComputedStyle(el.parentElement!).backgroundColor);
const currentId = (page: Page) => page.evaluate(async () => (await import('/src/lib/store.svelte.ts' as string)).store.currentId as string | null);
const currentKind = (page: Page) =>
  page.evaluate(async () => {
    const { store } = await import('/src/lib/store.svelte.ts' as string);
    return (store.current?.kind ?? null) as string | null;
  });

test('the top section: one list, the places then New canvas and New database', async ({ page }) => {
  await enableCanvas(page);
  await open(page);

  await test.step('in that order, straight after Cowork, with nothing between', async () => {
    await expect(top(page).locator('nav.views').getByRole('button')).toHaveText(['Home', 'Study Hub', 'Plan', 'Calendar', 'Files', 'Cowork']);
    await expect(create(page).getByRole('button')).toHaveText(['New canvas', 'New database']);
    await expect(top(page).getByRole('button')).toHaveText(['Home', 'Study Hub', 'Plan', 'Calendar', 'Files', 'Cowork', 'New canvas', 'New database']);
    await expect(top(page).locator('.rule, hr, [role="separator"]')).toHaveCount(0);
    // The same step from Cowork to New canvas as from one place to the next.
    const box = async (b: Locator) => (await b.locator('..').boundingBox())!;
    const files = await box(place(page, 'Files'));
    const cowork = await box(place(page, 'Cowork'));
    const canvas = await box(newCanvas(page));
    const database = await box(newDatabase(page));
    const step = cowork.y - files.y;
    expect(canvas.y - cowork.y).toBeCloseTo(step, 1);
    expect(database.y - canvas.y).toBeCloseTo(step, 1);
  });

  await test.step('drawn like the places: colour, weight, size, padding, icon colour, height; their own icons, no plus, no count', async () => {
    await page.mouse.move(900, 600);
    await expect(place(page, 'Calendar')).not.toHaveAttribute('aria-current', /.*/);
    const calendar = await look(place(page, 'Calendar'));
    for (const row of [newCanvas(page), newDatabase(page)]) expect(await look(row)).toEqual(calendar);
    // Each kind's own icon, the one its pages show in the tree, the sections and the tabs.
    const kindIcon = (kind: string) =>
      page.evaluate(async (kind) => (await import('/src/lib/store.svelte.ts' as string)).store.defaultIcon({ id: '-', kind }) as string, kind);
    expect(await kindIcon('canvas')).toBe('canvas');
    expect(await kindIcon('database')).toBe('database');
    await expect(newCanvas(page).locator('[data-icon="canvas"]')).toHaveCount(1);
    await expect(newDatabase(page).locator('[data-icon="database"]')).toHaveCount(1);
    await expect(create(page).locator('[data-icon="plus"]')).toHaveCount(0);
    await expect(create(page).locator('.count')).toHaveCount(0);
    await expect(newCanvas(page)).toHaveAttribute('data-tip-key', 'Ctrl+Shift+N');
  });

  await test.step('the same hover as the places', async () => {
    await page.mouse.move(900, 600);
    const resting = await rowBackground(newCanvas(page));
    await place(page, 'Calendar').hover();
    await expect.poll(() => rowBackground(place(page, 'Calendar'))).not.toBe(resting);
    // Past the fade.
    await page.waitForTimeout(300);
    const hovered = await rowBackground(place(page, 'Calendar'));
    for (const row of [newCanvas(page), newDatabase(page)]) {
      await row.hover();
      await expect.poll(() => rowBackground(row)).toBe(hovered);
    }
    await page.mouse.move(900, 600);
    await expect.poll(() => rowBackground(newDatabase(page))).toBe(resting);
  });

  await test.step('New canvas makes one and opens it, and is never "current"', async () => {
    await newCanvas(page).click();
    await expect(page.locator('.board .viewport')).toBeVisible();
    expect(await currentKind(page)).toBe('canvas');
    // The sidebar turns to its Canvases list, where it shows, with the same icon.
    await expect(canvasesTab(page)).toHaveAttribute('aria-selected', 'true');
    await expect(canvasesList(page).locator('[role="treeitem"]')).toHaveCount(1);
    await expect(canvasesList(page).locator('[role="treeitem"] [data-icon="canvas"]')).toHaveCount(1);
    await expect(newCanvas(page)).not.toHaveAttribute('aria-current', /.*/);
    await page.mouse.move(900, 600);
    const calendar = await look(place(page, 'Calendar'));
    expect(await look(newCanvas(page))).toEqual(calendar);
  });

  await test.step('New database opens the sheet every way of making one starts from; it opens what it makes', async () => {
    const before = await page.evaluate(async () => (await import('/src/lib/databases.svelte.ts' as string)).databases.list.length as number);
    await newDatabase(page).click();
    const sheet = page.getByRole('dialog', { name: 'New database' });
    await expect(sheet).toBeVisible();
    await sheet.locator('.tile').first().click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => currentKind(page)).toBe('database');
    // The sidebar turns from Canvases to its Databases list, with the new one in it.
    await expect(page.locator('.sidebar').getByRole('tab', { name: 'Databases', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.sidebar .db-row')).toHaveCount(before + 1);
    await expect(page.locator('.sidebar .db-row.active')).toHaveCount(1);
  });
});

test('the create rows are buttons in tab order: Enter and Space run them', async ({ page }) => {
  await enableCanvas(page);
  await open(page);
  const start = await currentId(page);

  await test.step('Tab goes from the last place to New canvas, then New database', async () => {
    await top(page).locator('nav.views .nav-main').last().focus();
    await page.keyboard.press('Tab');
    await expect(newCanvas(page)).toBeFocused();
    // The keyboard's ring, as on the places.
    await expect(newCanvas(page)).not.toHaveCSS('box-shadow', 'none');
    await page.keyboard.press('Tab');
    await expect(newDatabase(page)).toBeFocused();
  });

  await test.step('Space on New canvas makes a canvas', async () => {
    await newCanvas(page).focus();
    await page.keyboard.press('Space');
    await expect(page.locator('.board .viewport')).toBeVisible();
    expect(await currentId(page)).not.toBe(start);
    expect(await currentKind(page)).toBe('canvas');
  });

  await test.step('Enter on New database opens its sheet', async () => {
    await newDatabase(page).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'New database' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'New database' })).toHaveCount(0);
  });
});

test('without canvases in the build, only New database shows', async ({ page }) => {
  await enableCanvas(page, { flag: false });
  await open(page);
  await expect(create(page).getByRole('button')).toHaveText(['New database']);
  await expect(page.getByRole('button', { name: 'New canvas' })).toHaveCount(0);
  await expect(page.locator('.sidebar').getByRole('tab')).toHaveText(['Favorites', 'Databases']);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true });

  test('the top rows are 44px tall', async ({ page }) => {
    await enableCanvas(page);
    await open(page);
    test.skip(!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)), 'this browser reports no coarse pointer');
    for (const row of [newCanvas(page), newDatabase(page), top(page).locator('nav.views .nav-row').first()]) {
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
  });
});
