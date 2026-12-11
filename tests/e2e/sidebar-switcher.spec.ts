// Favorites, Databases and Canvases share one place under the sidebar's top
// rows: a switcher of separate buttons with icons (a tablist), then the chosen
// list. It remembers its choice, turns to a list when something is starred or
// made, and starts sensibly from the old folded sections (docs/sidebar-tidy.md).
import { test, expect, open, sidebarList, MOD } from './fixtures';
import { canvasesList, enableCanvas } from './canvas-kit';
import type { Page } from '@playwright/test';

const sidebar = (page: Page) => page.locator('.sidebar');
const tablist = (page: Page) => sidebar(page).getByRole('tablist', { name: 'Lists' });
const tab = (page: Page, name: 'Favorites' | 'Databases' | 'Canvases') => tablist(page).getByRole('tab', { name, exact: true });
const panel = (page: Page) => sidebar(page).getByRole('tabpanel');
const selected = (page: Page) => tablist(page).locator('[role="tab"][aria-selected="true"]');
const savedPrefs = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('thoughtdesk.prefs.v1') || '{}'));
/** Writes preferences now rather than after their short wait. */
const flush = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('td:flush')));
const setWidth = (page: Page, width: number) =>
  page.evaluate(async (width) => {
    const { prefs } = await import('/src/lib/prefs.svelte.ts' as string);
    prefs.sidebarWidth = width;
  }, width);

