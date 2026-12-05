// Changing the look on Linux, where a View Transition can close the whole app
// (issue #77). There, a script from looks.rs tells the page it runs on
// WebKitGTK and takes View Transitions away where they aren't safe; `watch`
// stands in for it. The guard remembers a change that closed the app
// (look-guard.ts), and look-transition.ts animates without View Transitions.
import { test, expect, open } from './fixtures';
import type { Page } from '@playwright/test';

const MARK = 'thoughtdesk.lookChanging';
const PLAIN = 'thoughtdesk.plainLooks';

const root = (page: Page, key: string) => page.evaluate((key) => document.documentElement.dataset[key], key);
const stored = (page: Page, key: string) => page.evaluate((key) => localStorage.getItem(key), key);
const transitions = (page: Page) => page.evaluate(() => (window as any).__transitions as number);
const marks = (page: Page) => page.evaluate(() => (window as any).__marks as string[]);

/**
 * From before the interface loads: counts the View Transitions started and
 * records each write of the mark. With `linux`, also does what looks.rs's
 * script does there: says so, and takes View Transitions away if they're off.
 */
async function watch(page: Page, linux?: { viewTransitions: boolean }) {
  await page.addInitScript(
    ({ linux, MARK }) => {
      const w = window as any;
      const proto = Document.prototype as any;
      if (linux) {
        w.__TD_LINUX_LOOKS__ = Object.freeze({ viewTransitions: linux.viewTransitions, why: linux.viewTransitions ? null : 'a test' });
        if (!linux.viewTransitions) delete proto.startViewTransition;
      }
      w.__transitions = 0;
      const start = proto.startViewTransition;
      if (start)
        proto.startViewTransition = function (this: Document, ...args: unknown[]) {
          w.__transitions++;
          return start.apply(this, args);
        };
      w.__marks = [];
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (this: Storage, key: string, value: string) {
        if (key === MARK) w.__marks.push(value);
        return setItem.call(this, key, value);
      };
    },
    { linux: linux ?? null, MARK },
  );
}

/** Does `action`, then records `read` on every frame for `ms` (as motion.spec does). */
async function frames<T>(page: Page, read: () => T, action: () => Promise<void>, ms = 450): Promise<T[]> {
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

/** The cover of a plain light/dark switch, frame by frame: its colour, its hole's width and its centre. */
const coverNow = () => {
  const el = document.querySelector<HTMLElement>('.look-cover');
  if (!el) return null;
  const s = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  return { color: s.borderTopColor, hole: parseFloat(s.width), x: box.left + box.width / 2, y: box.top + box.height / 2, clicks: s.pointerEvents };
};
type Cover = { color: string; hole: number; x: number; y: number; clicks: string };

const switchTheme = async (page: Page) => (await frames(page, coverNow, () => page.keyboard.press('Control+Shift+L'), 900)).filter(Boolean) as Cover[];

test.describe('the guard on its own', () => {
  // A fresh copy of look-guard.ts over a stand-in storage: `__guard(armed, items)`.
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.evaluate(async () => {
      const t = Date.now() - Math.floor(Math.random() * 1e6);
      const { lookGuard } = await import(`/src/lib/look-guard.ts?t=${t}` as string);
      (window as any).__guard = (armed: boolean, items: Record<string, string>) => {
        const data = new Map(Object.entries(items));
        const writes: string[] = [];
        const store = {
          getItem: (k: string) => data.get(k) ?? null,
          setItem: (k: string, v: string) => void (writes.push(k), data.set(k, v)),
          removeItem: (k: string) => void (writes.push(`-${k}`), data.delete(k)),
        };
        return { guard: lookGuard(store, armed), again: () => lookGuard(store, armed), data, writes };
      };
    });
  });

  test('a mark left from the last start means a change closed the app: plain from then on', async ({ page }) => {
    const seen = await page.evaluate(
      ({ MARK, PLAIN }) => {
        const { guard, again, data } = (window as any).__guard(true, { [MARK]: '1' });
        const first = { plain: guard.plain, mark: data.has(MARK), flag: data.get(PLAIN) ?? null };
        guard.begin();
        const marked = data.has(MARK);
        // The next start: still plain, nothing left to recover from.
        const next = again();
        return { first, marked, next: { plain: next.plain, mark: data.has(MARK) } };
      },
      { MARK, PLAIN },
    );
    expect(seen).toEqual({ first: { plain: true, mark: false, flag: '1' }, marked: false, next: { plain: true, mark: false } });
  });

  test('a change is marked at once and unmarked when done; overlapping ones keep it until the last', async ({ page }) => {
    const seen = await page.evaluate((MARK) => {
      const { guard, data } = (window as any).__guard(true, {});
      const steps: boolean[] = [guard.plain];
      guard.begin();
      steps.push(data.has(MARK));
      guard.begin();
      guard.end();
      steps.push(data.has(MARK));
      guard.end();
      steps.push(data.has(MARK));
      guard.end(); // one too many: nothing to undo
      steps.push(data.has(MARK));
      return steps;
    }, MARK);
    expect(seen).toEqual([false, true, true, false, false]);
  });

  test('in plain mode nothing is ever marked', async ({ page }) => {
    const seen = await page.evaluate(
      ({ PLAIN }) => {
        const { guard, writes } = (window as any).__guard(true, { [PLAIN]: '1' });
        guard.begin();
        guard.end();
        guard.closing();
        return { plain: guard.plain, writes };
      },
      { PLAIN },
    );
    expect(seen).toEqual({ plain: true, writes: [] });
  });

  test('closing the page mid-change is not a crash: the mark goes', async ({ page }) => {
    const seen = await page.evaluate((MARK) => {
      const { guard, again, data } = (window as any).__guard(true, {});
      guard.begin();
      guard.closing();
      return { mark: data.has(MARK), next: again().plain };
    }, MARK);
    expect(seen).toEqual({ mark: false, next: false });
  });

  test('off WebKitGTK it neither reads nor writes anything', async ({ page }) => {
    const seen = await page.evaluate((MARK) => {
      const { guard, data, writes } = (window as any).__guard(false, { [MARK]: '1' });
      guard.begin();
      guard.end();
      guard.closing();
      return { plain: guard.plain, mark: data.get(MARK), writes };
    }, MARK);
    expect(seen).toEqual({ plain: false, mark: '1', writes: [] });
  });
});

