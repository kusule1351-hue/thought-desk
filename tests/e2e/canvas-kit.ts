/**
 * Shared steps for the canvas tests: turning the feature on (the build
 * flag; nothing else hides it), making a canvas, and finding its parts.
 */
import type { Page } from '@playwright/test';
import { expect, open } from './fixtures';

/**
 * Turns the canvas on before the app loads (or leaves it off with `flag: false`).
 * The first load also marks the welcome screen done, plus any `prefs` given.
 */
export async function enableCanvas(page: Page, opts: { flag?: boolean; prefs?: Record<string, unknown> } = {}) {
  const { flag = true, prefs: extra = {} } = opts;
  await page.addInitScript(
    ([flag, extra]) => {
      (window as unknown as Record<string, unknown>).__canvasBeta = flag;
      if (sessionStorage.getItem('td.test.canvasSeeded')) return;
      sessionStorage.setItem('td.test.canvasSeeded', '1');
      const key = 'thoughtdesk.prefs.v1';
      let prefs: Record<string, unknown> = {};
      try {
        prefs = JSON.parse(localStorage.getItem(key) || '{}');
      } catch {
        prefs = {};
      }
      localStorage.setItem(key, JSON.stringify({ welcomed: true, ...prefs, ...extra }));
    },
    [flag, extra] as const,
  );
}

/** The sidebar's list of canvases: its switcher's panel while the Canvases tab is chosen (none otherwise). */
export const canvasesList = (page: Page) => page.locator('.sidebar [role="tabpanel"][data-list="canvases"]');
/** The switcher's Canvases tab. */
export const canvasesTab = (page: Page) => page.locator('.sidebar').getByRole('tab', { name: 'Canvases', exact: true });

/** Opens the app with the canvas on and makes a new canvas with the sidebar's New canvas row. */
export async function newCanvas(page: Page, opts: { open?: boolean } = {}) {
  if (opts.open !== false) {
    await enableCanvas(page);
    await open(page);
  }
  await page.locator('.sidebar .create').getByRole('button', { name: 'New canvas' }).click();
  await expect(page.locator('.board .viewport')).toBeVisible();
  // The first draw (camera, dots) happens on the next frame.
  await page.waitForTimeout(100);
}

export const viewport = (page: Page) => page.locator('.board .viewport');
export const items = (page: Page) => page.locator('.board [data-item]');
export const tool = (page: Page, id: string) => page.locator(`.board [data-tool="${id}"]`);

/**
 * Waits until the card just made (or opened) for typing has the keyboard. Its editor
 * is there as soon as the click lands, but TipTap focuses it on the next animation
 * frame (Item.svelte's focus('end')): keys sent before that go to whatever had
 * focus and are lost.
 */
export async function untilTyping(page: Page) {
  await expect(page.locator('.board .item.editing [contenteditable="true"]')).toBeFocused();
}

/** The camera as the board's world transform shows it. */
export async function camera(page: Page): Promise<{ x: number; y: number; z: number }> {
  return page.locator('.board .world').evaluate((el) => {
    const m = new DOMMatrix(getComputedStyle(el).transform);
    return { x: m.e, y: m.f, z: m.a };
  });
}

/** The middle of the board's visible area, in page pixels. */
export async function centre(page: Page) {
  const box = (await viewport(page).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** The canvas's stored body (as the dev backend holds it), after saving what's pending. */
export async function storedBoard(page: Page): Promise<{ items: Record<string, unknown>[]; edges: Record<string, unknown>[] }> {
  return page.evaluate(async () => {
    const { store } = await import('/src/lib/store.svelte.ts' as string);
    const { api } = await import('/src/lib/api.ts' as string);
    const { parseBody } = await import('/src/lib/canvas/model.ts' as string);
    window.dispatchEvent(new Event('td:flush'));
    await store.flush();
    const id = store.currentId!;
    return parseBody((await api.getPage(id)).content) as never;
  });
}
