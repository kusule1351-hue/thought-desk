// Views lay themselves out for the width of their pane, not the window: in
// split view or a narrow window, nothing spills out sideways.
import { test, expect, open, sidebarList } from './fixtures';
import type { Page } from '@playwright/test';

/** The Study Hub on one of its tabs (Assignments, Flashcards or Courses). */
const study = async (p: Page, tab: string) => {
  await p.click('.sidebar >> text=Study Hub');
  await p.locator('.hub-bar').getByRole('radio', { name: new RegExp(`^${tab}`) }).click();
};

const VIEWS: [string, (page: Page) => Promise<unknown>][] = [
  ['Home', (p) => p.click('.sidebar >> text=Home')],
  ['Assignments', (p) => study(p, 'Assignments')],
  ['the month calendar', (p) => p.click('.sidebar >> text=Calendar')],
  [
    'the week calendar',
    async (p) => {
      await p.click('.sidebar >> text=Calendar');
      await p.click('.scroller button:has-text("Week")');
    },
  ],
  ['Files', (p) => p.click('.sidebar >> text=Files')],
  ['Flashcards', (p) => study(p, 'Flashcards')],
  ['Courses', (p) => study(p, 'Courses')],
  [
    'a course',
    async (p) => {
      await study(p, 'Courses');
      await p.click('.scroller .courses >> text=Biology');
    },
  ],
  ['a tag', (p) => p.click('.sidebar >> text=#exam')],
  [
    'a database',
    async (p) => {
      await sidebarList(p, 'Databases');
      await p.click('.sidebar .db-row >> text=Reading list');
    },
  ],
];

const CASES = [
  // Half of a wide window: Home and courses drop to one column.
  { name: 'beside a split view', width: 1360, prefs: { splitOpen: true, splitRatio: 0.5 }, below: 'data-below-720', homeColumns: 1 },
  // A smaller window: still room for two columns on Home (the pane keeps a
  // scrollbar's width free on both sides, so its content is 24px narrower than it).
  { name: 'in a narrow window', width: 1020, prefs: {}, below: 'data-below-820', homeColumns: 2 },
];

/** How many columns a grid lays out. */
const columns = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);

/** Where the corner's things are centred (their icons), and where the sidebar's button starts. */
const corner = (page: Page) =>
  page.evaluate(() => {
    const at = (sel: string) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right };
    };
    return {
      tabIcon: at('.main-pane [role=tab] .tab-icon')!,
      tabName: at('.main-pane [role=tab] .tab-title')!,
      firstTab: at('.main-pane [role=tab]')!,
      lastTab: at('.main-pane [role=tab]:last-of-type')!,
      plus: at('.main-pane .new-tab')!,
      plusIcon: at('.main-pane .new-tab svg')!,
      back: at('.main-pane .pane-nav [data-tip="Back"] svg')!,
      show: at('.main-pane .strip-lead button'),
      showIcon: at('.main-pane .strip-lead button svg'),
      hide: at('.sidebar .collapse svg'),
    };
  });

