// Tabs: each one a place with its own back and forward, like a browser's.
// Each pane has its own row of tabs right above its page.
import type { Page } from '@playwright/test';
import { test, expect, open, MOD } from './fixtures';

test.use({ viewport: { width: 1360, height: 820 } });

/** A CSS colour as the engine resolves it (rgb() or, for color-mix(), color(srgb …)), as 0–1 sRGB channels. */
function channels(css: string): number[] {
  const rgb = css.match(/^rgba?\(([^)]+)\)$/);
  if (rgb) return rgb[1].split(/[\s,/]+/).filter(Boolean).slice(0, 3).map((v) => Number(v) / 255);
  const srgb = css.match(/^color\(srgb ([^)]+)\)$/);
  if (srgb) return srgb[1].split(/[\s/]+/).filter(Boolean).slice(0, 3).map(Number);
  throw new Error(`unexpected colour: ${css}`);
}
/** WCAG contrast ratio between two resolved CSS colours. */
function contrast(a: string, b: string) {
  const lum = (css: string) => {
    const [r, g, bl] = channels(css).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The main pane's tabs (the side pane of split view has its own). */
const tabStrip = (page: Page) => page.locator('.main-pane [role=tablist]');
const allTabs = (page: Page) => page.locator('.main-pane [role=tab]');
const tab = (page: Page, name: string) => page.locator('.main-pane [role=tab]', { hasText: name });
const activeTab = (page: Page) => page.locator('.main-pane [role=tab][aria-selected=true]');
const mainNav = (page: Page) => page.locator('.main-pane .pane-nav');
const title = (page: Page) => page.locator('.scroller h1.title');
const tree = (page: Page, name: string) => page.locator('[role=tree][aria-label=Pages] .row', { hasText: name }).first();

/**
 * Waits until the main pane's tab row is at rest: no tab growing in or shrinking away, nothing
 * sliding or fading, and the open tab's sheet not gliding (that one is moved frame by frame from
 * the script, so it isn't among the animations the browser lists: the row's `gliding` class
 * shows it). Each look waits two frames first: an opening tab's grow begins a frame after it's added.
 */
async function rowAtRest(page: Page) {
  await expect
    .poll(
      () =>
        page.locator('.main-pane .strip').evaluate(async (el) => {
          await new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go)));
          const running = el.getAnimations({ subtree: true }).filter((a) => a.playState !== 'finished' && a.effect?.getComputedTiming().endTime !== Infinity).length;
          return running + el.querySelectorAll('.gliding').length;
        }),
      { message: 'the tab row comes to rest' },
    )
    .toBe(0);
}

test('pages open in new tabs, each with its own history', async ({ page }) => {
  await open(page);
  await expect(allTabs(page), 'one tab: the page still has its tab above it').toHaveCount(1);
  await expect(allTabs(page).locator('.tab-close'), 'the last tab has no close button').toHaveCount(0);
  await expect(mainNav(page).locator('[data-tip="Back"]'), 'and the nav row under it has Back and Forward').toBeVisible();
  await expect(mainNav(page), 'but not the name again: the tab says it').not.toContainText('Home');

  await test.step('Open in New Tab from the page menu', async () => {
    await tree(page, 'Getting started').click();
    await expect(title(page)).toHaveText('Getting started');
    await mainNav(page).locator('[data-tip="More"]').click();
    await page.getByRole('menuitem', { name: 'Open in New Tab' }).click();
    await expect(allTabs(page)).toHaveCount(2);
    await expect(tab(page, 'Getting started')).toHaveCount(2);
  });

  await test.step('moving in one tab leaves the other where it was', async () => {
    await tree(page, 'Projects').click();
    await expect(title(page)).toHaveText('Projects');
    await expect(activeTab(page)).toContainText('Projects');
    await tab(page, 'Getting started').click();
    await expect(title(page)).toHaveText('Getting started');
    await tab(page, 'Projects').click();
    await expect(title(page)).toHaveText('Projects');
  });

  await test.step('Back works per tab', async () => {
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(title(page), 'this tab came from Getting started').toHaveText('Getting started');
    await page.keyboard.press('Alt+ArrowRight');
    await expect(title(page)).toHaveText('Projects');
    // The first tab came from Home, not from the other tab's page.
    await tab(page, 'Getting started').click();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(page.locator('h1.view-title').first()).toBeVisible();
    await expect(activeTab(page)).toContainText('Home');
    await expect(tab(page, 'Projects'), 'the other tab is still on its page').toHaveCount(1);
  });

  await test.step('Enter and Space on a focused tab switch to it', async () => {
    await tab(page, 'Projects').focus();
    await page.keyboard.press('Enter');
    await expect(title(page)).toHaveText('Projects');
    await tab(page, 'Home').focus();
    await page.keyboard.press('Space');
    await expect(activeTab(page)).toContainText('Home');
  });
});

