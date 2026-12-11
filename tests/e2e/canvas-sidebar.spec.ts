// Making a canvas from anywhere (docs/canvas.md, Making one): the sidebar's
// Canvases section and its +, the search palette, Ctrl+Shift+N and the "/"
// menu. Canvases show whenever the build has them: there is no setting.
import { test, expect, open, MOD } from './fixtures';
import { canvasesSection, enableCanvas, newCanvas } from './canvas-kit';

const rows = (page: import('@playwright/test').Page) => canvasesSection(page).locator('[role="treeitem"]');

test.describe('the Canvases section', () => {
  test('lists canvases; its + shows on hover and to the keyboard, and makes one', async ({ page }) => {
    await enableCanvas(page);
    await open(page);
    const section = canvasesSection(page);
    const plus = section.getByRole('button', { name: 'New canvas' });

    await test.step('empty: a row that makes the first one', async () => {
      await expect(section.locator('.section-title')).toHaveText('Canvases');
      await expect(section.getByRole('button', { name: 'Add a canvas' })).toBeVisible();
      await expect(rows(page)).toHaveCount(0);
    });

    await test.step('the + is hidden until the header is hovered', async () => {
      await page.mouse.move(900, 600);
      await expect(plus).toHaveCSS('opacity', '0');
      await section.locator('.section-head').hover();
      await expect(plus).toHaveCSS('opacity', '1');
      await expect(plus).toHaveAttribute('data-tip', 'New canvas');
      await expect(plus).toHaveAttribute('data-tip-key', `Ctrl+Shift+N`);
    });

    await test.step('…and whenever the keyboard is on the header', async () => {
      await page.mouse.move(900, 600);
      await expect(plus).toHaveCSS('opacity', '0');
      await section.locator('.section-title').focus();
      await page.keyboard.press('Tab');
      await expect(plus).toBeFocused();
      await expect(plus).toHaveCSS('opacity', '1');
      await page.keyboard.press('Enter');
      await expect(page.locator('.board .viewport')).toBeVisible();
    });

    await test.step('the new canvas is listed, open, and in the page tree too', async () => {
      await expect(rows(page)).toHaveCount(1);
      await expect(rows(page).first()).toHaveAttribute('aria-selected', 'true');
      await expect(section.getByRole('button', { name: 'Add a canvas' })).toHaveCount(0);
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

    await test.step('it can be hidden like the other sections, and shown again', async () => {
      await section.locator('.section-title').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Hide from Sidebar' }).click();
      await expect(canvasesSection(page)).toHaveCount(0);
      await expect(page.locator('.toast', { hasText: 'Canvases is hidden.' })).toBeVisible();
      await page.locator('.toast', { hasText: 'Canvases is hidden.' }).getByRole('button', { name: 'Undo' }).click();
      await expect(canvasesSection(page)).toHaveCount(1);
    });
  });

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true });
    test('the + always shows, with a 44px target', async ({ page }) => {
      await enableCanvas(page);
      await open(page);
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
      const plus = canvasesSection(page).getByRole('button', { name: 'New canvas' });
      await expect(plus).toHaveCSS('opacity', '1');
      const target = await plus.evaluate((el) => {
        const s = getComputedStyle(el, '::after');
        return { w: s.width, h: s.height, position: s.position };
      });
      expect(target).toEqual({ w: '44px', h: '44px', position: 'absolute' });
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
    await expect(canvasesSection(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'New canvas' })).toHaveCount(0);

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
    await expect(canvasesSection(page)).toBeVisible();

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
