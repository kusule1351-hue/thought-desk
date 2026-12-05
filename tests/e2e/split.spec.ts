// Split view: opening a page beside another, editing both, resizing, and
// moving pages between the sides by dragging.
import { test, expect, open } from './fixtures';
import type { Locator, Page } from '@playwright/test';

test.use({ viewport: { width: 1360, height: 820 } });

const tree = (page: Page, title: string) => page.locator('[role=tree][aria-label=Pages] .row', { hasText: title }).first();
/** The page's name on the side pane's tab, and on the main pane's active tab. */
const sideName = (page: Page) => page.locator('.side [role=tab][aria-selected=true] .tab-title');
const mainName = (page: Page) => page.locator('.main-pane [role=tab][aria-selected=true] .tab-title');

test('split view: open, edit, swap, resize and close', async ({ page }) => {
  const wait = (ms = 400) => page.waitForTimeout(ms);
  await open(page);
  await tree(page, 'Getting started').click();
  await expect(mainName(page)).toHaveText('Getting started');

  await test.step('Ctrl+Shift+\\ opens an empty pane with a picker ready to type in', async () => {
    await page.keyboard.press('Control+Shift+Backslash');
    await expect(page.locator('.side .pane')).toHaveCount(1);
    await expect(page.locator('.side .picker input')).toBeFocused();
  });

  await test.step('typing a name and Enter opens that page beside', async () => {
    await page.keyboard.type('study');
    await wait(200);
    await page.keyboard.press('Enter');
    await expect(sideName(page)).toHaveText('Study plan');
    await expect(page.locator('.side .ProseMirror')).toHaveCount(1);
    await expect(page.locator('.scroller .ProseMirror')).toHaveCount(1);
  });

  await test.step('each side edits its own page', async () => {
    await page.locator('.scroller .ProseMirror p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' LEFT-EDIT');
    await page.locator('.side .ProseMirror p').first().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' RIGHT-EDIT');
    await wait(1200);
    await expect(page.locator('.scroller .ProseMirror')).toContainText('LEFT-EDIT');
    await expect(page.locator('.scroller .ProseMirror')).not.toContainText('RIGHT-EDIT');
    await expect(page.locator('.side .ProseMirror')).toContainText('RIGHT-EDIT');
    await expect(page.locator('.side .ProseMirror')).not.toContainText('LEFT-EDIT');
  });

  await test.step('Ctrl+K in the side editor opens only one link box', async () => {
    await page.locator('.side .ProseMirror p').first().dblclick();
    await wait(150);
    await page.keyboard.press('Control+k');
    await wait();
    expect(await page.locator('.bubble input, .bubble-menu input').count()).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await wait(200);
  });

  await test.step('Alt+click in the sidebar opens beside and leaves the main page', async () => {
    await tree(page, 'Projects').click({ modifiers: ['Alt'] });
    await expect(sideName(page)).toHaveText('Projects');
    await expect(mainName(page)).toHaveText('Getting started');
  });

  await test.step('the same page on both sides is caught, and the picker offered', async () => {
    await tree(page, 'Getting started').click({ modifiers: ['Alt'] });
    await expect(page.locator('.side')).toContainText('open on the left');
    await page.click('.side button:has-text("Choose another page")');
    await expect(page.locator('.side .picker input')).toHaveCount(1);
    await page.locator('.side .choices button', { hasText: 'Study plan' }).click();
    await expect(sideName(page)).toHaveText('Study plan');
  });

  await test.step('swap trades the sides and keeps the edits', async () => {
    await page.click('.side button[aria-label="Swap sides"]');
    await expect(mainName(page)).toHaveText('Study plan');
    await expect(sideName(page)).toHaveText('Getting started');
    await expect(page.locator('.scroller .ProseMirror')).toContainText('RIGHT-EDIT');
  });

  await test.step('dragging the divider widens the side pane', async () => {
    const d = (await page.locator('[role=separator][aria-label="Resize split view"]').boundingBox())!;
    await page.mouse.move(d.x + 1, d.y + 300);
    await page.mouse.down();
    await page.mouse.move(d.x - 200, d.y + 300, { steps: 8 });
    await page.mouse.up();
    await wait();
    const ratio = await page.evaluate(() => JSON.parse(localStorage.getItem('thoughtdesk.prefs.v1') || '{}').splitRatio);
    expect(ratio).toBeGreaterThan(0.55);
  });

  await test.step('Alt+Enter in search opens a database beside', async () => {
    await page.keyboard.press('Control+k');
    await page.keyboard.type('Reading list');
    await wait(500);
    await page.keyboard.press('Alt+Enter');
    await expect(sideName(page)).toHaveText('Reading list');
  });

  await test.step('split view and its width come back after a restart', async () => {
    await wait();
    await page.reload();
    await expect(sideName(page)).toHaveText('Reading list');
    const width = await page.locator('.side').evaluate((el) => el.getBoundingClientRect().width);
    expect(width).toBeGreaterThan(600);
  });

  await test.step('a narrow window hides the side pane; wide again brings it back', async () => {
    await page.setViewportSize({ width: 900, height: 820 });
    await expect(page.locator('.side')).toHaveCount(0);
    await page.setViewportSize({ width: 1360, height: 820 });
    await expect(page.locator('.side')).toHaveCount(1);
  });

  await test.step('open in the main view moves the page over and closes split view', async () => {
    await page.click('.side button[aria-label="Open in the main view"]');
    await expect(page.locator('.side')).toHaveCount(0);
    await expect(mainName(page)).toHaveText('Reading list');
  });

  await test.step('the title bar button opens it; the close button closes it', async () => {
    await page.click('.titlebar button[aria-label="Split view"]');
    await expect(page.locator('.side')).toHaveCount(1);
    await page.click('.side button[aria-label="Close split view"]');
    await expect(page.locator('.side')).toHaveCount(0);
  });
});