test('Ctrl+click and middle-click open in the background; shortcuts switch and close', async ({ page }) => {
  await open(page);
  await tree(page, 'Getting started').click();

  await tree(page, 'Projects').click({ modifiers: [MOD] });
  await tree(page, 'Study plan').click({ button: 'middle' });
  await expect(allTabs(page)).toHaveCount(3);
  await expect(title(page), 'background tabs leave this one showing').toHaveText('Getting started');

  // In the order they were opened: Getting started, Projects, Study plan.
  await page.keyboard.press(`${MOD}+Tab`);
  await expect(title(page)).toHaveText('Projects');
  await page.keyboard.press(`${MOD}+Tab`);
  await expect(title(page)).toHaveText('Study plan');
  await page.keyboard.press(`${MOD}+Shift+Tab`);
  await expect(title(page)).toHaveText('Projects');

  await page.keyboard.press(`${MOD}+w`);
  await expect(allTabs(page)).toHaveCount(2);
  await expect(tab(page, 'Projects')).toHaveCount(0);
  await expect(title(page), 'closing shows the next tab').toHaveText('Study plan');

  // Middle-click a tab closes it; the last tab can't be closed.
  await tab(page, 'Study plan').click({ button: 'middle' });
  await expect(allTabs(page)).toHaveCount(1);
  await expect(allTabs(page).locator('.tab-close')).toHaveCount(0);
  await expect(title(page)).toHaveText('Getting started');
  await page.keyboard.press(`${MOD}+w`);
  await tab(page, 'Getting started').click({ button: 'middle' });
  await expect(allTabs(page)).toHaveCount(1);
  await expect(title(page)).toHaveText('Getting started');
});

test('a new tab opens on Home, and tabs come back after a restart', async ({ page }) => {
  await open(page);
  await tree(page, 'Getting started').click();
  await page.locator('.main-pane [data-tip="New tab"]').click();
  await expect(page.locator('h1.view-title').first()).toBeVisible();
  await expect(activeTab(page)).toContainText('Home');
  await page.keyboard.press(`${MOD}+t`);
  await expect(allTabs(page)).toHaveCount(3);
  await tree(page, 'Projects').click();

  await page.waitForTimeout(400);
  await page.reload();
  await page.locator('.sidebar').waitFor();
  await expect(allTabs(page)).toHaveCount(3);
  await expect(activeTab(page)).toContainText('Projects');
  await expect(title(page)).toHaveText('Projects');
  await tab(page, 'Getting started').click();
  await expect(title(page)).toHaveText('Getting started');
});

test('a tab whose page was deleted lands on Home', async ({ page }) => {
  await open(page);
  await tree(page, 'Getting started').click();
  await tree(page, 'Design review').click({ modifiers: [MOD] });
  await tree(page, 'Design review').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to Trash' }).click();
  await tab(page, 'Design review').click();
  await expect(page.locator('h1.view-title').first()).toBeVisible();
  await expect(activeTab(page)).toContainText('Home');
});

test('in a narrow window tabs shrink to icons and the top row still fits', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 700 });
  await open(page);
  await tree(page, 'Getting started').click();
  for (const name of ['Projects', 'Study plan', 'Design review', 'Biology']) await tree(page, name).click({ modifiers: [MOD] });
  await page.keyboard.press(`${MOD}+Shift+Tab`);
  await expect(allTabs(page)).toHaveCount(5);
  const order = await allTabs(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-tip')));
  expect(order, 'opened one after another, in order').toEqual(['Getting started', 'Projects', 'Study plan', 'Design review', 'Biology']);
  // A tab opens by growing from nothing, its least width along with it (TabStrip.svelte, grow):
  // measured mid-way, the last one is narrower than it will be. Measure once the row is at rest.
  await rowAtRest(page);

  const box = (sel: string) => page.locator(sel).first().boundingBox();
  const width = page.viewportSize()!.width;
  // Everything in the top row and the nav row is on screen: the window controls end at the edge.
  for (const sel of ['.main-pane [data-tip="New tab"]', '.main-pane .pane-nav [data-tip="More"]', '.titlebar [aria-label="Split view"]']) {
    const b = await box(sel);
    expect(b, sel).not.toBeNull();
    expect(b!.x + b!.width, sel).toBeLessThanOrEqual(width);
  }
  // The tabs and their + keep clear of the window's buttons, which sit over the same row.
  const chrome = (await box('.titlebar'))!;
  const plus = (await box('.main-pane [data-tip="New tab"]'))!;
  expect(plus.x + plus.width, 'the + ends before the window buttons').toBeLessThanOrEqual(chrome.x);
  // Every tab keeps at least its icon, and the active one is in view.
  const sizes = await allTabs(page).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  for (const w of sizes) expect(w).toBeGreaterThanOrEqual(30);
  const strip = (await box('.main-pane [role=tablist]'))!;
  const active = (await box('.main-pane [role=tab][aria-selected=true]'))!;
  expect(active.x).toBeGreaterThanOrEqual(strip.x - 1);
  expect(active.x + active.width).toBeLessThanOrEqual(strip.x + strip.width + 1);
});

