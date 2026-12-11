// Canvas (docs/canvas.md): an endless board of cards, shapes and arrows,
// stored as a page. These tests make one from the sidebar and use it the way
// a person would: placing every kind of item, moving, resizing, connecting,
// undoing, coming back after a reload, finding its words in search,
// exporting and importing. The sidebar section, the other ways to make one
// and the build flag are in canvas-sidebar.spec.ts; videos in canvas-video.spec.ts.
import type { Page } from '@playwright/test';
import { test, expect, open, MOD } from './fixtures';
import { camera, centre, enableCanvas, items, newCanvas, storedBoard, tool, untilTyping, viewport } from './canvas-kit';

const PNG_1PX = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

/** The page point for a world point, with the board's camera now. */
async function screenOf(page: Page, wx: number, wy: number) {
  const box = (await viewport(page).boundingBox())!;
  const c = await camera(page);
  return { x: box.x + c.x + wx * c.z, y: box.y + c.y + wy * c.z };
}

/** Picks a tool from the toolbar and places its item at a world point, then types `words` (if any) and leaves the card. */
async function place(page: Page, toolId: string, wx: number, wy: number, words = '') {
  await tool(page, toolId).click();
  const p = await screenOf(page, wx, wy);
  await page.mouse.click(p.x, p.y);
  await untilTyping(page);
  if (words) await page.keyboard.type(words);
  await page.keyboard.press('Escape');
}

const item = (page: Page, text: string) => items(page).filter({ hasText: text });

