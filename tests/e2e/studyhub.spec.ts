// The Study Hub (docs/sidebar-tidy.md): Assignments, Flashcards and Courses
// as tabs of one sidebar place, each with its count, remembered between
// visits; the old ways in (shortcuts, search, Home's links, saved tabs) land
// on the right tab; and the Galaxy is gone without a trace, even for someone
// whose saved tabs and settings still mention it.
import { test, expect, open, MOD } from './fixtures';
import type { Page } from '@playwright/test';

const sidebar = (page: Page) => page.locator('.sidebar');
const navRows = (page: Page) => sidebar(page).locator('nav.views .nav-row');
const hubRow = (page: Page) => navRows(page).filter({ hasText: 'Study Hub' });
const segment = (page: Page, name: string) => page.locator('.hub-bar').getByRole('radio', { name: new RegExp(`^${name}`) });
const title = (page: Page) => page.locator('.scroller h1.view-title');
const tabTitles = (page: Page) => page.locator('.main-pane [role=tab] .tab-title');

/** What the hub's counts should say, read from the app's own state. */
const expected = (page: Page) =>
  page.evaluate(async () => {
    const { planner } = await import('/src/lib/planner.svelte.ts' as string);
    const { cards } = await import('/src/lib/cards.svelte.ts' as string);
    return { due: planner.dueSoon.length as number, cards: cards.dueCount as number, courses: planner.courses.length as number };
  });

/** Saved preferences, as they are on disk (after the debounced save). */
const savedPrefs = async (page: Page) => {
  await page.waitForTimeout(500);
  return page.evaluate(() => JSON.parse(localStorage.getItem('thoughtdesk.prefs.v1') ?? '{}'));
};

/** Starts the app with preferences saved by an older version (once; reloads keep what it made of them). */
async function seedPrefs(page: Page, prefs: Record<string, unknown>) {
  await page.addInitScript((p) => {
    if (sessionStorage.getItem('td.test.seeded')) return;
    sessionStorage.setItem('td.test.seeded', '1');
    localStorage.setItem('thoughtdesk.prefs.v1', JSON.stringify({ welcomed: true, ...p }));
  }, prefs);
}

test('the Study Hub holds Assignments, Flashcards and Courses, with their counts, and remembers its tab', async ({ page }) => {
  await open(page);
  await page.waitForTimeout(300);
  const want = await expected(page);
  expect(want.due, 'the sample data has assignments due').toBeGreaterThan(0);

  await test.step('one row instead of three, with the assignments due as its badge', async () => {
    await expect(navRows(page).locator('.label')).toHaveText(['Home', 'Study Hub', 'Plan', 'Calendar', 'Files', 'Cowork']);
    await expect(hubRow(page).locator('[data-icon="graduation-cap"]')).toHaveCount(1);
    const badge = hubRow(page).locator('.count');
    await expect(badge).toHaveText(String(want.due));
    // Something in the sample data is late, so the badge is red, as Assignments' was.
    await expect(badge).toHaveClass(/alert/);
    await expect(badge).toHaveAttribute('data-tip', `${want.due} due within a week, some overdue`);
    await expect(sidebar(page).locator('.section-title', { hasText: 'Courses' }), 'Courses is no longer a section').toHaveCount(0);
  });

  await test.step('it opens on Assignments, its tabs counting what waits in each', async () => {
    await hubRow(page).locator('.nav-main').click();
    await expect(segment(page, 'Assignments')).toHaveAttribute('aria-checked', 'true');
    await expect(title(page)).toHaveText('Assignments');
    await expect(hubRow(page)).toHaveClass(/active/);
    await expect(tabTitles(page)).toHaveText(['Study Hub']);
    await expect(segment(page, 'Assignments').locator('.count')).toHaveText(String(want.due));
    await expect(segment(page, 'Courses').locator('.count')).toHaveText(String(want.courses));
    if (want.cards) await expect(segment(page, 'Flashcards').locator('.count')).toHaveText(String(want.cards));
    else await expect(segment(page, 'Flashcards').locator('.count')).toHaveCount(0);
  });

  await test.step('each tab is the view it was', async () => {
    await segment(page, 'Flashcards').click();
    await expect(segment(page, 'Flashcards')).toHaveAttribute('aria-checked', 'true');
    await expect(title(page)).toHaveText('Flashcards');
    await segment(page, 'Courses').click();
    await expect(title(page)).toHaveText('Courses');
    await expect(page.locator('.scroller .courses [role=listitem] .name')).toHaveText(['Biology', 'History', 'Computer Science']);
  });

  await test.step('changing tabs is not a step back: Back leaves the hub', async () => {
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(page.locator('.hub-bar')).toHaveCount(0);
    await expect(hubRow(page)).not.toHaveClass(/active/);
  });

  await test.step('the sidebar opens it on the tab it was last on, also after a restart', async () => {
    await hubRow(page).locator('.nav-main').click();
    await expect(segment(page, 'Courses')).toHaveAttribute('aria-checked', 'true');
    await page.reload();
    await sidebar(page).waitFor();
    await sidebar(page).getByRole('button', { name: 'Home' }).click();
    await hubRow(page).locator('.nav-main').click();
    await expect(segment(page, 'Courses')).toHaveAttribute('aria-checked', 'true');
    expect((await savedPrefs(page)).studyTab).toBe('courses');
  });

  await test.step('a course opens its own page, and the hub stays marked in the sidebar', async () => {
    await page.locator('.scroller .courses').getByText('Biology').click();
    await expect(page.locator('.scroller h1')).toContainText('Biology');
    await expect(hubRow(page)).toHaveClass(/active/);
    await expect(hubRow(page).locator('.nav-main')).toHaveAttribute('aria-current', 'page');
  });

  await test.step('Ctrl+click opens the hub in a new tab, on its last tab', async () => {
    await hubRow(page).locator('.nav-main').click({ modifiers: ['Control'] });
    await expect(tabTitles(page)).toHaveCount(2);
    await expect(tabTitles(page).nth(1)).toHaveText('Study Hub');
    await page.locator('.main-pane [role=tab]').nth(1).click();
    await expect(segment(page, 'Courses')).toHaveAttribute('aria-checked', 'true');
  });
});