test('one switcher under the top rows: three buttons with icons, one list at a time, no stacked headings', async ({ page }) => {
  await enableCanvas(page);
  await open(page);

  await test.step('in order, each with its icon, Favorites first', async () => {
    await expect(tablist(page).getByRole('tab')).toHaveText(['Favorites', 'Databases', 'Canvases']);
    for (const [name, icon] of [['Favorites', 'star'], ['Databases', 'database'], ['Canvases', 'canvas']] as const) {
      await expect(tab(page, name).locator(`[data-icon="${icon}"]`)).toHaveCount(1);
    }
    await expect(selected(page)).toHaveText('Favorites');
  });

  await test.step('right under the top rows; Tags and Pages below, and no heading of the old sections left', async () => {
    const top = (await sidebar(page).locator('.top').boundingBox())!;
    const bar = (await tablist(page).boundingBox())!;
    const list = (await panel(page).boundingBox())!;
    expect(bar.y).toBeGreaterThan(top.y + top.height);
    expect(list.y).toBeGreaterThan(bar.y + bar.height);
    await expect(sidebar(page).locator('.section-title')).toHaveText(['Tags', 'Pages']);
    for (const old of ['Favorites', 'Databases', 'Canvases']) await expect(sidebar(page).locator('.section-head', { hasText: old })).toHaveCount(0);
    // On the rows' inset: the same 8px in from the left, and no wider (less a scrollbar when the lists overflow).
    const row = (await sidebar(page).locator('nav.views .nav-row').first().boundingBox())!;
    expect(bar.x).toBeCloseTo(row.x, 0);
    expect(bar.x + bar.width).toBeLessThanOrEqual(row.x + row.width + 0.5);
    expect(bar.width).toBeGreaterThan(row.width - 16);
  });

  await test.step('one panel, named by the chosen tab, showing only its list', async () => {
    await expect(panel(page)).toHaveCount(1);
    const id = await panel(page).getAttribute('id');
    for (const t of await tablist(page).getByRole('tab').all()) await expect(t).toHaveAttribute('aria-controls', id!);
    await expect(panel(page)).toHaveAttribute('aria-labelledby', (await selected(page).getAttribute('id'))!);
    await expect(panel(page).getByRole('tree', { name: 'Favorites' }).locator('[role="treeitem"]')).not.toHaveCount(0);

    await sidebarList(page, 'Databases');
    await expect(panel(page)).toHaveAttribute('aria-labelledby', (await tab(page, 'Databases').getAttribute('id'))!);
    await expect(panel(page).getByRole('tree', { name: 'Favorites' })).toHaveCount(0);
    await expect(panel(page).locator('.db-row', { hasText: 'Reading list' })).toBeVisible();

    await sidebarList(page, 'Canvases');
    await expect(panel(page).locator('.db-row')).toHaveCount(0);
    await expect(panel(page).getByRole('button', { name: 'Add a canvas' })).toBeVisible();
  });

  await test.step('the chosen one is filled like a chosen row (no accent); the others are clear', async () => {
    await sidebar(page).getByRole('button', { name: 'Home', exact: true }).click();
    await page.mouse.move(900, 600);
    await page.waitForTimeout(300);
    const chosenRow = await sidebar(page).locator('nav.views .nav-row.active').evaluate((el) => getComputedStyle(el).backgroundColor);
    await expect.poll(() => selected(page).evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(chosenRow);
    await expect.poll(() => tab(page, 'Favorites').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  });
});

test('the Databases list keeps its rows, counts, menu and dragging', async ({ page }) => {
  await open(page);
  await sidebarList(page, 'Databases');
  const row = panel(page).locator('.db-row', { hasText: 'Reading list' });
  await expect(row.locator('.count')).toHaveText(/^[1-9]/);
  await expect(row.locator('.nav-main')).toHaveAttribute('draggable', 'true');
  await row.locator('.nav-main').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('the chosen list is remembered after a restart', async ({ page }) => {
  await enableCanvas(page);
  await open(page);
  await sidebarList(page, 'Canvases');
  await flush(page);
  await expect.poll(() => savedPrefs(page)).toMatchObject({ sidebarList: 'canvases' });
  await page.reload();
  await sidebar(page).waitFor();
  await expect(selected(page)).toHaveText('Canvases');

  await sidebarList(page, 'Databases');
  await page.reload();
  await sidebar(page).waitFor();
  await expect(selected(page)).toHaveText('Databases');
  await expect(panel(page).locator('.db-row').first()).toBeVisible();
});

test('the keyboard: one Tab stop; arrows go round, Home and End to the ends, choosing as they go', async ({ page }) => {
  await enableCanvas(page);
  await open(page);

  await test.step('Tab from the last top row lands on the chosen tab only', async () => {
    await expect(tablist(page).locator('[tabindex="0"]')).toHaveCount(1);
    await expect(tablist(page).locator('[tabindex="-1"]')).toHaveCount(2);
    await sidebar(page).locator('.create').getByRole('button', { name: 'New database' }).focus();
    await page.keyboard.press('Tab');
    await expect(tab(page, 'Favorites')).toBeFocused();
    await expect(tab(page, 'Favorites')).not.toHaveCSS('box-shadow', 'none');
  });

  await test.step('the arrows move and choose, going round at the ends', async () => {
    const press = async (key: string, name: 'Favorites' | 'Databases' | 'Canvases') => {
      await page.keyboard.press(key);
      await expect(tab(page, name)).toBeFocused();
      await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
      await expect(tab(page, name)).toHaveAttribute('tabindex', '0');
    };
    await press('ArrowRight', 'Databases');
    await expect(panel(page).locator('.db-row').first()).toBeVisible();
    await press('ArrowRight', 'Canvases');
    await press('ArrowRight', 'Favorites');
    await press('ArrowLeft', 'Canvases');
    await press('Home', 'Favorites');
    await press('End', 'Canvases');
  });

  await test.step('Tab leaves the bar (no stop on the other tabs)', async () => {
    await page.keyboard.press('Tab');
    await expect(page.locator('[role="tab"]:focus')).toHaveCount(0);
  });
});

test('labels when the sidebar is wide enough; icons with their names as tips when it is narrow', async ({ page }) => {
  await enableCanvas(page);
  await open(page);
  const text = (name: 'Favorites' | 'Databases' | 'Canvases') => tab(page, name).locator('.text');

  await setWidth(page, 420);
  for (const name of ['Favorites', 'Databases', 'Canvases'] as const) {
    await expect(text(name)).toBeVisible();
    await expect(tab(page, name)).not.toHaveAttribute('data-tip', /.*/);
  }

  await setWidth(page, 208);
  for (const name of ['Favorites', 'Databases', 'Canvases'] as const) {
    await expect(text(name)).toBeHidden();
    // Still named, for screen readers and as a tooltip.
    await expect(tab(page, name)).toHaveAttribute('data-tip', name);
    await expect(tab(page, name)).toHaveAttribute('aria-label', name);
  }
  // Nothing spills: each button stays inside the sidebar.
  const side = (await sidebar(page).boundingBox())!;
  for (const t of await tablist(page).getByRole('tab').all()) {
    const b = (await t.boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(side.x + side.width);
  }

  await setWidth(page, 420);
  await expect(text('Databases')).toBeVisible();
});

test('starring, or making a canvas or a database, turns the switcher to where it went', async ({ page }) => {
  await enableCanvas(page);
  await open(page);
  await page.locator('[role=tree][aria-label=Pages]').getByText('Getting started').click();

  await test.step('starring the open page turns to Favorites, where it shows', async () => {
    await sidebarList(page, 'Canvases');
    await page.click('[data-tip="Add to Favorites"]');
    await expect(selected(page)).toHaveText('Favorites');
    await expect(panel(page).getByRole('tree', { name: 'Favorites' }).getByText('Getting started')).toBeVisible();
  });

  await test.step('un-starring stays where it is', async () => {
    await sidebarList(page, 'Databases');
    await page.click('[data-tip="Remove from Favorites"]');
    await expect(selected(page)).toHaveText('Databases');
  });

  await test.step('Ctrl+Shift+N turns to Canvases, with the new canvas in it', async () => {
    await page.keyboard.press(`${MOD}+Shift+KeyN`);
    await expect(page.locator('.board .viewport')).toBeVisible();
    await expect(selected(page)).toHaveText('Canvases');
    await expect(canvasesList(page).locator('[role="treeitem"]')).toHaveCount(1);
  });

  await test.step('a database from the palette turns to Databases', async () => {
    const before = await page.evaluate(async () => (await import('/src/lib/databases.svelte.ts' as string)).databases.list.length as number);
    await page.keyboard.press(`${MOD}+k`);
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('textbox');
    await expect(search).toBeFocused();
    await search.fill('Field notes');
    await page.locator('.hit', { hasText: 'New database “Field notes”' }).click();
    await expect(selected(page)).toHaveText('Databases');
    await expect(panel(page).locator('.db-row')).toHaveCount(before + 1);
    await expect(panel(page).locator('.db-row.active')).toHaveText(/Field notes/);
  });

  await test.step('not to a list hidden from the sidebar', async () => {
    await page.evaluate(async () => {
      const { prefs } = await import('/src/lib/prefs.svelte.ts' as string);
      prefs.sidebarHidden.favorites = true;
    });
    await expect(tab(page, 'Favorites')).toHaveCount(0);
    await page.click('[data-tip="Add to Favorites"]');
    await page.waitForTimeout(200);
    await expect(selected(page)).toHaveText('Databases');
  });
});

test('empty lists say what goes there, and offer to make one where that makes sense', async ({ page }) => {
  await enableCanvas(page);
  await open(page);
  // No favorites and no databases left.
  await page.evaluate(async () => {
    const { store } = await import('/src/lib/store.svelte.ts' as string);
    const { databases } = await import('/src/lib/databases.svelte.ts' as string);
    for (const p of store.favorites) store.toggleFavorite(p.id);
    for (const d of databases.list) await store.trashPage(d.id);
  });

  await sidebarList(page, 'Favorites');
  await expect(panel(page)).toContainText('Star a page to keep it here');
  await expect(panel(page).getByRole('button')).toHaveCount(0);

  await sidebarList(page, 'Databases');
  const addDb = panel(page).getByRole('button', { name: 'Add a database' });
  await expect(addDb).toBeVisible();
  await addDb.click();
  await expect(page.getByRole('dialog', { name: 'New database' })).toBeVisible();
  await page.keyboard.press('Escape');

  await sidebarList(page, 'Canvases');
  await expect(panel(page).getByRole('button', { name: 'Add a canvas' })).toBeVisible();
});

test.describe('saved before the switcher', () => {
  test('it starts on the first list that was left open, and the folded states go', async ({ page }) => {
    await enableCanvas(page, { prefs: { sections: { favorites: true, databases: false, tags: true } } });
    await open(page);
    await expect(selected(page)).toHaveText('Databases');
    // Tags keeps its own fold.
    await expect(sidebar(page).locator('.section-title', { hasText: 'Tags' })).toHaveAttribute('aria-expanded', 'false');
    await flush(page);
    await expect.poll(() => savedPrefs(page)).toMatchObject({ sidebarList: 'databases', sections: { tags: true } });
    expect((await savedPrefs(page)).sections).toEqual({ tags: true });
  });

  test('all three folded: it starts on Favorites', async ({ page }) => {
    await enableCanvas(page, { prefs: { sections: { favorites: true, databases: true, canvases: true } } });
    await open(page);
    await expect(selected(page)).toHaveText('Favorites');
  });

  test('a choice it does not know, or odd saved sections, start on Favorites without trouble', async ({ page }) => {
    await enableCanvas(page, { prefs: { sidebarList: 'galaxy', sections: 'folded' } });
    await open(page);
    await expect(selected(page)).toHaveText('Favorites');
  });
});

test.describe('without canvases in the build', () => {
  test('two buttons, Favorites and Databases; a saved Canvases choice shows Favorites and is kept', async ({ page }) => {
    await enableCanvas(page, { flag: false, prefs: { sidebarList: 'canvases' } });
    await open(page);
    await expect(tablist(page).getByRole('tab')).toHaveText(['Favorites', 'Databases']);
    await expect(selected(page)).toHaveText('Favorites');
    await expect(canvasesList(page)).toHaveCount(0);
    await flush(page);
    await expect.poll(async () => (await savedPrefs(page)).sidebarList).toBe('canvases');

    await tab(page, 'Favorites').focus();
    await page.keyboard.press('End');
    await expect(tab(page, 'Databases')).toBeFocused();
    await expect(selected(page)).toHaveText('Databases');
  });
});
