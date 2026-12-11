// Making a canvas from anywhere (docs/canvas.md, Making one): the sidebar's
// New canvas row and its Canvases list (a tab of the switcher under the top
// rows, docs/sidebar-tidy.md), the search palette, Ctrl+Shift+N and the "/"
// menu. Canvases show whenever the build has them: there is no setting.
import { test, expect, open, sidebarList, MOD } from './fixtures';
import { canvasesList, canvasesTab, enableCanvas, newCanvas } from './canvas-kit';

const rows = (page: import('@playwright/test').Page) => canvasesList(page).locator('[role="treeitem"]');

test.describe('the Canvases list', () => {
  test('a tab of the switcher; empty, it offers the first canvas; it lists them, and can be hidden', async ({ page }) => {
    await enableCanvas(page);
    await open(page);
    const add = canvasesList(page).getByRole('button', { name: 'Add a canvas' });

    await test.step('its tab has the canvas icon, and there is no + beside it (New canvas is a top row)', async () => {
      await expect(canvasesTab(page)).toBeVisible();
      await expect(canvasesTab(page).locator('[data-icon="canvas"]')).toHaveCount(1);
      await expect(page.locator('.sidebar .lists [data-icon="plus"]')).toHaveCount(0);
      await expect(page.locator('.sidebar .section-head', { hasText: 'Canvases' })).toHaveCount(0);
    });

    await test.step('empty: a row that makes the first one', async () => {
      await sidebarList(page, 'Canvases');
      await expect(add).toBeVisible();
      await expect(rows(page)).toHaveCount(0);
      await add.click();
      await expect(page.locator('.board .viewport')).toBeVisible();
    });

    await test.step('the new canvas is listed, open, and in the page tree too', async () => {
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page).first()).toHaveAttribute('aria-selected', 'true');
      await expect(add).toHaveCount(0);
      const id = await page.evaluate(async () => (await import('/src/lib/store.svelte.ts' as string)).store.currentId);
      await expect(page.locator('[role=tree][aria-label=Pages] .row[aria-selected="true"]')).toHaveCount(1);
      expect(id).toBeTruthy();
    });

    await test.step('a page leaves the list; trashing a canvas takes it out', async () => {
      await page.locator('[role=tree][aria-label=Pages]').getByText('Getting started').click();
      await expect(rows(page).first()).toHaveAttribute('aria-selected', 'false');
      await rows(page).first().click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to Trash' }).click();
      await expect(rows(page)).toHaveCount(0);
    });

    await test.step('it can be hidden like the other lists (right-click its tab), and shown again', async () => {
      await canvasesTab(page).click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Hide from Sidebar' }).click();
      await expect(canvasesTab(page)).toHaveCount(0);
      await expect(canvasesList(page)).toHaveCount(0);
      await expect(page.locator('.sidebar').getByRole('tab', { name: 'Favorites', exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('.toast', { hasText: 'Canvases is hidden.' })).toBeVisible();
      await page.locator('.toast', { hasText: 'Canvases is hidden.' }).getByRole('button', { name: 'Undo' }).click();
      // Back, and chosen again: the choice was kept while it was hidden.
      await expect(canvasesTab(page)).toHaveAttribute('aria-selected', 'true');
      await expect(canvasesList(page)).toHaveCount(1);
    });
  });

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true });
    test("the switcher's tabs grow to a 44px target", async ({ page }) => {
      await enableCanvas(page);
      await open(page);
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      for (const tab of await page.locator('.sidebar').getByRole('tab').all()) {
        expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    });
  });
});