test('the old ways to Assignments and Flashcards open the hub on that tab', async ({ page }) => {
  await open(page);

  await test.step('their shortcuts: Ctrl+2 and Ctrl+5', async () => {
    await page.keyboard.press(`${MOD}+2`);
    await expect(segment(page, 'Assignments')).toHaveAttribute('aria-checked', 'true');
    await expect(title(page)).toHaveText('Assignments');
    await page.keyboard.press(`${MOD}+5`);
    await expect(segment(page, 'Flashcards')).toHaveAttribute('aria-checked', 'true');
    await expect(title(page)).toHaveText('Flashcards');
  });

  /** Runs a Go To command from the search palette. */
  const goTo = async (query: string, name: string) => {
    await page.keyboard.press(`${MOD}+k`);
    await page.keyboard.type(query);
    const row = page.locator('.hit', { has: page.locator('.hit-title', { hasText: new RegExp(`^${name}$`) }) });
    await expect(row.first()).toBeVisible();
    await row.first().click();
    await expect(page.locator('.hit')).toHaveCount(0);
  };

  await test.step('search: Study Hub, Assignments, Flashcards and Courses', async () => {
    await sidebar(page).getByRole('button', { name: 'Home' }).click();
    await goTo('study hub', 'Study Hub');
    await expect(page.locator('.hub-bar')).toBeVisible();
    await goTo('assignments', 'Assignments');
    await expect(segment(page, 'Assignments')).toHaveAttribute('aria-checked', 'true');
    await goTo('flashcards', 'Flashcards');
    await expect(segment(page, 'Flashcards')).toHaveAttribute('aria-checked', 'true');
    await goTo('courses', 'Courses');
    await expect(segment(page, 'Courses')).toHaveAttribute('aria-checked', 'true');
  });

  await test.step('search no longer offers the Galaxy', async () => {
    await page.keyboard.press(`${MOD}+k`);
    await page.keyboard.type('galaxy');
    // Only the rows that make something with the words typed.
    await expect(page.locator('.hit').first()).toBeVisible();
    await page.waitForTimeout(300);
    await expect(page.locator('.hit-title', { hasText: /^Galaxy$/ })).toHaveCount(0);
    await expect(page.locator('[data-icon="galaxy"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
  });

  await test.step("Home's links to Assignments and Flashcards", async () => {
    await sidebar(page).getByRole('button', { name: 'Home' }).click();
    await page.locator('.home .see-all', { hasText: 'Assignments' }).click();
    await expect(segment(page, 'Assignments')).toHaveAttribute('aria-checked', 'true');
    await sidebar(page).getByRole('button', { name: 'Home' }).click();
    await page.locator('.home .see-all', { hasText: 'Flashcards' }).click();
    await expect(segment(page, 'Flashcards')).toHaveAttribute('aria-checked', 'true');
  });
});

test('tabs, places and sidebar choices saved before the hub carry over, and the Galaxy’s are let go', async ({ page }) => {
  await seedPrefs(page, {
    tabs: [
      { id: 'a', view: 'assignments', target: null, live: null },
      { id: 'g', view: 'galaxy', target: null, live: null },
      { id: 'c', view: 'cards', target: null, live: null },
      { id: 'k', view: 'courses', target: null, live: null },
    ],
    activeTab: 'c',
    lastView: 'cards',
    galaxyOn: true,
    sidebarHidden: { assignments: true, cards: true, galaxy: true },
    sections: { courses: true },
    shortcuts: { goGalaxy: 'Mod+KeyG' },
  });
  await open(page);

  await test.step('each old tab is the hub on its tab; the Galaxy’s is gone', async () => {
    await expect(tabTitles(page)).toHaveText(['Study Hub', 'Study Hub', 'Study Hub']);
    await expect(segment(page, 'Flashcards'), 'the active tab was Flashcards').toHaveAttribute('aria-checked', 'true');
    await page.locator('.main-pane [role=tab]').nth(0).click();
    await expect(segment(page, 'Assignments')).toHaveAttribute('aria-checked', 'true');
    await page.locator('.main-pane [role=tab]').nth(2).click();
    await expect(segment(page, 'Courses')).toHaveAttribute('aria-checked', 'true');
  });

  await test.step('Assignments and Flashcards were both hidden, so the hub is', async () => {
    await expect(navRows(page).locator('.label')).toHaveText(['Home', 'Plan', 'Calendar', 'Files', 'Cowork']);
    await expect(sidebar(page)).not.toContainText('Galaxy');
  });

  await test.step('what is saved now has no trace of the old ids', async () => {
    const saved = await savedPrefs(page);
    expect(saved.galaxyOn).toBeUndefined();
    expect(saved.sidebarHidden).toEqual({ study: true });
    expect(saved.shortcuts).toEqual({});
    expect(saved.sections.courses).toBeUndefined();
    expect(saved.tabs.map((t: { view: string; target: string | null }) => `${t.view}:${t.target}`)).toEqual(['study:assignments', 'study:cards', 'study:courses']);
  });

  await test.step('Settings lists no Galaxy, and its old shortcut is free', async () => {
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('tab', { name: 'Keyboard Shortcuts' }).click();
    await expect(page.locator('.modal-body')).toContainText('Assignments');
    await expect(page.locator('.modal-body')).not.toContainText('Galaxy');
    await page.keyboard.press('Escape');
  });

  await test.step('and it all holds after another restart', async () => {
    await page.reload();
    await sidebar(page).waitFor();
    await expect(tabTitles(page)).toHaveText(['Study Hub', 'Study Hub', 'Study Hub']);
    await expect(navRows(page).filter({ hasText: 'Study Hub' })).toHaveCount(0);
  });
});

test('a Galaxy left open last time starts on Home; one hidden view of the two keeps the hub', async ({ page }) => {
  await seedPrefs(page, {
    tabs: [{ id: 'g', view: 'galaxy', target: null, live: null }],
    activeTab: 'g',
    lastView: 'galaxy',
    galaxyOn: true,
    sidebarHidden: { assignments: true },
  });
  await open(page);
  await expect(page.locator('.scroller .home')).toBeVisible();
  await expect(tabTitles(page)).toHaveText(['Home']);
  // Only Assignments was hidden: the hub, which holds Flashcards too, shows.
  await expect(hubRow(page)).toHaveCount(1);
  const saved = await savedPrefs(page);
  expect(saved.lastView).toBe('home');
  expect(saved.sidebarHidden).toEqual({});
});
