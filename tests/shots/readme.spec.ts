// The README's pictures (.github/readme/*.webp), taken from the real interface in Chromium
// against the browser stand-in for the Rust side (src/dev-mock.ts), as the interface tests
// do. Two people, Ana (dark) and Ben (light), share the fake cloud (tests/e2e/fake-cloud.ts)
// and write a page together through the test relay. See playwright.config.ts here for how
// to run it.
//
//   hero      both windows, the study plan being written together
//   write     the study plan page, with its to-dos and a typeset formula
//   plan      a Plan board: To Do, In Progress, Review and Done, tasks and assignments
//   organize  the reading list database as a board, by status
//   study     a flashcard being studied, with Again, Hard, Good and Easy
//   together  Ana's words arriving in Ben's window, with her name
//
// Every picture is written only once all of them were taken. PNG copies go to
// SHOTS_PNG_DIR (by default ~/td-shots-view/after) for a look before committing.

import { test, expect, type Browser, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeCloud } from '../e2e/fake-cloud';
import { encode, hero, type Encoded, type Rect } from './frame';
import { anaWorkspace, benWorkspace, BOOKS, type Seed } from './workspace';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const OUT = path.join(ROOT, '.github', 'readme');
const REVIEW = process.env.SHOTS_PNG_DIR || path.join(os.homedir(), 'td-shots-view', 'after');
const APP = 'http://localhost:1420/?mac';
/** Each window of the hero, in CSS pixels (shot at 2×); taller if Ana's sidebar needs it. */
const WINDOW = { width: 1280, height: 800 };
/** The feature pictures' size. */
const CARD = { width: 1200, height: 675 };
const LIVE = { timeout: 15_000 };
/**
 * Each person's cursor colour: the app picks CURSOR_COLORS[clientID % 8] (cowork.svelte.ts),
 * from a random id, so the ids' last three bits are set here: Ana blue (#0b7ee8), Ben orange
 * (#e2620e), as in the pictures before.
 */
const COLOR = { ana: 4, ben: 1 };

// ------------------------------------------------------------------ helpers

type FakeUser = ReturnType<FakeCloud['addUser']>;