test.describe('on Linux without View Transitions', () => {
  test.use({ viewport: { width: 1100, height: 720 } });

  test('a light/dark switch opens out of a cover in the old background, and leaves nothing behind', async ({ page }) => {
    await watch(page, { viewTransitions: false });
    await open(page);
    expect(await page.evaluate(() => typeof (document as any).startViewTransition)).toBe('undefined');
    const theme = await root(page, 'theme');
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    const seen = await switchTheme(page);
    expect(await root(page, 'theme')).not.toBe(theme);
    expect(seen.length).toBeGreaterThan(3);
    expect(new Set(seen.map((f) => f.color))).toEqual(new Set([background]));
    expect(seen.every((f) => f.clicks === 'none')).toBe(true);
    // It only opens, from where a keyboard switch starts (the top centre).
    expect(seen[0].hole).toBeLessThan(seen.at(-1)!.hole);
    expect(seen.every((f, i) => i === 0 || f.hole >= seen[i - 1].hole)).toBe(true);
    expect(Math.abs(seen[0].x - 550)).toBeLessThan(1.5);
    expect(Math.abs(seen[0].y)).toBeLessThan(1.5);

    await expect(page.locator('.look-cover')).toHaveCount(0);
    await expect.poll(() => root(page, 'lookChange')).toBeUndefined();
    expect(await marks(page)).toEqual([]);
  });

  test('quick switches each apply, and every cover goes', async ({ page }) => {
    await watch(page, { viewTransitions: false });
    await open(page);
    const theme = await root(page, 'theme');
    await page.keyboard.press('Control+Shift+L');
    await page.waitForTimeout(80);
    await page.keyboard.press('Control+Shift+L');
    await expect(page.locator('.look-cover')).toHaveCount(1);
    await expect.poll(() => root(page, 'theme')).toBe(theme);
    await expect(page.locator('.look-cover')).toHaveCount(0);
    await expect.poll(() => root(page, 'lookChange')).toBeUndefined();
  });

  test('a new accent blends into its colour, and a new font fades in', async ({ page }) => {
    await watch(page, { viewTransitions: false });
    await page.goto('/?fresh&welcome');
    await expect(page.locator('.welcome input')).toBeFocused();
    await page.keyboard.type('Alex');
    await page.keyboard.press('Enter');
    await expect(page.locator('.welcome h1', { hasText: 'Make it yours' })).toBeVisible();

    await test.step('the accent', async () => {
      // The step has only just come in: it slides in, then its rows rise one after another (about 0.9s).
      // A click waits for the swatch to stop moving, so it would land after the frames below are read.
      const settled = () => page.evaluate(() => !document.querySelector('.welcome .stage')?.getAnimations({ subtree: true }).some((a) => a.playState === 'running'));
      await expect.poll(settled).toBe(true);
      const blending = await frames(
        page,
        () => document.documentElement.getAnimations().some((a) => (a as CSSTransition).transitionProperty === '--accent'),
        () => page.click('.welcome .accent .sw[aria-label="Blue"]'),
      );
      expect(await root(page, 'accent')).toBe('blue');
      expect(blending.some(Boolean)).toBe(true);
      await expect.poll(() => root(page, 'lookChange')).toBeUndefined();
    });

    await test.step('the font', async () => {
      const opacity = await frames(page, () => getComputedStyle(document.body).opacity, () => page.click('.welcome .choice.font:has-text("Serif")'));
      expect(await root(page, 'font')).toBe('serif');
      expect(opacity.some((o) => Number(o) < 1)).toBe(true);
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).opacity)).toBe('1');
    });

    expect(await marks(page)).toEqual([]);
  });

  test.describe('with reduced motion', () => {
    test.use({ contextOptions: { reducedMotion: 'reduce' } });

    test('a switch is made at once, without a cover', async ({ page }) => {
      await watch(page, { viewTransitions: false });
      await open(page);
      const theme = await root(page, 'theme');
      expect(await switchTheme(page)).toEqual([]);
      expect(await root(page, 'theme')).not.toBe(theme);
      expect(await root(page, 'lookChange')).toBeUndefined();
    });
  });
});