/** The middle of an item on screen. */
async function middle(page: Page, text: string) {
  const box = (await item(page, text).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function pageMenu(page: Page, name: string) {
  await page.locator('.main-pane .pane-nav [data-tip="More"]').click();
  await page.getByRole('menuitem', { name }).click();
}

test.describe('making a canvas', () => {
  test('the sidebar makes one; it opens empty, with its tools and zoom', async ({ page }) => {
    await newCanvas(page);
    await expect(page.getByRole('heading', { name: 'A blank canvas' })).toBeVisible();
    await expect(page.getByText('Double-click anywhere to write. Drag in images, links or pages.')).toBeVisible();
    await expect(page.getByRole('toolbar', { name: 'Canvas tools' })).toBeVisible();
    await expect(tool(page, 'select')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Zoom 100%, more options' })).toBeVisible();
    // It's a page like any other: in the sidebar, with the canvas icon.
    await expect(page.locator('.sidebar [role="tree"]').getByText('Untitled').first()).toBeVisible();
  });

  test('every kind of item can be placed', async ({ page }) => {
    await newCanvas(page);

    await test.step('text: double-click the empty board', async () => {
      const p = await screenOf(page, -300, -200);
      await page.mouse.dblclick(p.x, p.y);
      await untilTyping(page);
      await page.keyboard.type('A thought');
      await page.keyboard.press('Escape');
      await expect(page.locator('.board .k-text')).toContainText('A thought');
    });

    await test.step('sticky note, rectangle and (by key) ellipse', async () => {
      await place(page, 'sticky', 0, -200, 'Sticky words');
      await expect(page.locator('.board .k-sticky')).toContainText('Sticky words');
      await expect(page.locator('.board .k-sticky')).toHaveAttribute('data-sticky', 'sand');
      await place(page, 'shape', 300, -200, 'Box');
      await expect(page.locator('.board .k-shape:not(.ellipse)')).toContainText('Box');
      // The keyboard picks the ellipse (O), then a click places it.
      await page.keyboard.press('o');
      await expect(tool(page, 'shape')).toHaveAttribute('aria-pressed', 'true');
      await expect(tool(page, 'shape')).toHaveAttribute('aria-label', 'Ellipse');
      const p = await screenOf(page, 500, -200);
      await page.mouse.click(p.x, p.y);
      await untilTyping(page);
      await page.keyboard.press('Escape');
      await expect(page.locator('.board .k-shape.ellipse')).toHaveCount(1);
    });

    await test.step('image: picked from the computer, with its caption', async () => {
      const chooser = page.waitForEvent('filechooser');
      await tool(page, 'image').click();
      await (await chooser).setFiles({ name: 'dot.png', mimeType: 'image/png', buffer: PNG_1PX });
      await expect(page.locator('.board .k-image')).toHaveCount(1);
      await expect(page.locator('.board .k-image .cap')).toHaveText('dot');
      await expect(page.locator('.board .k-image img')).toHaveJSProperty('complete', true);
    });

    await test.step('page: a live preview card that opens the page', async () => {
      await tool(page, 'page').click();
      await page.getByRole('combobox', { name: 'Find a page' }).fill('Getting');
      await page.getByRole('option', { name: 'Getting started' }).click();
      await expect(page.locator('.board .k-page')).toContainText('Getting started');
      await expect(page.locator('.board .k-page .foot')).toContainText('Edited');
    });

    await test.step('database: a link card that opens it', async () => {
      await tool(page, 'database').click();
      await page.getByRole('option', { name: 'Reading list' }).click();
      const card = page.locator('.board .k-link', { hasText: 'Reading list' });
      await expect(card).toContainText('Database');
    });

    await test.step('link: an address and a title', async () => {
      await tool(page, 'link').click();
      await page.getByRole('textbox', { name: 'Web address' }).fill('example.org/notes');
      await page.getByRole('textbox', { name: 'Title (optional)' }).fill('Example notes');
      await page.getByRole('button', { name: 'Add Link' }).click();
      const card = page.locator('.board .k-link', { hasText: 'Example notes' });
      await expect(card).toContainText('example.org');
    });

    const stored = await storedBoard(page);
    const kinds = stored.items.map((i) => (i.kind === 'shape' ? `shape:${i.shape}` : i.kind === 'link' && i.page ? 'database' : i.kind)).sort();
    expect(kinds).toEqual(['database', 'image', 'link', 'page', 'shape:ellipse', 'shape:rect', 'sticky', 'text']);
    expect(stored.items.find((i) => i.kind === 'link' && !i.page)!.url).toBe('https://example.org/notes');
    expect(String(stored.items.find((i) => i.kind === 'image')!.src)).toMatch(/^tdfile:\/\/localhost\/[a-z0-9]+\.png$/);
  });

  test('a sticky note takes a colour from its bar', async ({ page }) => {
    await newCanvas(page);
    await place(page, 'sticky', 0, 0, 'Colour me');
    await item(page, 'Colour me').click();
    const bar = page.getByRole('toolbar', { name: 'Item actions' });
    await expect(bar).toBeVisible();
    await bar.getByRole('button', { name: 'Sage' }).click();
    await expect(item(page, 'Colour me')).toHaveAttribute('data-sticky', 'sage');
    await expect(bar.getByRole('button', { name: 'Sage' })).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('moving around', () => {
  test('the wheel pans; Ctrl+wheel and the zoom pill zoom the board, not the app', async ({ page }) => {
    await newCanvas(page);
    const c = await centre(page);
    await page.mouse.move(c.x, c.y);
    const before = await camera(page);
    await page.mouse.wheel(40, 120);
    await expect.poll(async () => (await camera(page)).y).toBeCloseTo(before.y - 120, 0);
    expect((await camera(page)).x).toBeCloseTo(before.x - 40, 0);

    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await expect.poll(async () => (await camera(page)).z).toBeCloseTo(Math.exp(0.22), 2);
    // The app's own zoom didn't move.
    expect(await page.evaluate(async () => (await import('/src/lib/prefs.svelte.ts' as string)).prefs.zoom)).toBe(1);

    await page.getByRole('button', { name: 'Zoom Out', exact: true }).click();
    await expect(page.locator('.board .zb .pct')).toHaveText('100%');
    await page.getByRole('button', { name: 'Zoom In', exact: true }).click();
    await expect(page.locator('.board .zb .pct')).toHaveText('150%');

    await test.step('the zoom menu: 100%, and the background', async () => {
      await page.locator('.board .zb .pct').click();
      await page.getByRole('menuitem', { name: /Zoom to 100%/ }).click();
      await expect(page.locator('.board .zb .pct')).toHaveText('100%');
      await page.locator('.board .zb .pct').click();
      await page.getByRole('menuitem', { name: 'Plain' }).click();
      await expect(page.locator('.board .dots').first()).toHaveCSS('opacity', '0');
    });

    await test.step('zoom never goes past 400% or under 10%', async () => {
      await page.mouse.move(c.x, c.y);
      await page.keyboard.down('Control');
      for (let n = 0; n < 8; n++) await page.mouse.wheel(0, -500);
      await page.keyboard.up('Control');
      await expect.poll(async () => (await camera(page)).z).toBeCloseTo(4, 3);
      await page.keyboard.down('Control');
      for (let n = 0; n < 12; n++) await page.mouse.wheel(0, 500);
      await page.keyboard.up('Control');
      await expect.poll(async () => (await camera(page)).z).toBeCloseTo(0.1, 3);
    });

    await test.step('fit shows everything, at 100% at most', async () => {
      await place(page, 'sticky', 0, 0, 'Fit me');
      await page.getByRole('button', { name: 'Zoom to Fit' }).click();
      await expect.poll(async () => (await camera(page)).z).toBeCloseTo(1, 3);
      await expect(item(page, 'Fit me')).toBeInViewport();
    });
  });

  test('Space and the hand tool drag the view', async ({ page }) => {
    await newCanvas(page);
    const c = await centre(page);
    await tool(page, 'hand').click();
    const before = await camera(page);
    await page.mouse.move(c.x, c.y);
    await page.mouse.down();
    await page.mouse.move(c.x + 90, c.y + 50, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await camera(page)).x).toBeCloseTo(before.x + 90, 0);
    expect((await camera(page)).y).toBeCloseTo(before.y + 50, 0);
  });
});

test.describe('changing items', () => {
  test('dragging moves; a handle resizes, with the size shown; Ctrl+arrows nudge', async ({ page }) => {
    await newCanvas(page);
    await place(page, 'sticky', 0, 0, 'Mover');
    const start = (await storedBoard(page)).items[0] as { x: number; y: number; width: number; height: number };
    expect([start.width, start.height]).toEqual([176, 176]);

    const m = await middle(page, 'Mover');
    await page.mouse.move(m.x, m.y);
    await page.mouse.down();
    await page.mouse.move(m.x + 60, m.y + 30, { steps: 3 });
    await page.mouse.move(m.x + 120, m.y + 80, { steps: 3 });
    await page.mouse.up();
    await expect.poll(async () => (await storedBoard(page)).items[0]).toMatchObject({ x: start.x + 120, y: start.y + 80 });

    await item(page, 'Mover').click();
    const handle = page.locator('.board [data-handle="se"]');
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + 30, h.y + 20, { steps: 3 });
    await page.mouse.move(h.x + h.width / 2 + 60, h.y + h.height / 2 + 40, { steps: 3 });
    await expect(page.locator('.board .hud')).toHaveText('236 × 216');
    await page.mouse.up();
    await expect(page.locator('.board .hud')).toHaveCount(0);
    await expect.poll(async () => (await storedBoard(page)).items[0]).toMatchObject({ width: 236, height: 216 });

    // A sticky note can't get smaller than 120 × 120.
    const h2 = (await handle.boundingBox())!;
    await page.mouse.move(h2.x + h2.width / 2, h2.y + h2.height / 2);
    await page.mouse.down();
    await page.mouse.move(h2.x - 400, h2.y - 400, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await storedBoard(page)).items[0]).toMatchObject({ width: 120, height: 120 });

    const at = (await storedBoard(page)).items[0] as { x: number; y: number };
    await page.keyboard.press(`${MOD}+ArrowRight`);
    await page.keyboard.press(`${MOD}+Shift+ArrowDown`);
    await expect.poll(async () => (await storedBoard(page)).items[0]).toMatchObject({ x: at.x + 8, y: at.y + 1 });
  });

  test('dragging near another item snaps to it and shows a guide', async ({ page }) => {
    await newCanvas(page);
    await place(page, 'sticky', -150, 0, 'Left');
    await place(page, 'sticky', 150, 140, 'Right');
    const m = await middle(page, 'Right');
    await page.mouse.move(m.x, m.y);
    await page.mouse.down();
    // 137px up: 3px short of lining up with Left's top, inside the 6px pull.
    await page.mouse.move(m.x, m.y - 70, { steps: 3 });
    await page.mouse.move(m.x, m.y - 137, { steps: 3 });
    await expect(page.locator('.board .guide').first()).toBeVisible();
    await page.mouse.up();
    const b = await storedBoard(page);
    const left = b.items.find((i) => JSON.stringify(i.content).includes('Left'))!;
    const right = b.items.find((i) => JSON.stringify(i.content).includes('Right'))!;
    expect(right.y).toBe(left.y);
  });

  test('selecting with a marquee, duplicating, copying and pasting', async ({ page }) => {
    await newCanvas(page);
    await place(page, 'sticky', -120, 0, 'One');
    await place(page, 'sticky', 120, 0, 'Two');
    const a = await screenOf(page, -260, -150);
    const b = await screenOf(page, 260, 150);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('.board .item.selected')).toHaveCount(2);
    // Several selected: outlines, no handles and no bar.
    await expect(page.locator('.board [data-handle]')).toHaveCount(0);
    await expect(page.getByRole('toolbar', { name: 'Item actions' })).toHaveCount(0);

    await page.keyboard.press(`${MOD}+d`);
    await expect(items(page)).toHaveCount(4);
    await page.keyboard.press(`${MOD}+c`);
    await page.keyboard.press(`${MOD}+v`);
    await expect(items(page)).toHaveCount(6);
    await page.keyboard.press(`${MOD}+a`);
    await expect(page.locator('.board .item.selected')).toHaveCount(6);
  });

  test('undo and redo; making and typing is one step; deleting offers Undo', async ({ page }) => {
    await newCanvas(page);
    await place(page, 'sticky', 0, 0, 'Undo me');
    await place(page, 'shape', 300, 0, 'Shape');
    await expect(items(page)).toHaveCount(2);
    await page.keyboard.press(`${MOD}+z`);
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, 'Undo me')).toBeVisible();
    await page.keyboard.press(`${MOD}+z`);
    await expect(items(page)).toHaveCount(0);
    await page.keyboard.press(`${MOD}+Shift+z`);
    await expect(item(page, 'Undo me')).toBeVisible();
    await page.keyboard.press(`${MOD}+y`);
    await expect(item(page, 'Shape')).toBeVisible();

    await item(page, 'Undo me').click();
    await page.keyboard.press('Delete');
    await expect(items(page)).toHaveCount(1);
    const toast = page.locator('.toast', { hasText: 'Deleted 1 item' });
    await expect(toast).toBeVisible();
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(item(page, 'Undo me')).toBeVisible();
  });

  test('a click never rings the board or a card; the keyboard does', async ({ page }) => {
    await newCanvas(page);
    await place(page, 'sticky', 0, 0, 'Ring');
    const vp = viewport(page);
    const card = item(page, 'Ring');
    const before = () => card.evaluate((el) => getComputedStyle(el, '::before').content);

    // A key press, then a click on the empty board (this drew a ring round the whole board).
    await page.keyboard.press('v');
    const empty = await screenOf(page, -420, 260);
    await page.mouse.click(empty.x, empty.y);
    await expect(vp).toBeFocused();
    await expect(vp).toHaveCSS('box-shadow', 'none');

    // A key, then a click on a card: its selection, without the focus ring outside it.
    await page.keyboard.press('v');
    await card.click();
    await expect(card).toBeFocused();
    expect(await before()).toBe('none');

    // Tab onto the card: the focus ring shows.
    await tool(page, 'select').focus();
    await page.keyboard.press('Tab');
    await expect(card).toBeFocused();
    expect(await before()).not.toBe('none');

    // Deleting it from the keyboard leaves the keyboard on the board, ringed.
    await page.keyboard.press('Delete');
    await expect(items(page)).toHaveCount(0);
    await expect(vp).toBeFocused();
    await expect(vp).not.toHaveCSS('box-shadow', 'none');
  });

  test('an empty new text card is not kept', async ({ page }) => {
    await newCanvas(page);
    const p = await screenOf(page, 0, 0);
    await page.mouse.dblclick(p.x, p.y);
    await expect(items(page)).toHaveCount(1);
    await untilTyping(page);
    await page.keyboard.press('Escape');
    await expect(items(page)).toHaveCount(0);
    await expect((await storedBoard(page)).items).toEqual([]);
  });
});

test.describe('connectors', () => {
  test('drawn from a side dot to another item, then labelled; and with the keyboard', async ({ page }) => {
    await newCanvas(page);
    await place(page, 'sticky', -200, 0, 'Cause');
    await place(page, 'sticky', 200, 0, 'Effect');
    // Nothing selected, so hovering shows the side dots.
    await page.keyboard.press('Escape');
    const from = await middle(page, 'Cause');
    await page.mouse.move(from.x, from.y);
    const dot = page.locator('.board [data-anchor="right"]');
    await expect(dot).toBeVisible();
    const d = (await dot.boundingBox())!;
    const to = await middle(page, 'Effect');
    await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x - 40, to.y, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 2 });
    await page.mouse.up();
    await expect(page.locator('.board g.edge[data-edge]')).toHaveCount(1);
    await expect(page.locator('.board g.edge[data-edge]')).toHaveAttribute('aria-label', 'Connector from Cause to Effect');
    await expect(page.locator('.board .said')).toHaveText('Connected Cause to Effect');

    // The new connector is selected: Enter names it.
    await page.keyboard.press('Enter');
    await page.getByRole('textbox', { name: 'Connector label' }).fill('leads to');
    await page.keyboard.press('Enter');
    await expect(page.locator('.board .edge-label')).toHaveText('leads to');

    const stored = await storedBoard(page);
    expect(stored.edges).toHaveLength(1);
    expect(stored.edges[0]).toMatchObject({ fromSide: 'right', label: 'leads to', toEnd: 'arrow' });

    await test.step('moving a card redraws its connector', async () => {
      const path = page.locator('.board g.edge path.line').first();
      const before = await path.getAttribute('d');
      const m = await middle(page, 'Effect');
      await page.mouse.move(m.x, m.y);
      await page.mouse.down();
      await page.mouse.move(m.x, m.y + 100, { steps: 4 });
      await page.mouse.up();
      await expect.poll(() => path.getAttribute('d')).not.toBe(before);
    });

    await test.step('the keyboard: A on a card, arrows to the target, Enter', async () => {
      await page.keyboard.press(`${MOD}+z`);
      await page.keyboard.press(`${MOD}+z`);
      await page.keyboard.press(`${MOD}+z`);
      await expect(page.locator('.board g.edge[data-edge]')).toHaveCount(0);
      await item(page, 'Cause').click();
      await page.keyboard.press('a');
      await expect(page.locator('.board .said')).toContainText('Connecting from Cause');
      await page.keyboard.press('ArrowRight');
      await expect(page.locator('.board .said')).toHaveText('Target: Effect');
      await page.keyboard.press('Enter');
      await expect(page.locator('.board g.edge[data-edge]')).toHaveCount(1);
    });

    await test.step('deleting a card takes its connectors with it', async () => {
      await item(page, 'Effect').click();
      await page.keyboard.press('Delete');
      await expect(page.locator('.board g.edge[data-edge]')).toHaveCount(0);
      expect((await storedBoard(page)).edges).toEqual([]);
    });
  });
});