test('in split view each pane has its own tabs, joined to its card', async ({ page }) => {
  await open(page);
  await tree(page, 'Getting started').click();
  await tree(page, 'Projects').click({ modifiers: [MOD] });
  await tree(page, 'Study plan').click({ modifiers: ['Alt'] });
  await expect(page.locator('.side .ProseMirror')).toHaveCount(1);

  const side = page.locator('.side');
  const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!;
  // Split view slides in (the side pane, the strips' insets): measured mid-slide, the divider and
  // the side's tabs would be caught at different moments. Measure once everything has come to rest.
  await expect
    .poll(() =>
      page
        .locator('.panes')
        .evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState !== 'finished' && a.effect?.getComputedTiming().endTime !== Infinity).length),
    )
    .toBe(0);

  await test.step('two tab lists, one at the top of each pane', async () => {
    await expect(page.locator('.panes .strip > [role=tablist]')).toHaveCount(2);
    await expect(tabStrip(page)).toHaveCount(1);
    await expect(side.locator('[role=tablist]')).toHaveCount(1);
    await expect(side.locator('[role=tab]')).toHaveCount(1);
    await expect(side.locator('[role=tab][aria-selected=true]')).toContainText('Study plan');
    await expect(side.locator('[role=tablist]')).toHaveAccessibleName('Side page tabs');

    const divider = await box('[role=separator][aria-label="Resize split view"]');
    const main = { list: await box('.main-pane [role=tablist]'), page: await box('.main-pane > .scroller'), nav: await box('.main-pane .pane-nav') };
    const right = { list: await box('.side [role=tablist]'), page: await box('.side .pane-scroller'), nav: await box('.side .pane-nav') };
    // Each list is over its own page, on its side of the divider.
    expect(main.list.x + main.list.width).toBeLessThanOrEqual(divider.x + 1);
    expect(right.list.x).toBeGreaterThanOrEqual(divider.x - 1);
    expect(main.list.x).toBeGreaterThanOrEqual(main.page.x - 1);
    expect(right.list.x + right.list.width).toBeLessThanOrEqual(right.page.x + right.page.width + 1);
    // Above it: tabs, then the nav row, then the page, in both panes alike.
    for (const p of [main, right]) {
      expect(p.list.y + p.list.height).toBeLessThanOrEqual(p.nav.y + 1);
      expect(p.nav.y + p.nav.height).toBeLessThanOrEqual(p.page.y + 1);
    }
    expect(Math.abs(main.page.y - right.page.y), 'the two pages start level').toBeLessThanOrEqual(1);
    // The divider is the gap between the two cards, from their top (the tabs' foot) to their bottom.
    const cards = { main: await box('.main-pane'), side: await box('.side') };
    expect(Math.abs(divider.x - (cards.main.x + cards.main.width)), 'the divider starts where the left card ends').toBeLessThanOrEqual(1);
    expect(Math.abs(cards.side.x - (divider.x + divider.width)), 'and ends where the right one starts').toBeLessThanOrEqual(1);
    expect(Math.abs(divider.y - (main.list.y + main.list.height)), 'level with the cards’ top').toBeLessThanOrEqual(1);
    expect(divider.y + divider.height).toBeGreaterThanOrEqual(main.page.y + main.page.height - 1);
  });

  await test.step("each pane's first tab starts where its card's rounded corner ends, so the two curves run into each other", async () => {
    for (const pane of ['.main-pane', '.side']) {
      const { radius, first, card } = await page.evaluate((pane) => {
        const el = document.querySelector<HTMLElement>(pane)!;
        const box = el.getBoundingClientRect();
        return {
          radius: parseFloat(getComputedStyle(el, '::before').borderTopLeftRadius),
          first: el.querySelector('[role=tab]')!.getBoundingClientRect().left,
          card: box.left,
        };
      }, pane);
      expect(radius, `${pane}: a rounded card`).toBeGreaterThanOrEqual(12);
      // The corner, then the tab's foot (the same size), then the tab.
      expect(Math.abs(first - card - radius * 2), `${pane}: the first tab's foot meets the corner`).toBeLessThanOrEqual(1);
    }
  });

  for (const look of ['light', 'dark']) {
    await test.step(`${look}: the active tab is its card's colour and meets it with no line, standing out from a recessed strip`, async () => {
      if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== look) {
        await page.keyboard.press('Control+Shift+KeyL');
        await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(look);
      }
      await page.mouse.move(700, 500);
      for (const pane of ['.main-pane', '.side']) {
        const read = () =>
          page.evaluate((pane) => {
            const el = document.querySelector<HTMLElement>(pane)!;
            const active = el.querySelector<HTMLElement>('[role=tab][aria-selected=true]')!;
            const other = el.querySelector<HTMLElement>('[role=tab][aria-selected=false]');
            const nav = el.querySelector<HTMLElement>('.pane-nav')!;
            const work = document.querySelector<HTMLElement>('.work')!;
            const panes = document.querySelector<HTMLElement>('.panes')!;
            const face = getComputedStyle(active.querySelector('.tab-face')!);
            const card = getComputedStyle(el, '::before');
            return {
              // The face is the tab's surface: one flat colour, no outline or inner line.
              tab: face.backgroundColor,
              sheetLines: [face.borderTopWidth, face.boxShadow, face.backgroundImage].join(' '),
              activeText: getComputedStyle(active).color,
              otherText: other ? getComputedStyle(other).color : null,
              dim: !!active.closest('.strip.dim'),
              page: getComputedStyle(document.body).backgroundColor,
              card: card.backgroundColor,
              // The card has no edge line anywhere, nor its page's scroller.
              cardLines: [card.boxShadow, card.borderTopWidth, card.borderLeftWidth, card.outlineStyle, getComputedStyle(el.querySelector('.scroller, .pane-scroller')!).boxShadow].join(' '),
              // The tabs' strip, carried on down around the cards.
              strip: getComputedStyle(panes).backgroundColor,
              band: getComputedStyle(work, '::before').backgroundColor,
              stripLine: [getComputedStyle(work, '::before').boxShadow, getComputedStyle(panes).boxShadow].join(' '),
              gap: nav.getBoundingClientRect().top - active.getBoundingClientRect().bottom,
              navBorder: getComputedStyle(nav).borderTopWidth,
            };
          }, pane);
        // Read once the theme's colours have finished easing in.
        let colours = await read();
        await expect
          .poll(async () => {
            const before = JSON.stringify(colours);
            await page.waitForTimeout(150);
            colours = await read();
            return JSON.stringify(colours) === before;
          })
          .toBe(true);
        expect(colours.tab, `${pane}: active tab = its card`).toBe(colours.card);
        expect(colours.card, `${pane}: the card is the page's colour`).toBe(colours.page);
        expect(colours.strip, `${pane}: the surface around the cards is the tabs' strip`).toBe(colours.band);
        expect(Math.abs(colours.gap), `${pane}: no gap between the tab and its card`).toBeLessThanOrEqual(0.5);
        expect(colours.navBorder, `${pane}: no line between them`).toBe('0px');
        expect(colours.cardLines, `${pane}: no edge line round the card`).toBe('none 0px 0px none none');
        // Flat: no outline around the tab, no line along the strip's foot.
        expect(colours.sheetLines, `${pane}: the tab is one flat colour`).toBe('0px none none');
        expect(colours.stripLine, `${pane}: no line along the strip`).toBe('none none');

        // Clear at a glance: the strip's colour alone sets the tab apart.
        const strip = contrast(colours.strip, colours.tab);
        expect(strip, `${pane}: the strip is recessed (${strip.toFixed(2)}:1 against the tab)`).toBeGreaterThanOrEqual(1.2);
        // The active tab's name: 7:1 (AAA) in the pane in use, AA in the other.
        const activeText = contrast(colours.activeText, colours.tab);
        expect(activeText, `${pane}: active tab text`).toBeGreaterThanOrEqual(colours.dim ? 4.5 : 7);
        // The other tabs' names on the strip: AA.
        if (colours.otherText) expect(contrast(colours.otherText, colours.strip), `${pane}: inactive tab text`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

test.describe('at a scale that puts the tab’s foot mid-pixel (110%)', () => {
  test.use({ deviceScaleFactor: 1.1 });

  test('no line shows where the active tab meets its page, light or dark', async ({ page }) => {
    await open(page);
    await page.evaluate(async () => {
      const { store } = await import('/src/lib/store.svelte.ts');
      await store.create(null);
    });
    await expect(activeTab(page)).toContainText('Untitled');
    await page.mouse.move(700, 600);
    for (const look of ['light', 'dark']) {
      if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== look) {
        await page.keyboard.press('Control+Shift+KeyL');
        await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(look);
      }
      await page.waitForTimeout(700);
      const tab = (await activeTab(page).boundingBox())!;
      expect(tab.y + tab.height, 'the tab stands on the strip’s foot, 48px down').toBe(48);
      // Under the tab's right half (clear of the nav row's buttons), from 8px above its foot to 12px into the page.
      // Whole multiples of 10 CSS px are whole screen pixels at 110%, so nothing is resampled.
      const x = Math.floor((tab.x + tab.width - 30) / 10) * 10 - 80;
      const png = await page.screenshot({ clip: { x, y: 40, width: 80, height: 20 }, scale: 'device' });
      const worst = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + b64;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext('2d')!;
        g.drawImage(img, 0, 0);
        const d = g.getImageData(0, 0, c.width, c.height).data;
        const want = getComputedStyle(document.body).backgroundColor.match(/\d+/g)!.map(Number);
        let worst = { off: 0, row: -1 };
        for (let i = 0; i < d.length; i += 4) {
          const off = Math.max(Math.abs(d[i] - want[0]), Math.abs(d[i + 1] - want[1]), Math.abs(d[i + 2] - want[2]));
          if (off > worst.off) worst = { off, row: Math.floor(i / 4 / c.width) };
        }
        return worst;
      }, png.toString('base64'));
      expect(worst.off, `${look}: the tab and its page are one colour through the join (worst at screen row ${worst.row} of 22)`).toBeLessThanOrEqual(1);
    }
  });
});

test('the tabs keep their contrast in every colour theme, light and dark', async ({ page }) => {
  await open(page);
  // The tab colours derive from each theme's own: check them all, the colour wheel's at a strong tint too.
  const results = await page.evaluate(() => {
    const root = document.documentElement;
    const saved = { palette: root.dataset.palette, theme: root.dataset.theme, th: root.style.getPropertyValue('--th'), tc: root.style.getPropertyValue('--tc') };
    const probe = document.createElement('div');
    document.body.append(probe);
    // Through a canvas, so the colour wheel's oklch() colours come back as sRGB too.
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const resolve = (token: string) => {
      probe.style.color = `var(${token})`;
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = getComputedStyle(probe).color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return `rgb(${r}, ${g}, ${b})`;
    };
    const out: Record<string, Record<string, string>> = {};
    for (const palette of ['default', 'paper', 'slate', 'sage', 'rose', 'dusk', 'custom']) {
      for (const theme of ['light', 'dark']) {
        root.dataset.palette = palette;
        root.dataset.theme = theme;
        if (palette === 'custom') {
          root.style.setProperty('--th', '25');
          root.style.setProperty('--tc', '1');
        }
        out[`${palette} ${theme}`] = Object.fromEntries(['--tab-strip-bg', '--tab-active-bg', '--tab-text', '--text'].map((t) => [t, resolve(t)]));
      }
    }
    probe.remove();
    root.dataset.palette = saved.palette;
    root.dataset.theme = saved.theme;
    if (saved.th) root.style.setProperty('--th', saved.th);
    else root.style.removeProperty('--th');
    if (saved.tc) root.style.setProperty('--tc', saved.tc);
    else root.style.removeProperty('--tc');
    return out;
  });
  for (const [name, c] of Object.entries(results)) {
    // No outline traces the active tab, so the strip's colour has to set it apart on its own.
    const strip = contrast(c['--tab-strip-bg'], c['--tab-active-bg']);
    expect(strip, `${name}: the strip is recessed (${strip.toFixed(2)}:1 against the tab)`).toBeGreaterThanOrEqual(1.2);
    expect(contrast(c['--tab-text'], c['--tab-strip-bg']), `${name}: inactive tab text`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(c['--text'], c['--tab-active-bg']), `${name}: active tab text`).toBeGreaterThanOrEqual(7);
  }
});

/** The main pane's tabs' names, in order. */
const order = (page: Page) => allTabs(page).evaluateAll((els) => els.map((e) => e.getAttribute('data-tip')));
/** How far a tab is slid along its row (its transform's x), 0 when it isn't. */
const shift = (page: Page, name: string) =>
  tab(page, name).evaluate((el) => {
    const m = getComputedStyle(el).transform;
    return m === 'none' ? 0 : new DOMMatrixReadOnly(m).m41;
  });
/** Presses a tab and moves the pointer to (x, y) in small steps, holding the button. */
async function pickUp(page: Page, name: string, x: number, y?: number) {
  const b = (await tab(page, name).boundingBox())!;
  const cy = b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, cy);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 6, cy, { steps: 2 });
  await page.mouse.move(x, y ?? cy, { steps: 12 });
}
/**
 * Does `action`, then records `read` on every frame for `ms`: what an
 * animation passes through, without racing it from the test side.
 */