// The sidebar's button, among the tabs while the sidebar is hidden, is on
// the tabs' line (with their icons, their names and the +) and over the nav
// row's Back arrow; its gap to the first tab is the +'s after the last. The
// sidebar's own button to hide it is on the same line, so it doesn't jump.
for (const scale of [1, 1.25]) {
  test.describe(`at ${scale * 100}%`, () => {
    test.use({ deviceScaleFactor: scale, viewport: { width: 1440, height: 900 } });

    test('the sidebar’s button sits on the tabs’ line, over the Back arrow, the sidebar open or hidden', async ({ page }) => {
      await open(page);
      await page.locator('[role=tree][aria-label=Pages] .row', { hasText: 'Getting started' }).first().click();
      const level = (a: { y: number }, b: { y: number }, what: string) => expect(Math.abs(a.y - b.y), what).toBeLessThanOrEqual(0.5);

      const open_ = await corner(page);
      await test.step('the sidebar open: its button to hide it is on the tabs’ line', async () => {
        expect(open_.hide).not.toBeNull();
        level(open_.hide!, open_.tabIcon, 'with the tab’s icon');
        level(open_.tabName, open_.tabIcon, 'the tab’s name with its icon');
        level(open_.plusIcon, open_.tabIcon, 'the + with them');
      });

      await page.keyboard.press('Control+Backslash');
      await expect(page.locator('.sidebar-slot')).toHaveCount(0);
      for (const layout of ['one page', 'split view']) {
        if (layout === 'split view') {
          await page.locator('.titlebar [aria-label="Split view"]').click();
          await expect(page.locator('.side')).toBeVisible();
          await page.waitForTimeout(500);
        }
        await test.step(`${layout}: the button to show it, among the tabs`, async () => {
          const c = await corner(page);
          level(c.showIcon!, c.tabIcon, 'with the tab’s icon');
          level(c.showIcon!, c.plusIcon, 'with the +');
          level(c.showIcon!, open_.hide!, 'where the sidebar’s own was: no jump');
          expect(Math.abs(c.showIcon!.x - c.back.x), 'over the Back arrow').toBeLessThanOrEqual(0.5);
          expect(Math.abs(c.firstTab.left - c.show!.right - (c.plus.left - c.lastTab.right)), 'as far from the first tab as the + from the last').toBeLessThanOrEqual(0.5);
        });
      }

      await test.step('on a Mac: after the window’s buttons, at the same place in both layouts, still on the line', async () => {
        await page.evaluate(() => document.documentElement.classList.add('mac'));
        const split = await corner(page);
        await page.locator('.titlebar [aria-label="Split view"]').click();
        await expect(page.locator('.side')).toHaveCount(0);
        await page.waitForTimeout(500);
        const one = await corner(page);
        for (const c of [split, one]) {
          expect(c.show!.left, 'clear of the 72px the window’s buttons take').toBeGreaterThanOrEqual(72);
          level(c.showIcon!, c.tabIcon, 'with the tab’s icon');
        }
        expect(Math.abs(split.show!.left - one.show!.left), 'the same place in both').toBeLessThanOrEqual(0.5);
      });
    });
  });
}

for (const { name, width, prefs, below, homeColumns } of CASES) {
  test(`views fit their pane ${name}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.addInitScript((pr) => {
      if (sessionStorage.getItem('seeded')) return;
      localStorage.setItem('thoughtdesk.prefs.v1', JSON.stringify({ welcomed: true, ...pr }));
      sessionStorage.setItem('seeded', '1');
    }, prefs);
    await open(page);
    const scroller = page.locator('.main-pane > .scroller');

    await test.step('the main pane knows it is narrow', async () => {
      await expect(scroller).toHaveAttribute(below, '');
    });

    for (const [view, go] of VIEWS) {
      await test.step(`${view} fits its pane`, async () => {
        await go(page);
        await page.waitForTimeout(500);
        await page.mouse.move(5, 810);
        await expect
          .poll(() => scroller.evaluate((el) => el.scrollWidth - el.clientWidth), { message: `${view} overflows` })
          .toBeLessThanOrEqual(1);
        if (view === 'Home') expect(await columns(page, '.scroller .columns'), 'Home columns').toBe(homeColumns);
        if (view === 'a course') expect(await columns(page, '.scroller .columns'), 'course columns').toBe(homeColumns);
        if (view === 'the month calendar') {
          // The day panel moves under the month instead of squeezing it.
          const grid = (await page.locator('.scroller .grid-wrap').boundingBox())!;
          const panel = (await page.locator('.scroller .panel').boundingBox())!;
          expect(panel.y, 'day panel sits under the month').toBeGreaterThanOrEqual(grid.y + grid.height - 1);
        }
      });
    }
  });
}