test.describe('keeping and finding', () => {
  test('everything is there after a reload, with the view as it was', async ({ page }) => {
    await newCanvas(page);
    await page.evaluate(async () => {
      const { store } = await import('/src/lib/store.svelte.ts' as string);
      await store.update(store.currentId, { title: 'Plans board' });
    });
    await place(page, 'sticky', -200, 0, 'Kept note');
    await place(page, 'text', 200, 0, 'Kept text');
    await item(page, 'Kept note').click();
    await page.keyboard.press('a');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Zoom In', exact: true }).click();
    await expect(page.locator('.board .zb .pct')).toHaveText('150%');
    await page.waitForTimeout(700);
    await storedBoard(page);

    await page.reload();
    await page.locator('.sidebar').waitFor();
    // (A canvas is in the Canvases list and the page tree alike: its row in the tree, whichever list is showing.)
    if (!(await page.locator('.board').isVisible())) await page.locator('.sidebar').getByRole('tree', { name: 'Pages', exact: true }).getByText('Plans board').click();
    await expect(item(page, 'Kept note')).toBeVisible();
    await expect(item(page, 'Kept text')).toBeVisible();
    await expect(page.locator('.board g.edge[data-edge]')).toHaveCount(1);
    await expect(page.locator('.board .zb .pct')).toHaveText('150%');
  });

  test('search finds the words on a canvas, and opens it', async ({ page }) => {
    await newCanvas(page);
    await page.evaluate(async () => {
      const { store } = await import('/src/lib/store.svelte.ts' as string);
      await store.update(store.currentId, { title: 'Wildlife board' });
    });
    await place(page, 'sticky', 0, 0, 'Quokka migration routes');
    await storedBoard(page);
    await page.locator('.sidebar').getByText('Getting started').click();
    await expect(page.locator('.board')).toHaveCount(0);

    await page.keyboard.press('Control+k');
    await page.keyboard.type('quokka');
    const hit = page.locator('.hit', { hasText: 'Wildlife board' });
    await expect(hit).toBeVisible();
    await expect(hit).toContainText('Quokka migration');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Quokka migration routes')).toBeVisible();
  });

  test('exports a PNG and a JSON Canvas file, and imports one', async ({ page }) => {
    await newCanvas(page);
    await place(page, 'sticky', -150, 0, 'Export me');
    await place(page, 'shape', 150, 0, 'And me');

    await pageMenu(page, 'Export as PNG');
    await expect.poll(() => page.evaluate(() => (window as any).__lastExport?.ext)).toBe('png');
    const png = await page.evaluate(() => {
      const bytes = (window as any).__lastExport.bytes as Uint8Array;
      return { head: Array.from(bytes.slice(0, 8)), size: bytes.length, w: new DataView(bytes.buffer, bytes.byteOffset).getUint32(16), h: new DataView(bytes.buffer, bytes.byteOffset).getUint32(20) };
    });
    expect(png.head).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(png.w).toBeGreaterThan(400);
    expect(png.h).toBeGreaterThan(100);

    await pageMenu(page, 'Export as JSON Canvas');
    await expect.poll(() => page.evaluate(() => (window as any).__lastExport?.ext)).toBe('canvas');
    const json = await page.evaluate(() => JSON.parse(new TextDecoder().decode((window as any).__lastExport.bytes)));
    expect(json.nodes).toHaveLength(2);
    expect(json.nodes.map((n: { type: string }) => n.type)).toEqual(['text', 'text']);
    expect(json.nodes.find((n: { text: string }) => n.text.includes('Export me')).color).toBe('3');

    // Into a new canvas: the file brings both items back.
    await newCanvas(page, { open: false });
    await expect(items(page)).toHaveCount(0);
    const chooser = page.waitForEvent('filechooser');
    await pageMenu(page, 'Import JSON Canvas…');
    await (await chooser).setFiles({ name: 'board.canvas', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(json)) });
    await expect(items(page)).toHaveCount(2);
    await expect(page.locator('.toast', { hasText: 'Added 2 items' })).toBeVisible();
    await expect(page.locator('.board .k-sticky')).toContainText('Export me');
    await expect(page.locator('.board .k-shape')).toContainText('And me');
  });
});