async function frames<T>(page: Page, read: () => T, action: () => Promise<void>, ms = 1200): Promise<T[]> {
  await page.evaluate(
    ({ read, ms }) => {
      const fn = new Function(`return (${read})()`) as () => unknown;
      const seen: unknown[] = [];
      (window as any).__frames = seen;
      const end = performance.now() + ms;
      const tick = () => {
        seen.push(fn());
        if (performance.now() < end) requestAnimationFrame(tick);
        else (window as any).__framesDone = true;
      };
      (window as any).__framesDone = false;
      requestAnimationFrame(tick);
    },
    { read: read.toString(), ms },
  );
  await action();
  await page.waitForFunction(() => (window as any).__framesDone);
  return page.evaluate(() => (window as any).__frames);
}
/** The main pane's gliding sheet and its open tab, as a frame shows them. */
const sheetFrame = () => {
  const strip = document.querySelector('.main-pane .strip')!;
  const glide = strip.querySelector<HTMLElement>('.glide')!;
  const active = strip.querySelector<HTMLElement>('[role=tab][aria-selected=true]')!;
  const g = glide.getBoundingClientRect();
  const a = active.getBoundingClientRect();
  return {
    on: getComputedStyle(glide).display !== 'none',
    left: g.left,
    width: g.width,
    bottom: g.bottom,
    to: { left: a.left, width: a.width, bottom: a.bottom },
    // Its feet and its face's run into the page, as on a tab.
    feet: getComputedStyle(glide.querySelector('.tab-sheet:not(.tab-lift)')!, '::before').width,
    face: getComputedStyle(glide.querySelector('.tab-sheet:not(.tab-lift) .tab-face')!).bottom,
    // The tabs' own sheets showing.
    own: [...strip.querySelectorAll('.tab > .tab-sheet:not(.tab-lift)')].filter((s) => getComputedStyle(s).opacity !== '0').length,
  };
};