test('the palette, Ctrl+Shift+N and the "/" menu make canvases too; the shortcut is listed', async ({ page }) => {
  await enableCanvas(page);
  await open(page);

  await test.step('the palette: the New Canvas command', async () => {
    await page.keyboard.press(`${MOD}+k`);
    await page.keyboard.type('new canvas');
    const command = page.locator('.hit', { has: page.locator('.hit-title', { hasText: /^New Canvas$/ }) });
    await expect(command).toBeVisible();
    await command.click();
    await expect(page.locator('.board .viewport')).toBeVisible();
    await expect(rows(page)).toHaveCount(1);
  });

  await test.step('the palette: a canvas named after what was typed', async () => {
    // Let the last palette finish closing: reopened mid-fade, it comes back as it was.
    await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0);
    await page.keyboard.press(`${MOD}+k`);
    const search = page.getByRole('dialog', { name: 'Search' }).getByRole('textbox');
    await expect(search).toBeFocused();
    await search.fill('Roadmap');
    const make = page.locator('.hit', { hasText: 'New canvas “Roadmap”' });
    await expect(make).toBeVisible();
    await expect(make.locator('.hit-time')).toHaveText('Canvas');
    await make.click();
    await expect(rows(page).filter({ hasText: 'Roadmap' })).toHaveCount(1);
    await expect(page.locator('.board .viewport')).toBeVisible();
  });

  await test.step('Ctrl+Shift+N, even with a board in front', async () => {
    await page.locator('.board .viewport').click({ position: { x: 40, y: 40 } });
    await page.keyboard.press(`${MOD}+Shift+KeyN`);
    await expect(rows(page)).toHaveCount(3);
    await expect(rows(page).last()).toHaveAttribute('aria-selected', 'true');
  });

  await test.step('the shortcut is listed (and can be changed) with the canvas keys', async () => {
    await page.keyboard.press(`${MOD}+Slash`);
    const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
    await expect(help).toBeVisible();
    const row = help.locator('.row', { has: page.locator('.what', { hasText: /^New canvas$/ }) });
    await expect(row.locator('kbd')).toHaveText(['Ctrl', 'Shift', 'N']);
    await expect(help.locator('.row', { has: page.locator('.what', { hasText: /^Video$/ }) }).locator('kbd')).toHaveText(['M']);
    await page.keyboard.press('Escape');
  });

  await test.step('"/canvas" in a page makes one inside it, linked where it was typed', async () => {
    await page.locator('[role=tree][aria-label=Pages]').getByText('Getting started').click();
    await page.click('.ProseMirror');
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/canvas');
    await page.waitForTimeout(300);
    await page.keyboard.press('Enter');
    await expect(page.locator('.board .viewport')).toBeVisible();
    await expect(rows(page)).toHaveCount(4);
    const inside = await page.evaluate(async () => {
      const { store } = await import('/src/lib/store.svelte.ts' as string);
      const parent = store.byId.get(store.current.parentId);
      return { kind: store.current.kind, parent: parent?.title };
    });
    expect(inside).toEqual({ kind: 'canvas', parent: 'Getting started' });
  });
});

test.describe('who sees it', () => {
  test('without the build flag there is no canvas anywhere, and a canvas page is kept safe', async ({ page }) => {
    await enableCanvas(page, { flag: false });
    await open(page);
    await expect(canvasesTab(page)).toHaveCount(0);
    await expect(canvasesList(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New canvas' })).toHaveCount(0);
    // The switcher has two buttons: Favorites and Databases.
    await expect(page.locator('.sidebar').getByRole('tab')).toHaveText(['Favorites', 'Databases']);

    // Its shortcut does nothing, and the palette doesn't offer it.
    await page.keyboard.press(`${MOD}+Shift+KeyN`);
    await page.keyboard.press(`${MOD}+k`);
    await page.keyboard.type('canvas');
    await expect(page.locator('.hit', { hasText: /New canvas/i })).toHaveCount(0);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(async () => (await import('/src/lib/store.svelte.ts' as string)).store.all.some((p: { kind?: string }) => p.kind === 'canvas'))).toBe(false);

    // Settings → Sidebar has no Canvases switch.
    await page.evaluate(async () => {
      const { ui } = await import('/src/lib/ui.svelte.ts' as string);
      ui.settingsSection = 'sidebar';
      ui.settingsOpen = true;
    });
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog.getByRole('switch', { name: 'Show Databases in the sidebar' })).toBeVisible();
    await expect(dialog.getByRole('switch', { name: 'Show Canvases in the sidebar' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // A canvas made elsewhere (a newer version, another computer) opens as a note, not an editor.
    await page.evaluate(async () => {
      const { store } = await import('/src/lib/store.svelte.ts' as string);
      await store.create(null, { kind: 'canvas' });
    });
    await expect(page.getByText("Canvases aren't available in this version.")).toBeVisible();
    await expect(page.locator('.board')).toHaveCount(0);
  });

  test('with the flag, canvases always show: no setting, and an old saved one changes nothing', async ({ page }) => {
    // Saved by a test build that had a "Show Canvas" switch, turned off.
    await enableCanvas(page, { prefs: { canvasOn: false } });
    await open(page);
    await expect(canvasesTab(page)).toBeVisible();

    await page.evaluate(async () => {
      const { ui } = await import('/src/lib/ui.svelte.ts' as string);
      ui.settingsSection = 'general';
      ui.settingsOpen = true;
    });
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('switch', { name: 'Show Canvas' })).toHaveCount(0);
    await expect(dialog.getByText('Show Canvas', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // The old key is gone the next time preferences are saved.
    await page.evaluate(async () => {
      const { prefs } = await import('/src/lib/prefs.svelte.ts' as string);
      prefs.sidebarWidth = 280;
    });
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('thoughtdesk.prefs.v1') || '{}'))).toMatchObject({ sidebarWidth: 280 });
    expect(await page.evaluate(() => 'canvasOn' in JSON.parse(localStorage.getItem('thoughtdesk.prefs.v1') || '{}'))).toBe(false);

    await newCanvas(page, { open: false });
    await expect(page.getByRole('heading', { name: 'A blank canvas' })).toBeVisible();
  });
});