test.describe('on Linux with View Transitions', () => {
  test('a change is marked while under way and unmarked once it has painted', async ({ page }) => {
    await watch(page, { viewTransitions: true });
    await open(page);
    const theme = await root(page, 'theme');
    await page.keyboard.press('Control+Shift+L');
    await expect.poll(() => root(page, 'theme')).not.toBe(theme);
    await expect.poll(() => root(page, 'lookChange')).toBeUndefined();
    await expect.poll(() => stored(page, MARK)).toBeNull();
    expect(await transitions(page)).toBe(1);
    expect(await marks(page)).toHaveLength(1);
    expect(await stored(page, PLAIN)).toBeNull();
    await expect(page.locator('.look-cover')).toHaveCount(0);
  });

  test('a change that closed the app is remembered: from the next start, the plain animation and no mark', async ({ page }) => {
    await watch(page, { viewTransitions: true });
    await open(page);
    // As if the app went down in the middle of a change.
    await page.evaluate((MARK) => localStorage.setItem(MARK, String(Date.now())), MARK);
    await open(page);
    expect(await stored(page, MARK)).toBeNull();
    expect(await stored(page, PLAIN)).toBe('1');

    const theme = await root(page, 'theme');
    expect((await switchTheme(page)).length).toBeGreaterThan(0);
    expect(await root(page, 'theme')).not.toBe(theme);
    expect(await transitions(page)).toBe(0);
    expect(await marks(page)).toEqual([]);

    // And it stays so: no going round between marking and recovering.
    await open(page);
    expect(await stored(page, MARK)).toBeNull();
    expect(await stored(page, PLAIN)).toBe('1');
  });
});

test('elsewhere (macOS, Windows) nothing is marked or read, and View Transitions stay', async ({ page }) => {
  await watch(page);
  await open(page);
  // A mark from nowhere is left alone: only WebKitGTK reads it.
  await page.evaluate((MARK) => localStorage.setItem(MARK, '1'), MARK);
  await open(page);
  expect(await stored(page, PLAIN)).toBeNull();

  const theme = await root(page, 'theme');
  await page.keyboard.press('Control+Shift+L');
  await expect.poll(() => root(page, 'theme')).not.toBe(theme);
  await expect.poll(() => root(page, 'lookChange')).toBeUndefined();
  expect(await transitions(page)).toBe(1);
  expect(await marks(page)).toEqual([]);
  expect(await stored(page, MARK)).toBe('1');
  await expect(page.locator('.look-cover')).toHaveCount(0);
});