/** Three tabs: Getting started (open), Projects, Study plan. */
async function threeTabs(page: Page) {
  await open(page);
  await tree(page, 'Getting started').click();
  await tree(page, 'Projects').click({ modifiers: [MOD] });
  await tree(page, 'Study plan').click({ modifiers: [MOD] });
  await expect.poll(() => order(page)).toEqual(['Getting started', 'Projects', 'Study plan']);
  await page.waitForTimeout(300);
}

test('tabs reorder by dragging, the others sliding out of the way, and keep their order after a restart', async ({ page }) => {
  await threeTabs(page);
  const status = page.locator('.main-pane .strip [role=status]');

  await test.step('only the empty parts of the row drag the window, not the tabs', async () => {
    await expect(page.locator('.main-pane .strip')).toHaveAttribute('data-tauri-drag-region', '');
    await expect(tabStrip(page)).toHaveAttribute('data-tauri-drag-region', '');
    // (A bare data-tauri-drag-region drags the window from that element itself, not from what's in it.)
    const regions = await allTabs(page).evaluateAll((els) => els.filter((e) => e.matches('[data-tauri-drag-region]') || e.querySelector('[data-tauri-drag-region]')).length);
    expect(regions).toBe(0);
  });

  await test.step('picked up, a tab follows the pointer along the row; the tabs it passes slide over by its width', async () => {
    const first = (await tab(page, 'Getting started').boundingBox())!;
    const width = (await tab(page, 'Study plan').boundingBox())!.width;
    await pickUp(page, 'Study plan', first.x + 20);
    await expect(tab(page, 'Study plan')).toHaveClass(/\bdragging\b/);
    await expect(page.locator('.main-pane .strip')).toHaveClass(/\bparting\b/);
    // Smoothly, not in a jump.
    expect(await tab(page, 'Projects').evaluate((el) => getComputedStyle(el).transitionProperty)).toContain('transform');
    await expect.poll(() => shift(page, 'Getting started')).toBeCloseTo(width, 0);
    await expect.poll(() => shift(page, 'Projects')).toBeCloseTo(width, 0);
    // The dragged tab is held at the row's start, under the pointer, however far left it goes.
    const held = (await tab(page, 'Study plan').boundingBox())!;
    expect(Math.abs(held.x - first.x)).toBeLessThanOrEqual(1);
    await page.mouse.move(first.x - 200, held.y + held.height / 2, { steps: 3 });
    expect(Math.abs((await tab(page, 'Study plan').boundingBox())!.x - first.x)).toBeLessThanOrEqual(1);
  });

  await test.step('let go, it settles into the gap: the order changes, and the open tab stays open', async () => {
    await page.mouse.up();
    await expect.poll(() => order(page)).toEqual(['Study plan', 'Getting started', 'Projects']);
    await expect(activeTab(page)).toContainText('Getting started');
    await expect(title(page)).toHaveText('Getting started');
    await expect(page.locator('.main-pane .tab.dragging')).toHaveCount(0);
    for (const name of ['Study plan', 'Getting started', 'Projects']) await expect.poll(() => shift(page, name)).toBe(0);
    await expect(status, 'screen readers hear where it went').toHaveText('Moved Study plan to position 1 of 3');
    await expect.poll(() => allTabs(page).evaluateAll((els) => els.map((e) => e.style.transition + e.style.transform).join('')), 'nothing left set on the tabs').toBe('');
  });

  await test.step('the active tab can be dragged too, and stays joined to its page', async () => {
    const last = (await tab(page, 'Projects').boundingBox())!;
    await pickUp(page, 'Getting started', last.x + last.width - 10);
    await page.mouse.up();
    await expect.poll(() => order(page)).toEqual(['Study plan', 'Projects', 'Getting started']);
    await expect(activeTab(page)).toContainText('Getting started');
    await expect.poll(() => shift(page, 'Getting started')).toBe(0);
    const [t, nav] = [(await activeTab(page).boundingBox())!, (await mainNav(page).boundingBox())!];
    expect(Math.abs(t.y + t.height - nav.y), 'its foot on its page').toBeLessThanOrEqual(0.5);
  });

  await test.step('the new order comes back after a restart', async () => {
    await page.waitForTimeout(400);
    await page.reload();
    await page.locator('.sidebar').waitFor();
    await expect.poll(() => order(page)).toEqual(['Study plan', 'Projects', 'Getting started']);
    await expect(activeTab(page)).toContainText('Getting started');
  });
});