test('split view: each side is a card; a drop eases one back and outlines it', async ({ page }) => {
  const wait = (ms = 400) => page.waitForTimeout(ms);
  const card = (pane: string) =>
    page.evaluate((pane) => {
      const el = document.querySelector<HTMLElement>(pane)!;
      const s = getComputedStyle(el, '::before');
      const b = el.getBoundingClientRect();
      return { radius: parseFloat(s.borderTopLeftRadius), shadow: s.boxShadow, transform: getComputedStyle(el).transform, left: b.left, right: b.right, bottom: b.bottom };
    }, pane);
  await open(page);
  await tree(page, 'Getting started').click();

  await test.step('a single page is no card: edge to edge, with no edge of its own', async () => {
    const main = await card('.main-pane');
    expect(main.radius).toBe(0);
    expect(main.shadow).toBe('none');
  });

  await tree(page, 'Projects').click({ modifiers: ['Alt'] });
  await expect(sideName(page)).toHaveText('Projects');
  await wait();

  await test.step('two rounded cards with a gap between them, set in from the window', async () => {
    const [main, side, panes] = [await card('.main-pane'), await card('.side'), (await page.locator('.panes').boundingBox())!];
    for (const c of [main, side]) {
      expect(c.radius).toBeGreaterThanOrEqual(12);
      expect(c.shadow, 'no edge line: the colour alone sets it off').toBe('none');
    }
    expect(Math.round(side.left - main.right), 'the gap between them is the divider').toBe(10);
    expect(Math.round(main.left - panes.x)).toBe(10);
    expect(Math.round(panes.y + panes.height - main.bottom)).toBe(10);
  });

  await test.step('the side in use gets no edge or lift either', async () => {
    await page.locator('.side .ProseMirror p').first().click();
    await expect(page.locator('.side')).toHaveClass(/\bactive\b/);
    await wait();
    expect((await card('.side')).shadow).toBe('none');
    expect((await card('.main-pane')).shadow).toBe('none');
    await page.locator('.scroller .ProseMirror p').first().click();
    await expect(page.locator('.main-pane')).toHaveClass(/\bactive\b/);
    await wait();
    expect((await card('.main-pane')).shadow).toBe('none');
  });

  await test.step('a page dragged over a side eases that card back, and an outline marks it', async () => {
    // Pressed by hand, the row must be on screen (at 820px tall the sidebar has scrolled it below the fold).
    await tree(page, 'Study plan').scrollIntoViewIfNeeded();
    const src = (await tree(page, 'Study plan').boundingBox())!;
    const side = (await page.locator('.side').boundingBox())!;
    await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
    await page.mouse.down();
    await page.mouse.move(src.x + src.width / 2 + 30, src.y + src.height / 2 + 6, { steps: 4 });
    await page.mouse.move(side.x + side.width / 2, side.y + side.height / 2, { steps: 12 });
    await wait(200);
    await page.mouse.move(side.x + side.width / 2 + 4, side.y + side.height / 2 + 4, { steps: 3 });
    await expect.poll(async () => (await card('.side')).transform).toBe('matrix(0.985, 0, 0, 0.985, 0, 0)');
    expect((await card('.main-pane')).transform, 'the other side stays').toBe('none');
    const ghost = page.locator('.ghost.shown');
    await expect(ghost).toBeVisible();
    // Once the card has settled, the outline hugs it.
    await wait(500);
    await page.mouse.move(side.x + side.width / 2, side.y + side.height / 2, { steps: 2 });
    await wait(400);
    const [g, shrunk] = [(await ghost.boundingBox())!, (await page.locator('.side').boundingBox())!];
    for (const k of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(g[k] - shrunk[k]), k).toBeLessThanOrEqual(2);
    // Dropped back where it came from: nothing changes, and the card settles again.
    await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(sideName(page)).toHaveText('Projects');
    await expect.poll(async () => (await card('.side')).transform).toBe('none');
    await expect(page.locator('.ghost.shown')).toHaveCount(0);
  });
});