/** A browser profile with its own seeded workspace, signed in to the shared fake cloud. */
async function person(
  browser: Browser,
  cloud: FakeCloud,
  user: FakeUser,
  seed: Seed,
  theme: 'light' | 'dark',
  color: number,
  log: { problems: string[]; notes: string[] },
) {
  const context = await browser.newContext({
    viewport: WINDOW,
    deviceScaleFactor: 2,
    colorScheme: theme,
    locale: 'en-US',
    // Transitions end at once, and the friend's new words hold their tint still for the few seconds they glow.
    reducedMotion: 'reduce',
  });
  // Seeds a new profile; after a reload, the stand-in's own saved state wins.
  await context.addInitScript((seed) => {
    if (localStorage.getItem('thoughtdesk.devmock.v2')) return;
    localStorage.setItem('thoughtdesk.devmock.v2', JSON.stringify(seed.pages));
    localStorage.setItem('thoughtdesk.devmock.planner.v1', JSON.stringify(seed.planner));
    if (seed.plan) localStorage.setItem('thoughtdesk.devmock.plan.v1', JSON.stringify(seed.plan));
    localStorage.setItem('thoughtdesk.prefs.v1', JSON.stringify(seed.prefs));
  }, seed);
  // This person's cursor colour (see COLOR), the way cowork.spec.ts makes two people share one.
  await context.addInitScript((slot) => {
    const real = crypto.getRandomValues.bind(crypto);
    crypto.getRandomValues = <T extends ArrayBufferView | null>(a: T): T => {
      real(a);
      if (a instanceof Uint32Array && a.length === 1) a[0] = (a[0] & ~7) | slot;
      return a;
    };
  }, color);
  // Blocks are drawn whole, as on a Mac. On Chromium the app lets blocks out of sight skip
  // painting (html.skip-offscreen, app.css), which also cuts off whatever reaches outside a
  // block, the friend's name above their cursor among them; WebKit never gets the class.
  // Only touches the class when it's there: classList.remove() writes the class attribute
  // even when the token is missing, which would wake the observer again, without end.
  await context.addInitScript(() => {
    const strip = () => {
      const html = document.documentElement;
      if (html.classList.contains('skip-offscreen')) html.classList.remove('skip-offscreen');
    };
    const watch = () => {
      strip();
      new MutationObserver(strip).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    };
    if (document.documentElement) watch();
    else
      new MutationObserver((_, seen) => {
        if (!document.documentElement) return;
        seen.disconnect();
        watch();
      }).observe(document, { childList: true });
  });
  await cloud.attach(context);
  cloud.signIn(context, user);
  await offline(context);
  const page = await context.newPage();
  const who = user.profile.displayName;
  // An uncaught error stops the run; errors the app logs are listed at the end (requests kept from leaving, see offline, fail on purpose).
  page.on('pageerror', (e) => log.problems.push(`[${who}] uncaught: ${e.stack ?? e}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource|net::ERR_/.test(m.text())) log.notes.push(`[${who}] console: ${m.text()}`);
  });
  await page.goto(APP);
  await page.locator('.sidebar').waitFor();
  await page.waitForTimeout(500);
  await expect(page.locator('html.skip-offscreen')).toHaveCount(0);
  return { context, page };
}

/**
 * Nothing leaves this computer: the preview's own servers for the assistant and sync
 * (localhost:8787) aren't running and answer "unavailable", which the app takes quietly;
 * anything bound for the internet is dropped. The test relay (8788) and Vite stay reachable.
 */
async function offline(context: BrowserContext) {
  await context.route(/^https?:\/\/(localhost|127\.0\.0\.1):8787\//, (route) => route.fulfill({ status: 503, body: '' }));
  await context.route(
    (url) => !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.protocol.startsWith('http'),
    (route) => route.abort(),
  );
}

/** Calls into one of the app's own modules (Vite serves them by path in the preview). */
const sidebarOpen = (page: Page, open: boolean) =>
  page.evaluate(async (open) => {
    const { prefs } = await import('/src/lib/prefs.svelte.ts' as string);
    prefs.sidebarOpen = open;
  }, open);

/**
 * The window at a size, given a moment to lay itself out again, and two frames more: what
 * follows the pane's own size (--pane-w, pane-size.ts) is set from a ResizeObserver, a frame on.
 */
async function resize(page: Page, width: number, height: number) {
  await page.setViewportSize({ width: Math.round(width), height: Math.round(height) });
  await page.waitForTimeout(400);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

/**
 * Ready for a picture: no error overlay, no toasts (dismissed the way their × does), no
 * focus ring or text caret of this window's own, and the pointer parked in a corner where
 * it hovers over nothing that reacts.
 */
async function tidy(page: Page, { blur = true, park }: { blur?: boolean; park?: { x: number; y: number } } = {}) {
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  await page.evaluate(async () => {
    const { ui } = await import('/src/lib/ui.svelte.ts' as string);
    for (const toast of [...ui.toasts]) ui.dismissToast(toast.id);
  });
  await expect(page.locator('.toast')).toHaveCount(0);
  if (blur) await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  const size = page.viewportSize()!;
  const at = park ?? { x: size.width - 6, y: size.height - 6 };
  await page.mouse.move(at.x, at.y);
  await expect(page.getByText('Page not here')).toHaveCount(0);
  await page.waitForTimeout(500);
}

/** A rectangle of the window, in CSS pixels, kept inside it. */
function inside(page: Page, r: Rect): Rect {
  const v = page.viewportSize()!;
  const x = Math.max(0, Math.min(r.x, v.width - r.width));
  const y = Math.max(0, Math.min(r.y, v.height - r.height));
  return { x, y, width: Math.min(r.width, v.width), height: Math.min(r.height, v.height) };
}

/** The lowest bottom edge among these elements, in CSS pixels from the window's top. */
const lowest = (items: Locator) => items.evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().bottom)));

/** Fails unless every one of these elements lies wholly inside `clip`, at least `margin` in from its edges. */
async function within(items: Locator, clip: Rect, margin: number, what: string) {
  const boxes = await items.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  expect(boxes.length, `${what}: none found`).toBeGreaterThan(0);
  for (const b of boxes) {
    const ok = b.left >= clip.x + margin - 0.5 && b.right <= clip.x + clip.width - margin + 0.5 && b.top >= clip.y + margin - 0.5 && b.bottom <= clip.y + clip.height - margin + 0.5;
    expect(ok, `${what} at ${Math.round(b.left)},${Math.round(b.top)} ${Math.round(b.width)}×${Math.round(b.height)} sits inside the picture ${JSON.stringify(clip)}`).toBe(true);
  }
}

/**
 * The Plan board across: its width, how far its row of columns runs past it, and how wide it
 * has to be for nothing to run past it. Each column takes a quarter of the board between its
 * margins, up to a widest size (PlanView: --lane-w), and the + tile after the last column (12px
 * gap, 44px tile) is left past the right margin until they reach that size: below it, a wider
 * window only makes the columns wider, and the board still runs 56px over. So `need` is the
 * board's run with every column at its widest, read off a column laid out by the same rule
 * (PlanColumn: width var(--lane-w, 280px)) in a container far wider than any window.
 */
const planAcross = (page: Page) =>
  page.locator('.plan .board').evaluate((board) => {
    const track = board.querySelector('.track');
    if (!track) throw new Error('the Plan board has no columns');
    const hold = document.createElement('div');
    const room = document.createElement('div');
    const column = document.createElement('div');
    hold.style.cssText = 'position: absolute; width: 0; height: 0; overflow: hidden; visibility: hidden';
    room.style.cssText = 'width: 100000px; container-type: inline-size';
    column.style.cssText = 'width: var(--lane-w, 280px)';
    room.append(column);
    hold.append(room);
    track.append(hold);
    const widest = column.getBoundingClientRect().width;
    hold.remove();
    if (!(widest > 0 && widest < 1000)) throw new Error(`a Plan column's widest size reads ${widest}px (PlanView: --lane-w)`);
    const lanes = [...track.querySelectorAll('section.lane')];
    const used = lanes.reduce((sum, lane) => sum + lane.getBoundingClientRect().width, 0);
    return {
      width: board.clientWidth,
      over: board.scrollWidth - board.clientWidth,
      need: Math.ceil(board.scrollWidth - used + lanes.length * widest),
    };
  });

const article = (page: Page) => page.locator('.scroller article.page:visible').first();
const editor = (page: Page) => page.locator('.scroller .ProseMirror:visible').first();
const pageTitle = (page: Page) => article(page).locator('h1.title');

/** 16:9 of the page column, `width` wide, from a little above its head (the icon, or the title when there's none). */
async function aroundHead(page: Page, { width, left, margin }: { width: number; left: number; margin: number }) {
  const title = (await pageTitle(page).boundingBox())!;
  const icon = article(page).locator('.head .page-icon');
  const top = (await icon.count()) ? (await icon.boundingBox())!.y : title.y - 24;
  return inside(page, { x: title.x - left, y: top - margin, width, height: (width * 9) / 16 });
}
/** A paragraph of the page, by its whole text. */
const line = (page: Page, text: string) => editor(page).locator('p', { hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }).first();
const sidebar = (page: Page) => page.locator('.sidebar');
const navRow = (page: Page, label: string) =>
  sidebar(page).locator('nav.views .nav-row').filter({ has: page.locator('.label', { hasText: new RegExp(`^${label}$`) }) });

async function openStudyPlan(page: Page) {
  await sidebar(page).getByText('Study plan', { exact: true }).first().click();
  await expect(editor(page)).toContainText('Before the final');
  await expect(editor(page).locator('.katex').first()).toBeVisible();
}

/** Puts the text cursor at the end of a line and types there, as a person does. */
async function typeAfter(page: Page, text: string, words: string) {
  await line(page, text).click();
  await page.keyboard.press('End');
  // Off the words, so no block handle shows beside the line.
  const size = page.viewportSize()!;
  await page.mouse.move(size.width - 6, size.height - 6);
  await page.keyboard.type(words, { delay: 25 });
}

/** The other person's cursor here, their name fully faded in above it, and their new words tinted. */
async function friendShowing(page: Page, name: string) {
  const label = page.locator('.collaboration-carets__caret.awake .collaboration-carets__label', { hasText: name });
  await expect(label).toBeVisible(LIVE);
  await expect.poll(() => label.evaluate((el) => getComputedStyle(el).opacity), LIVE).toBe('1');
  await expect(page.locator('.scroller .remote-glow').first()).toBeVisible(LIVE);
  await page.waitForTimeout(200);
}

// ------------------------------------------------------------------ the pictures

test('the README pictures', async ({ browser }) => {
  test.setTimeout(360_000);
  const log = { problems: [] as string[], notes: [] as string[] };
  const shots: Record<string, Encoded> = {};
  const encoder = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();

  const cloud = new FakeCloud();
  const anaUser = cloud.addUser({ email: 'ana@example.com', name: 'Ana Lima', username: 'ana' });
  const benUser = cloud.addUser({ email: 'ben@example.com', name: 'Ben Ito', username: 'ben' });
  cloud.befriend(anaUser, benUser);
  const { page: ana } = await person(browser, cloud, anaUser, anaWorkspace(), 'dark', COLOR.ana, log);
  const { page: ben } = await person(browser, cloud, benUser, benWorkspace(), 'light', COLOR.ben, log);

  await test.step('more books in the reading list', async () => {
    // The stand-in seeds a reading list of four; it saves after every call, so a reload shows them everywhere.
    await ana.evaluate(async (books) => {
      const invoke = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<any> } }).__TAURI_INTERNALS__.invoke;
      const [{ id: dbId }] = await invoke('list_databases');
      await invoke('create_rows', {
        dbId,
        rows: books.map(([title, author, status, genre, pages, rating], i) => ({
          title,
          sortKey: `a${i + 4}`,
          cells: { author, status, genre, pages, ...(rating ? { rating } : {}) },
        })),
      });
    }, BOOKS);
    await ana.reload();
    await sidebar(ana).waitFor();
    await ana.waitForTimeout(500);
    await expect(ana.locator('html.skip-offscreen')).toHaveCount(0);
  });

  await test.step('write: the study plan, with its to-dos and formula', async () => {
    await openStudyPlan(ana);
    await tidy(ana);
    const clip = await aroundHead(ana, { width: 800, left: 100, margin: 28 });
    shots.write = await encode(encoder, await ana.screenshot({ clip }), CARD.width, CARD.height);
  });

  await test.step('plan: a board of tasks and assignments', async () => {
    await navRow(ana, 'Plan').locator('.nav-main').click();
    await expect(ana.locator('.plan .board-name h1')).toHaveText('Finals prep');
    await sidebarOpen(ana, false);
    const board = ana.locator('.plan .board');
    const lanes = board.locator('section.lane');
    const lane = (name: string) => lanes.filter({ has: ana.locator('h2.name', { hasText: new RegExp(`^${name}$`) }) });
    // Tall enough that no column has to scroll its cards. Wide enough that the board doesn't
    // run past its right edge (planAcross): the columns at their widest, the + tile inside the
    // right margin, about 1600 wide; wider still if 16:9 needs more height. Measured again after
    // every resize, the last size kept only once both hold.
    let width = 1280;
    let clip: Rect | undefined;
    for (let tries = 0; tries < 3 && !clip; tries++) {
      await resize(ana, width, 1100);
      for (const name of ['To Do', 'In Progress', 'Review', 'Done']) await expect(lane(name).locator('[data-card]').first()).toBeVisible();
      const box = (await ana.locator('.plan').boundingBox())!;
      const forHeight = Math.ceil((((await lowest(lanes)) + 40 - box.y) * 16) / 9);
      const across = await planAcross(ana);
      if (forHeight <= box.width && across.over <= 0) clip = { x: box.x, y: box.y, width: box.width, height: (box.width * 9) / 16 };
      else width += Math.max(forHeight - box.width, across.over > 0 ? across.need - across.width : 0);
    }
    if (!clip) throw new Error('the Plan board does not fit a 16:9 picture without running past its right edge');
    expect(clip.y + clip.height, 'the Plan picture lies inside the window').toBeLessThanOrEqual(ana.viewportSize()!.height);
    await expect(lanes).toHaveCount(4);
    await expect(lane('In Progress').locator('[data-card]', { hasText: 'Lab report: osmosis' }).locator('.badge')).toHaveText('Assignment');
    await expect(ana.locator('.plan .inspector')).toHaveCount(0);
    await tidy(ana);
    // At the size the picture is taken at: nothing past either side, so the board neither
    // scrolls sideways nor fades an edge (PlanView: fade-start, fade-end), and no column scrolls.
    const fit = await board.evaluate((el) => ({
      over: el.scrollWidth - el.clientWidth,
      scrolling: [...el.querySelectorAll('[data-cards]')].filter((cards) => cards.scrollHeight > cards.clientHeight + 1).length,
    }));
    expect(fit.over, 'the four columns fit side by side').toBeLessThanOrEqual(1);
    expect(fit.scrolling, 'no column scrolls its cards').toBe(0);
    await expect(board, 'no faded edge on the board').not.toHaveClass(/\bfade-(start|end)\b/);
    await within(lanes, clip, 24, 'a Plan column');
    shots.plan = await encode(encoder, await ana.screenshot({ clip }), CARD.width, CARD.height);
  });

  await test.step('organize: the reading list as a board', async () => {
    await sidebarOpen(ana, true);
    await resize(ana, 1280, 900);
    const databases = sidebar(ana).getByRole('tab', { name: 'Databases', exact: true });
    await databases.click();
    await expect(databases).toHaveAttribute('aria-selected', 'true');
    await sidebar(ana).getByText('Reading list', { exact: true }).first().click();
    await ana.getByText('By status', { exact: true }).first().click();
    await expect(ana.getByText('Want to read', { exact: true }).first()).toBeVisible();
    await expect(ana.getByText('Frankenstein', { exact: true }).first()).toBeVisible();
    await sidebarOpen(ana, false);
    // From the database's icon, shown whole, to the foot of its longest column, with the same
    // room above and below; the window made as wide as that height needs for 16:9.
    const pane = ana.locator('.main-pane').first();
    const icon = pane.locator('header.head .db-icon');
    const columns = pane.locator('.board .column, .board .add-col');
    const room = 44;
    let width = 1100;
    let clip: Rect | undefined;
    for (let tries = 0; tries < 3 && !clip; tries++) {
      await resize(ana, width, 1000);
      await expect(icon).toBeVisible();
      const top = (await icon.boundingBox())!.y - room;
      const need = Math.max(960, Math.ceil((((await lowest(columns)) + room - top) * 16) / 9));
      const box = (await pane.boundingBox())!;
      if (Math.abs(need - box.width) <= 2) clip = { x: box.x, y: top, width: box.width, height: (box.width * 9) / 16 };
      else width += need - box.width;
    }
    if (!clip) throw new Error('the reading list does not fit a 16:9 picture');
    await tidy(ana);
    await within(columns, clip, 24, 'a reading list column');
    await within(icon, clip, 24, "the reading list's icon");
    shots.organize = await encode(encoder, await ana.screenshot({ clip }), CARD.width, CARD.height);
  });

  await test.step('study: a flashcard, turned over', async () => {
    await sidebarOpen(ana, true);
    await resize(ana, 1280, 800);
    await navRow(ana, 'Study Hub').locator('.nav-main').click();
    await ana.locator('.hub-bar').getByRole('radio', { name: /^Flashcards/ }).click();
    await expect(ana.locator('.scroller h1.view-title')).toHaveText('Flashcards');
    await ana.locator('.scroller').getByRole('button', { name: /^Study \d+$/ }).first().click();
    // The study window is the app's Modal (role dialog, class modal).
    const dialog = ana.getByRole('dialog');
    await expect(dialog).toBeVisible();
    // Mid-session: the first card (Diffusion, workspace.ts) answered Good, so the count reads
    // "1 of 8" and the next one (Osmosis) is up, turned over.
    const question = dialog.locator('.question');
    const first = (await question.innerText()).trim();
    await ana.keyboard.press('Space');
    await expect(dialog.locator('.grades')).toBeVisible();
    await ana.keyboard.press('3');
    await expect(dialog.locator('.progress-text')).toHaveText(/^1 of \d+$/);
    await expect(question).not.toHaveText(first);
    const shown = (await question.innerText()).trim();
    if (first !== 'Diffusion' || shown !== 'Osmosis') log.notes.push(`[study] expected Diffusion then Osmosis, got ${first} then ${shown}`);
    await ana.keyboard.press('Space');
    await expect(dialog.locator('.grades')).toBeVisible();
    await expect(dialog.locator('.answer')).not.toBeEmpty();
    // Only the study window, on its dimmed backdrop: whatever is behind is hidden, so no
    // pieces of the sidebar or the Flashcards page show round it.
    await dialog.evaluate((el) => el.parentElement!.setAttribute('data-shot-keep', ''));
    const curtain = await ana.addStyleTag({
      content: `html, body { background: var(--bg) !important; }
        body *:not([data-shot-keep], [data-shot-keep] *) { visibility: hidden !important; }
        [data-shot-keep] { visibility: visible !important; }`,
    });
    await tidy(ana, { park: { x: 6, y: 794 } });
    const box = (await dialog.boundingBox())!;
    let width = Math.max(((box.height + 64) * 16) / 9, box.width + 200);
    let height = (width * 9) / 16;
    if (height > 800) [height, width] = [800, (800 * 16) / 9];
    const clip = inside(ana, { x: box.x + box.width / 2 - width / 2, y: box.y + box.height / 2 - height / 2, width, height });
    await within(dialog, clip, 16, 'the study window');
    shots.study = await encode(encoder, await ana.screenshot({ clip }), CARD.width, CARD.height);
    await curtain.evaluate((el) => el.remove());
    await ana.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
  });

  let anaWindow: Buffer;
  let benWindow: Buffer;
  let size = { ...WINDOW };
  await test.step('Ana invites Ben to the study plan, and he joins', async () => {
    await resize(ana, WINDOW.width, WINDOW.height);
    // The sidebar's list back on Favorites (the reading list picture turned it to Databases).
    const favorites = sidebar(ana).getByRole('tab', { name: 'Favorites', exact: true });
    await favorites.click();
    await expect(favorites).toHaveAttribute('aria-selected', 'true');
    await openStudyPlan(ana);
    await ana.locator('.main-pane .pane-nav [data-tip="More"]').first().click();
    await ana.getByRole('menuitem', { name: 'Invite a Friend…' }).click();
    await ana.getByRole('button', { name: 'Invite Ben Ito' }).click();
    await ben.locator('.sidebar .views').getByRole('button', { name: 'Cowork' }).click();
    await ben.getByRole('button', { name: 'Join Ana Lima' }).click(LIVE);
    for (const [page, friend] of [[ana, 'Ben Ito'], [ben, 'Ana Lima']] as const) {
      await expect(page.locator('.live-chip')).toContainText(`Live with ${friend}`, LIVE);
      await expect(editor(page)).toContainText('Practice the osmosis lab', LIVE);
      await expect(pageTitle(page)).toHaveText('Study plan', LIVE);
    }

    // Ana's tabs: the shared page opened beside the one she invited from, both "Study plan";
    // that first tab goes on to her flashcards, so the strip doesn't name one page twice.
    const titles = await ana.evaluate(async () => {
      const { tabs } = await import('/src/lib/tabs.svelte.ts' as string);
      const { store } = await import('/src/lib/store.svelte.ts' as string);
      const deck = [...store.byId.values()].find((p: { title: string }) => p.title === 'Cell vocabulary');
      for (const tab of tabs.list) if (tab.id !== tabs.activeId) tabs.go(tab.id, { view: 'page', id: deck.id });
      return tabs.list.map((tab: unknown) => tabs.label(tabs.placeOf(tab)).title);
    });
    expect(titles, "Ana's tabs").toEqual(['Cell vocabulary', 'Study plan']);

    // Ben's window sits behind Ana's in the hero, its left side under hers: his sidebar is put
    // away, so what hers covers is the page's empty margin rather than half a list.
    await sidebarOpen(ben, false);
    await expect(ben.locator('.sidebar')).toBeHidden();

    // Both windows as tall as Ana's sidebar needs to end with room to spare, never mid-row.
    const end = await ana.locator('.sidebar .scroll').evaluate((scroll) => {
      scroll.scrollTop = 0;
      return Math.max(...[...scroll.querySelectorAll('[role="tree"], .nav-row')].map((el) => el.getBoundingClientRect().bottom));
    });
    const height = Math.max(WINDOW.height, Math.ceil((end + 40) / 2) * 2);
    size = { width: WINDOW.width, height };
    await resize(ana, size.width, size.height);
    await resize(ben, size.width, size.height);
    expect(await ana.locator('.sidebar .scroll').evaluate((s) => s.scrollHeight - s.clientHeight), "Ana's sidebar fits without scrolling").toBeLessThanOrEqual(0);

    // A page that has just opened doesn't tint what arrives in its first two seconds (remote-glow.ts).
    await ana.waitForTimeout(2500);
    await tidy(ana);
    await tidy(ben);
  });

  await test.step("Ben writes a line: Ana's window, his name on his cursor", async () => {
    await typeAfter(ben, 'Redo practice exam', ' (Ben: I’ll bring mine!)');
    await expect(editor(ana)).toContainText('I’ll bring mine!', LIVE);
    await friendShowing(ana, 'Ben Ito');
    anaWindow = await ana.screenshot();
  });

  let together: Rect;
  let benText = 0;
  await test.step("Ana adds hers: Ben's window, her words arriving", async () => {
    await typeAfter(ana, 'Practice the osmosis lab', ' together on Friday');
    // Ben's own text cursor would blink in the picture: the moment it's off.
    await ben.addStyleTag({ content: '.ProseMirror { caret-color: transparent !important; }' });
    await expect(editor(ben)).toContainText('together on Friday', LIVE);
    await friendShowing(ben, 'Ana Lima');
    together = await aroundHead(ben, { width: 800, left: 100, margin: 40 });
    benText = (await pageTitle(ben).boundingBox())!.x;
    // Her name and the line it marks lie inside the together picture.
    await within(ben.locator('.collaboration-carets__caret.awake .collaboration-carets__label', { hasText: 'Ana Lima' }), together, 8, 'her name');
    benWindow = await ben.screenshot();
    await expect(ben.locator('.collaboration-carets__caret.awake .collaboration-carets__label', { hasText: 'Ana Lima' }), 'her name still showed when the picture was taken').toBeVisible();
  });

  await test.step('hero and together', async () => {
    shots.hero = await hero(browser, encoder, anaWindow, benWindow, size, benText);
    shots.together = await encode(encoder, benWindow, CARD.width, CARD.height, {
      crop: { x: together.x * 2, y: together.y * 2, width: together.width * 2, height: together.height * 2 },
    });
  });

  for (const note of log.notes) console.warn(note);
  expect(log.problems, 'uncaught errors in the app while the pictures were taken').toEqual([]);

  await test.step('write the files', async () => {
    await mkdir(REVIEW, { recursive: true });
    for (const name of ['hero', 'write', 'plan', 'organize', 'study', 'together']) {
      const { webp, png } = shots[name];
      await writeFile(path.join(OUT, `${name}.webp`), webp);
      await writeFile(path.join(REVIEW, `${name}.png`), png);
      const kb = Math.round(webp.length / 1024);
      console.log(`.github/readme/${name}.webp  ${kb} KB${kb > 150 ? '  (over 150 KB)' : ''}`);
    }
    console.log(`PNG copies in ${REVIEW}`);
  });
});