test('a click, a middle-click and the × still work on a tab; Esc puts a dragged tab back', async ({ page }) => {
  await threeTabs(page);

  await test.step('a press that barely moves is a click: it switches to the tab', async () => {
    const b = (await tab(page, 'Projects').boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 3, b.y + b.height / 2, { steps: 3 });
    await expect(page.locator('.main-pane .tab.dragging'), 'under 4px is no drag').toHaveCount(0);
    await page.mouse.up();
    await expect(title(page)).toHaveText('Projects');
  });

  await test.step('Esc while dragging: the tab slides back, nothing moves, and letting go is not a click', async () => {
    const first = (await tab(page, 'Getting started').boundingBox())!;
    await pickUp(page, 'Study plan', first.x + 10);
    await expect(tab(page, 'Study plan')).toHaveClass(/\bdragging\b/);
    await expect.poll(() => shift(page, 'Getting started')).toBeGreaterThan(100);
    await page.keyboard.press('Escape');
    await expect(page.locator('.main-pane .tab.dragging')).toHaveCount(0);
    for (const name of ['Getting started', 'Projects', 'Study plan']) await expect.poll(() => shift(page, name)).toBe(0);
    await page.mouse.up();
    expect(await order(page)).toEqual(['Getting started', 'Projects', 'Study plan']);
    await expect(activeTab(page), 'still on the tab that was open').toContainText('Projects');
    await expect(title(page)).toHaveText('Projects');
  });

  await test.step('a middle-click closes a tab without starting a drag', async () => {
    await tab(page, 'Getting started').click({ button: 'middle' });
    await expect.poll(() => order(page)).toEqual(['Projects', 'Study plan']);
    await expect(page.locator('.main-pane .tab.dragging')).toHaveCount(0);
  });

  await test.step('its × closes it', async () => {
    await tab(page, 'Study plan').hover();
    await tab(page, 'Study plan').locator('.tab-close').click();
    await expect.poll(() => order(page)).toEqual(['Projects']);
    await expect(title(page)).toHaveText('Projects');
  });
});