test.describe('JSON Canvas', () => {
  test('every kind goes out and comes back the same; other apps’ files come in as the nearest kind', async ({ page }) => {
    await enableCanvas(page);
    await open(page);
    const result = await page.evaluate(async () => {
      const { toJsonCanvas, fromJsonCanvas } = await import('/src/lib/canvas/jsoncanvas.ts' as string);
      const { helpers } = await import('/src/lib/canvas/io.ts' as string);
      const { makeItem, makeEdge } = await import('/src/lib/canvas/model.ts' as string);
      const { store } = await import('/src/lib/store.svelte.ts' as string);
      const pageId = store.roots.find((p: { title: string }) => p.title === 'Getting started')!.id;
      const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
      const items = [
        makeItem({ kind: 'text', x: 0, y: 0, width: 260, height: 64, z: 1, content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Plan' }] }, para('First line')] }),
        makeItem({ kind: 'sticky', x: 300, y: 0, z: 2, color: 'lilac', content: [para('Sticky')] }),
        makeItem({ kind: 'shape', shape: 'ellipse', x: 0, y: 200, z: 3, content: [para('Round')] }),
        makeItem({ kind: 'shape', shape: 'rect', x: 200, y: 200, z: 4, content: [] }),
        makeItem({ kind: 'image', x: 400, y: 200, z: 5, src: 'tdfile://localhost/abc123.png', title: 'Chart' }),
        makeItem({ kind: 'page', x: 0, y: 400, z: 6, page: pageId }),
        makeItem({ kind: 'link', x: 400, y: 400, z: 7, url: 'https://example.org/', title: 'Example' }),
      ];
      const edges = [makeEdge({ fromNode: items[0].id, toNode: items[1].id, fromSide: 'right', toSide: 'left', label: 'then' }), makeEdge({ fromNode: items[1].id, toNode: items[2].id, fromEnd: 'arrow', toEnd: 'none' })];
      const out = toJsonCanvas({ items, edges }, helpers());
      const text = JSON.stringify(out);
      const back = fromJsonCanvas(JSON.parse(text), helpers());

      const foreign = fromJsonCanvas(
        {
          nodes: [
            { id: 'a', type: 'text', x: 0, y: 0, width: 250, height: 60, text: '# Hello\n\nSome **bold** words' },
            { id: 'b', type: 'text', x: 300, y: 0, width: 200, height: 200, text: 'Coloured', color: '4' },
            { id: 'c', type: 'group', x: -50, y: -50, width: 700, height: 400, label: 'Group' },
            { id: 'd', type: 'file', x: 0, y: 300, width: 400, height: 300, file: 'notes/Idea.md' },
            { id: 'e', type: 'link', x: 500, y: 300, width: 400, height: 300, url: 'https://example.com' },
          ],
          edges: [
            { id: 'x', fromNode: 'a', toNode: 'b', fromSide: 'right', toSide: 'left' },
            { id: 'y', fromNode: 'a', toNode: 'nowhere' },
          ],
        },
        helpers(),
      );
      let notCanvas = '';
      try {
        fromJsonCanvas({ hello: 1 }, helpers());
      } catch (e) {
        notCanvas = String(e);
      }
      return { out, items, edges, back, foreign, notCanvas };
    });

    // Out: the standard's node types, each with the extra field.
    expect(result.out.nodes.map((n: { type: string }) => n.type)).toEqual(['text', 'text', 'text', 'text', 'file', 'file', 'link']);
    expect(result.out.nodes[0].text).toBe('## Plan\n\nFirst line');
    expect(result.out.nodes[1].color).toBe('6');
    expect(result.out.nodes[4].file).toBe('attachments/abc123.png');
    expect(result.out.nodes[5].file).toBe('Getting started.md');
    expect(result.out.nodes[6].url).toBe('https://example.org/');
    expect(result.out.edges[0]).toMatchObject({ fromSide: 'right', toSide: 'left', label: 'then' });
    expect(result.out.nodes.every((n: { thoughtdesk?: unknown }) => !!n.thoughtdesk)).toBe(true);

    // Back: the same board.
    const strip = (b: { items: Record<string, unknown>[]; edges: Record<string, unknown>[] }) => ({
      items: [...b.items].sort((x, y) => (x.z as number) - (y.z as number)),
      edges: b.edges,
    });
    expect(strip(result.back)).toEqual(strip({ items: result.items, edges: result.edges }));

    // From another app: Markdown becomes rich text, colour makes a sticky, a group a shape behind, a file a card naming it, a bad edge is dropped.
    const f = result.foreign;
    const byKind = (k: string) => f.items.filter((i: { kind: string }) => i.kind === k);
    expect(byKind('text').length).toBe(2);
    expect(JSON.stringify(byKind('text')[0].content)).toContain('"heading"');
    expect(JSON.stringify(byKind('text')[0].content)).toContain('"bold"');
    expect(byKind('sticky')[0]).toMatchObject({ color: 'sage' });
    expect(byKind('shape')[0]).toMatchObject({ shape: 'rect', width: 700 });
    expect(byKind('shape')[0].z).toBeLessThan(Math.min(...f.items.filter((i: { kind: string }) => i.kind !== 'shape').map((i: { z: number }) => i.z)));
    expect(JSON.stringify(byKind('text')[1].content)).toContain('Idea.md');
    expect(byKind('link')[0]).toMatchObject({ url: 'https://example.com' });
    expect(f.edges).toHaveLength(1);
    expect(result.notCanvas).not.toBe('');
  });
});