test('split view: tabs move between the panes by dragging', async ({ page }) => {
  const wait = (ms = 400) => page.waitForTimeout(ms);
  const mainTab = (name: string) => page.locator('.main-pane [role=tab]', { hasText: name });
  const mainTabs = () => page.locator('.main-pane [role=tab]').evaluateAll((els) => els.map((e) => e.getAttribute('data-tip')));
  const sideTab = page.locator('.side [role=tab]');
  const ghost = page.locator('.ghost.shown');

  /** Presses `source` and moves the pointer to (x, y), holding the button; `check` runs before letting go. */
  async function dragTab(source: Locator, x: number, y: number, check?: () => Promise<void>) {
    const b = (await source.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 - 8, b.y + b.height / 2 + 2, { steps: 3 });
    await page.mouse.move(x, y, { steps: 14 });
    await wait(300);
    await check?.();
    await page.mouse.up();
    await wait(500);
  }

  await open(page);
  await tree(page, 'Getting started').click();
  await tree(page, 'Projects').click({ modifiers: ['Control'] });
  await expect.poll(mainTabs).toEqual(['Getting started', 'Projects']);
  await wait();

  await test.step('with split view closed, a tab dragged onto the right of the page opens it beside, and its tab goes with it', async () => {
    const r = (await page.locator('.panes').boundingBox())!;
    await dragTab(mainTab('Projects'), r.x + r.width * 0.78, r.y + r.height / 2, async () => {
      // The same drop target as a page dragged from the sidebar: the page makes room, an outline marks the side.
      await expect(ghost).toBeVisible();
      await expect(ghost).toContainText('Move to the side');
      await expect(ghost).toContainText('Projects');
      expect(parseFloat(await page.locator('.panes').evaluate((el) => getComputedStyle(el).paddingRight))).toBeGreaterThan(100);
      // Off its row, the tab waits faded in its place while a pill follows the pointer.
      await expect(mainTab('Projects')).toHaveClass(/\boff\b/);
      await expect(page.locator('.drag-chip.following')).toContainText('Projects');
    });
    await expect(sideName(page)).toHaveText('Projects');
    await expect.poll(mainTabs).toEqual(['Getting started']);
    await expect(mainName(page)).toHaveText('Getting started');
    await expect(page.locator('.drag-chip')).toHaveCount(0);
    await expect(ghost).toHaveCount(0);
  });

  await test.step('the side tab dragged among the main tabs opens there, where it was let go, and split view closes', async () => {
    const first = (await mainTab('Getting started').boundingBox())!;
    await dragTab(sideTab, first.x + 20, first.y + first.height / 2, async () => {
      // The main tabs make way for it.
      await expect
        .poll(() => mainTab('Getting started').evaluate((el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m41))
        .toBeGreaterThan(100);
      await expect(ghost, 'over the tabs, not the page: no outline').toHaveCount(0);
    });
    await expect(page.locator('.side')).toHaveCount(0);
    await expect.poll(mainTabs).toEqual(['Projects', 'Getting started']);
    await expect(mainName(page)).toHaveText('Projects');
    await expect(page.locator('.scroller h1.title')).toHaveText('Projects');
    // Settled, the tabs that made way are left as they were (their own hover fades and all).
    await expect
      .poll(() => page.locator('.main-pane [role=tab]').evaluateAll((els) => els.map((e) => e.style.transition + e.style.transform).join('')))
      .toBe('');
  });

  await tree(page, 'Study plan').click({ modifiers: ['Alt'] });
  await expect(sideName(page)).toHaveText('Study plan');
  await wait();

  await test.step('the open main tab dropped on the side tab trades places with the side page', async () => {
    const s = (await sideTab.boundingBox())!;
    await dragTab(mainTab('Projects'), s.x + s.width / 2, s.y + s.height / 2, async () => {
      await expect(ghost).toContainText('Move to the side');
      await expect(page.locator('.side')).toHaveClass(/\btargeted\b/);
    });
    await expect(sideName(page)).toHaveText('Projects');
    await expect(mainName(page)).toHaveText('Study plan');
    await expect.poll(mainTabs).toEqual(['Study plan', 'Getting started']);
  });

  await test.step('the side tab dropped on the main page brings it into the main view, as the side page’s name once did', async () => {
    const m = (await page.locator('.main-pane > .scroller').boundingBox())!;
    await dragTab(sideTab, m.x + m.width / 2, m.y + m.height / 2, async () => {
      await expect(ghost).toContainText('Move here');
      await expect(page.locator('.main-pane')).toHaveClass(/\btargeted\b/);
    });
    await expect(mainName(page)).toHaveText('Projects');
    await expect(sideName(page)).toHaveText('Study plan');
  });

  await test.step('a main tab let go over its own page goes back to its place', async () => {
    const before = await mainTabs();
    const m = (await page.locator('.main-pane > .scroller').boundingBox())!;
    await dragTab(mainTab('Getting started'), m.x + m.width / 2, m.y + m.height / 2, async () => {
      await expect(ghost).toHaveCount(0);
    });
    expect(await mainTabs()).toEqual(before);
    await expect(sideName(page)).toHaveText('Study plan');
    await expect(page.locator('.main-pane .tab.off')).toHaveCount(0);
  });
});

test('split view: the only tab dragged to the side goes back to where it was, as the open page did', async ({ page }) => {
  await open(page);
  await tree(page, 'Getting started').click();
  await tree(page, 'Design review').click();
  await expect(mainName(page)).toHaveText('Design review');
  await page.waitForTimeout(400);
  const r = (await page.locator('.panes').boundingBox())!;
  const b = (await page.locator('.main-pane [role=tab]').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 10, { steps: 3 });
  await page.mouse.move(r.x + r.width * 0.8, r.y + r.height / 2, { steps: 14 });
  await page.waitForTimeout(300);
  await page.mouse.up();
  await expect(sideName(page)).toHaveText('Design review');
  await expect(page.locator('.main-pane [role=tab]')).toHaveCount(1);
  await expect(mainName(page)).toHaveText('Getting started');
});

test('split view: drag and drop pages between the sides', async ({ page }) => {
  const wait = (ms = 400) => page.waitForTimeout(ms);
  const panes = async () => (await page.locator('.panes').boundingBox())!;

  /** Drags `source` with the mouse and drops it at (x, y), the way a person would. */
  async function dragTo(source: Locator, x: number, y: number) {
    await source.scrollIntoViewIfNeeded();
    const b = (await source.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 30, b.y + b.height / 2 + 6, { steps: 4 });
    await page.mouse.move(x, y, { steps: 12 });
    await wait(500);
    await page.mouse.up();
    await wait(600);
  }

  await open(page);
  await tree(page, 'Getting started').click();
  await expect(mainName(page)).toHaveText('Getting started');
  await wait(500);
  const before = await page.locator('.scroller .ProseMirror').innerText();

  await test.step('a sidebar page dropped on the right opens beside', async () => {
    const r = await panes();
    await dragTo(tree(page, 'Study plan'), r.x + r.width * 0.78, r.y + r.height / 2);
    await expect(sideName(page)).toHaveText('Study plan');
    await expect(mainName(page)).toHaveText('Getting started');
    expect(await page.locator('.scroller .ProseMirror').innerText(), 'the drop pasted nothing into the editor').toBe(before);
  });

  await test.step('a sidebar page dropped on the left opens there', async () => {
    const r = await panes();
    await dragTo(tree(page, 'Projects'), r.x + r.width * 0.2, r.y + r.height / 2);
    await expect(mainName(page)).toHaveText('Projects');
    await expect(sideName(page)).toHaveText('Study plan');
  });

  await test.step('the side page dropped back on the left, from the sidebar, swaps the sides', async () => {
    const r = await panes();
    await dragTo(tree(page, 'Study plan'), r.x + r.width * 0.2, r.y + r.height / 2);
    await expect(mainName(page)).toHaveText('Study plan');
    await expect(sideName(page)).toHaveText('Projects');
  });

  await test.step('dragging within the sidebar still reorders pages', async () => {
    const order = async () =>
      (await page.locator('[role=tree][aria-label=Pages] .row').allInnerTexts()).map((t) => t.trim().split('\n')[0]);
    const before = await order();
    const target = (await tree(page, 'Getting started').boundingBox())!;
    await dragTo(tree(page, 'Design review'), target.x + target.width / 2, target.y + 4);
    await expect.poll(order).not.toEqual(before);
    await expect(page.locator('.drop')).toHaveCount(0);
  });
});