test('Ctrl+Shift+Page Down and Page Up move the open tab, and say where it went', async ({ page }) => {
  await threeTabs(page);
  await tab(page, 'Projects').click();
  const status = page.locator('.main-pane .strip [role=status]');
  await expect(status).toHaveAttribute('aria-live', 'polite');

  await page.keyboard.press(`${MOD}+Shift+PageDown`);
  await expect.poll(() => order(page)).toEqual(['Getting started', 'Study plan', 'Projects']);
  await expect(status).toHaveText('Moved Projects to position 3 of 3');
  await expect(title(page), 'still on its page').toHaveText('Projects');

  // At the end of the row it stays.
  await page.keyboard.press(`${MOD}+Shift+PageDown`);
  await page.waitForTimeout(100);
  expect(await order(page)).toEqual(['Getting started', 'Study plan', 'Projects']);

  // From the tab itself, focus stays on it as it moves.
  await tab(page, 'Projects').focus();
  await page.keyboard.press(`${MOD}+Shift+PageUp`);
  await page.keyboard.press(`${MOD}+Shift+PageUp`);
  await expect.poll(() => order(page)).toEqual(['Projects', 'Getting started', 'Study plan']);
  await expect(status).toHaveText('Moved Projects to position 1 of 3');
  await expect(activeTab(page)).toContainText('Projects');
  await expect(tab(page, 'Projects')).toBeFocused();

  await test.step('listed with the other shortcuts', async () => {
    await page.keyboard.press(`${MOD}+Slash`);
    const help = page.getByRole('dialog');
    await expect(help).toContainText('Move tab left');
    await expect(help).toContainText('Move tab right');
  });
});

test('switching tabs, the open tab’s sheet glides over to the new one and lands exactly on it', async ({ page }) => {
  await threeTabs(page);
  await page.mouse.move(700, 600);
  expect(await page.locator('.main-pane .strip').evaluate((el) => getComputedStyle(el).getPropertyValue('--tab-glide').trim()), 'about a fifth of a second').toBe('220ms');
  // Slower here, so a busy test machine still draws it in between.
  await page.addStyleTag({ content: '.strip { --tab-glide: 500ms !important; }' });
  type Frame = ReturnType<typeof sheetFrame>;
  /** A glide that set off from the box `from`: through the tabs in between, one way only, standing on the page with its feet, the only sheet; then exactly on the tab, handing over to the tab's own sheet. */
  const glided = (seen: Frame[], from: { x: number; width: number }, label: string) => {
    const moving = seen.filter((f) => f.on);
    expect(moving.length, `${label}: it glides`).toBeGreaterThan(2);
    const end = moving.at(-1)!;
    const travel = end.left - from.x;
    if (Math.abs(travel) > 20) {
      const dir = Math.sign(travel);
      expect(
        moving.some((f) => (f.left - from.x) * dir > 2 && (end.left - f.left) * dir > 2),
        `${label}: through the tabs in between`,
      ).toBe(true);
      // Eased out, no bounce: never back, never past where it lands. (Give or
      // take a pixel: there it stays on its tab while the row, a tab more or
      // fewer, settles.)
      for (let i = 1; i < moving.length; i++) expect((moving[i].left - moving[i - 1].left) * dir, `${label}: one way only`).toBeGreaterThanOrEqual(-1);
      for (const f of moving) expect((f.left - end.left) * dir, `${label}: never past`).toBeLessThanOrEqual(1);
    } else {
      // Its tab slides into the place it's in: it stays put (as the row, a tab fewer, settles).
      for (const f of moving) expect(Math.abs(f.left - from.x), `${label}: it stays put`).toBeLessThanOrEqual(Math.abs(travel) + 1);
    }
    for (const f of moving) {
      expect(Math.abs(f.bottom - f.to.bottom), `${label}: on the page all the way`).toBeLessThanOrEqual(0.5);
      expect(parseFloat(f.feet), `${label}: with its feet`).toBeGreaterThanOrEqual(12);
      expect(f.face, `${label}: its face running on into the page`).toBe('-2px');
      expect(f.own, `${label}: the only sheet`).toBe(0);
    }
    expect(Math.abs(end.left - end.to.left), `${label}: lands exactly on the tab`).toBeLessThanOrEqual(0.5);
    expect(Math.abs(end.width - end.to.width), `${label}: as wide as it`).toBeLessThanOrEqual(0.5);
    const last = seen.at(-1)!;
    expect(last.on, `${label}: then it's gone`).toBe(false);
    expect(last.own, `${label}: and the tab's own sheet shows`).toBe(1);
  };
  /** Where a tab is, read once the row is at rest: mid-glide, the next glide would set off from where the sheet is, not from this tab. */
  const box = async (name: string) => {
    await rowAtRest(page);
    return (await tab(page, name).boundingBox())!;
  };

  await test.step('a click: across the tab in between', async () => {
    const from = await box('Getting started');
    glided(await frames(page, sheetFrame, () => tab(page, 'Study plan').click()), from, 'click');
    await expect(activeTab(page)).toContainText('Study plan');
  });

  await test.step('Ctrl+Tab, round to the first tab', async () => {
    const from = await box('Study plan');
    glided(await frames(page, sheetFrame, () => page.keyboard.press(`${MOD}+Tab`)), from, 'Ctrl+Tab');
    await expect(activeTab(page)).toContainText('Getting started');
  });

  await test.step('a new tab: to it as it grows in, at the end of the row', async () => {
    const from = await box('Getting started');
    glided(await frames(page, sheetFrame, () => page.keyboard.press(`${MOD}+t`)), from, 'new tab');
    await expect(activeTab(page)).toContainText('Home');
    expect(await order(page)).toEqual(['Getting started', 'Projects', 'Study plan', 'Home']);
  });

  await test.step('closing the open tab in the middle: the next one slides in under the sheet', async () => {
    await tab(page, 'Projects').click();
    const from = await box('Projects');
    glided(await frames(page, sheetFrame, () => page.keyboard.press(`${MOD}+w`)), from, 'close');
    await expect(activeTab(page)).toContainText('Study plan');
  });

  await test.step('closing the last tab: back to the one before', async () => {
    await tab(page, 'Home').click();
    const from = await box('Home');
    glided(await frames(page, sheetFrame, () => page.keyboard.press(`${MOD}+w`)), from, 'close last');
    await expect(activeTab(page)).toContainText('Study plan');
  });

  await test.step('dragging the open tab moves its own sheet with it: no glide, before or after the drop', async () => {
    await rowAtRest(page);
    expect(await order(page)).toEqual(['Getting started', 'Study plan']);
    const first = await box('Getting started');
    const seen = await frames(
      page,
      sheetFrame,
      async () => {
        await pickUp(page, 'Study plan', first.x + 10);
        await page.mouse.up();
      },
      1500,
    );
    await expect.poll(() => order(page)).toEqual(['Study plan', 'Getting started']);
    expect(seen.every((f) => !f.on)).toBe(true);
    await expect(activeTab(page)).toContainText('Study plan');
    await expect.poll(() => shift(page, 'Study plan')).toBe(0);
    const [t, nav] = [(await activeTab(page).boundingBox())!, (await mainNav(page).boundingBox())!];
    expect(Math.abs(t.y + t.height - nav.y), 'its foot on its page').toBeLessThanOrEqual(0.5);
  });
});

test.describe('with reduced motion', () => {
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('switching tabs, the sheet and the page are simply there: nothing glides, fades or animates', async ({ page }) => {
    await threeTabs(page);
    const still = () => {
      const strip = document.querySelector('.main-pane .strip')!;
      const glide = strip.querySelector<HTMLElement>('.glide')!;
      const timed = [...strip.querySelectorAll('.tab, .tab > .tab-sheet')].flatMap((el) => getComputedStyle(el).transitionDuration.split(', ')).filter((d) => parseFloat(d) > 0);
      return {
        on: getComputedStyle(glide).display !== 'none',
        // The strip's, and the page's own coming in.
        animations: strip.getAnimations({ subtree: true }).length + (document.querySelector('.main-pane > .scroller > *')?.getAnimations().length ?? 0),
        timed: timed.length,
        own: [...strip.querySelectorAll('[role=tab][aria-selected=true] > .tab-sheet')].map((s) => getComputedStyle(s).opacity).join(),
      };
    };
    const seen = await frames(page, still, () => tab(page, 'Study plan').click());
    await expect(title(page)).toHaveText('Study plan');
    expect(seen.filter((f) => f.on), 'no glide').toEqual([]);
    expect(seen.filter((f) => f.animations), 'no animation').toEqual([]);
    expect(seen.filter((f) => f.timed), 'no transition').toEqual([]);
    // From the first frame, the new tab has its sheet, whole.
    expect(seen.every((f) => f.own === '1,1')).toBe(true);
    const keys = await frames(page, still, () => page.keyboard.press(`${MOD}+Tab`));
    expect(keys.every((f) => !f.on && !f.animations && !f.timed)).toBe(true);
  });

  test('dragged tabs make way and settle without sliding', async ({ page }) => {
    await threeTabs(page);
    const first = (await tab(page, 'Getting started').boundingBox())!;
    const width = (await tab(page, 'Study plan').boundingBox())!.width;
    await pickUp(page, 'Study plan', first.x + 20);
    await expect(tab(page, 'Study plan')).toHaveClass(/\bdragging\b/);
    const sliding = () => allTabs(page).evaluateAll((els) => els.filter((e) => getComputedStyle(e).transitionProperty.includes('transform')).length);
    expect(await sliding(), 'no tab slides').toBe(0);
    // Already all the way over, at once.
    expect(await shift(page, 'Getting started')).toBeCloseTo(width, 0);
    await page.mouse.up();
    await expect.poll(() => order(page)).toEqual(['Study plan', 'Getting started', 'Projects']);
    expect(await sliding()).toBe(0);
    for (const name of ['Study plan', 'Getting started', 'Projects']) expect(await shift(page, name)).toBe(0);
  });
});

test("the side pane's tab: + picks another page, × closes split view", async ({ page }) => {
  await open(page);
  await tree(page, 'Getting started').click();
  await tree(page, 'Projects').click({ modifiers: ['Alt'] });
  const side = page.locator('.side');
  const sideTab = side.locator('[role=tab]');
  await expect(sideTab).toHaveText('Projects');

  await side.locator('[data-tip="Choose another page"]').click();
  await expect(side.locator('.picker input')).toBeFocused();
  await expect(sideTab).toHaveText('New tab');
  await side.locator('.choices button', { hasText: 'Study plan' }).click();
  await expect(sideTab).toHaveText('Study plan');
  await expect(side.locator('.pane-nav'), 'its nav row has its buttons, not the name again').not.toContainText('Study plan');
  await expect(side.locator('.pane-nav [aria-label="Swap sides"]')).toBeVisible();
  await expect(allTabs(page), 'the main pane kept its own tab').toHaveCount(1);

  await sideTab.locator('[aria-label="Close split view"]').click();
  await expect(side).toHaveCount(0);
  await expect(page.locator('.panes .strip > [role=tablist]')).toHaveCount(1);
});
