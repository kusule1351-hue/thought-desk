// Web pages, videos and documents shown inside a canvas card (docs/canvas.md,
// Web embeds). A card shows a still stand-in and asks nothing of the web until
// it's clicked. Then a site with its own embed form loads that; any other https
// page is first checked (embed.rs: in these tests, window.__embedCheck in the
// dev stand-in), and one that refuses to be framed, or never loads, shows a link
// card with Open in Browser. Every request off this computer is answered here
// (or never, to test the timeout), so the tests stay offline.
import type { Page } from '@playwright/test';
import { test, expect, MOD } from './fixtures';
import { items, newCanvas, storedBoard, tool, viewport } from './canvas-kit';

const YT = 'dQw4w9WgXcQ';
const GID = '1A2B3C4D5E6F7G8H9I0J1K2L3M4N5O6P7Q8R9S0T1U2V';
const SANDBOX = 'allow-scripts allow-same-origin allow-popups allow-forms allow-presentation';

const isLocal = (u: URL) => ['localhost', '127.0.0.1'].includes(u.hostname) || ['data:', 'blob:', 'about:'].includes(u.protocol);

/**
 * Every request the page and its frames make off this computer (in order), each
 * answered with a stub page naming its host, except those matching `hang`,
 * which are never answered.
 */
async function offline(page: Page, opts: { hang?: RegExp } = {}): Promise<string[]> {
  const seen: string[] = [];
  page.on('request', (r) => {
    try {
      if (!isLocal(new URL(r.url()))) seen.push(r.url());
    } catch {
      /* not an address with a host */
    }
  });
  await page.route(
    (u) => !isLocal(u),
    async (route) => {
      const url = route.request().url();
      if (opts.hang?.test(url)) return;
      await route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><title>Stub</title><p id="stub">${new URL(url).hostname}</p>` });
    },
  );
  return seen;
}

/** Answers the site check (embed.rs) in the dev stand-in, and keeps what was asked in window.__asked. */
async function siteSays(page: Page, verdict: 'allowed' | 'blocked' | 'unknown') {
  await page.evaluate((verdict) => {
    const w = window as unknown as { __asked: string[]; __embedCheck: (url: string) => unknown };
    w.__asked = [];
    w.__embedCheck = (url: string) => {
      w.__asked.push(url);
      return { verdict, reason: verdict === 'blocked' ? 'x-frame-options deny' : '' };
    };
  }, verdict);
}
const asked = (page: Page) => page.evaluate(() => (window as unknown as { __asked?: string[] }).__asked ?? []);

/** Pastes text on the board where the pointer is (the board takes the keyboard first). */
async function paste(page: Page, text: string, at?: { x: number; y: number }) {
  const box = (await viewport(page).boundingBox())!;
  const p = at ?? { x: box.width / 2, y: box.height / 2 };
  await viewport(page).click({ position: p });
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

/** Clicks an empty corner of the board (top right), which lets go of the selection. */
async function clickEmpty(page: Page) {
  const box = (await viewport(page).boundingBox())!;
  await viewport(page).click({ position: { x: box.width - 30, y: 30 } });
}

/** Drags with the mouse from a page point by (dx, dy); `during` runs while the button is still down. */
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number, during?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 4 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 4 });
  if (during) await during();
  await page.mouse.up();
}
const middle = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
/** How the frames on the board take the pointer. */
const frames = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.board iframe')].map((el) => getComputedStyle(el).pointerEvents));

/** Where the board keeps the embed card for an address now (its stored form). */
async function stored(page: Page, url?: string) {
  const all = (await storedBoard(page)).items;
  return all.find((i) => (url ? i.url === url : i.kind === 'embed'))!;
}
async function posOf(page: Page, url?: string) {
  const i = await stored(page, url);
  return { x: Number(i.x), y: Number(i.y) };
}

const card = (page: Page, provider?: string) => (provider ? page.locator('.board .k-embed', { has: page.locator(`[data-provider="${provider}"]`) }) : page.locator('.board .k-embed'));

/** Selects a card with one click on its stand-in, then loads it with a second. */
async function load(page: Page, c: ReturnType<typeof card>) {
  await c.locator('.pic').click();
  await expect(c).toHaveClass(/selected/);
  await c.locator('.pic').click();
}

test('a pasted address shows a still stand-in; nothing is fetched from any site until it’s clicked, then only its embed form', async ({ page }) => {
  const seen = await offline(page);
  await newCanvas(page);
  const vimeo = card(page, 'vimeo');

  await test.step('pasted: a still, one-colour stand-in', async () => {
    await paste(page, 'https://vimeo.com/76979871');
    await expect(vimeo).toHaveCount(1);
    await expect(vimeo.getByRole('button', { name: 'Play Vimeo' })).toBeVisible();
    await expect(vimeo.locator('.line')).toHaveText('vimeo.com · 76979871');
    await expect(vimeo.locator('.cap')).toContainText('Vimeo');
    await expect(vimeo.locator('.cap')).toContainText('vimeo.com');
    await expect(vimeo.locator('iframe, img')).toHaveCount(0);
    expect(await stored(page)).toMatchObject({ kind: 'embed', url: 'https://vimeo.com/76979871', width: 480, height: 270 + 36 });
    await page.waitForTimeout(600);
    expect(seen).toEqual([]);
  });

  await test.step('the first click only selects it (and says what a click does); still nothing fetched', async () => {
    await clickEmpty(page);
    await vimeo.locator('.pic').click();
    await expect(vimeo).toHaveClass(/selected/);
    await expect(vimeo.locator('.hint')).toHaveText('Click to play');
    await expect(vimeo.locator('.hint')).toHaveCSS('opacity', '1');
    await expect(vimeo.locator('iframe')).toHaveCount(0);
    expect(seen).toEqual([]);
  });

  await test.step('clicked once selected: the player, from player.vimeo.com only, sandboxed', async () => {
    await vimeo.locator('.pic').click();
    const frame = vimeo.locator('iframe');
    await expect(frame).toHaveAttribute('src', 'https://player.vimeo.com/video/76979871?dnt=1&autoplay=1');
    await expect(frame).toHaveAttribute('sandbox', SANDBOX);
    await expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    await expect(frame).toHaveAttribute('allow', 'autoplay; fullscreen; picture-in-picture');
    await expect(page.frameLocator('.board .k-embed iframe').locator('#stub')).toHaveText('player.vimeo.com');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((u) => new URL(u).hostname === 'player.vimeo.com')).toBe(true);
  });

  await test.step('Reload in the caption loads a fresh frame', async () => {
    const frame = vimeo.locator('iframe');
    await frame.evaluate((f) => (f.dataset.old = '1'));
    await vimeo.getByRole('button', { name: 'Reload' }).click();
    await expect(vimeo.locator('iframe[data-old]')).toHaveCount(0);
    await expect(frame).toHaveCount(1);
    await expect(page.frameLocator('.board .k-embed iframe').locator('#stub')).toHaveText('player.vimeo.com');
  });
});

test('several sites on one board: each its own still and size, nothing fetched to show them', async ({ page }) => {
  const seen = await offline(page);
  await newCanvas(page);
  await page.evaluate(
    async ({ YT, GID }) => {
      const { store } = await import('/src/lib/store.svelte.ts' as string);
      const { boardOf } = await import('/src/lib/canvas/registry.ts' as string);
      const { embedFor } = await import('/src/lib/canvas/providers.ts' as string);
      const { embedItem } = await import('/src/lib/canvas/insert.ts' as string);
      const at = [
        [`https://www.youtube.com/watch?v=${YT}`, 0, 0],
        ['https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', 700, 0],
        [`https://docs.google.com/document/d/${GID}/edit`, 1300, 0],
        ['https://www.figma.com/design/abcDEF1234567890/Roadmap', 0, 700],
        ['https://codepen.io/team/pen/PNaGbb', 700, 700],
        ['https://example.com/notes', 1400, 800],
      ] as const;
      boardOf(store.currentId)!.add({ items: at.map(([url, x, y], n) => embedItem(embedFor(url)!, '', { x, y }, n + 1)), edges: [] });
    },
    { YT, GID },
  );
  await expect(items(page)).toHaveCount(6);
  const want = [
    ['youtube', 'Play YouTube', `youtube.com · ${YT}`, 'play'],
    ['spotify', 'Load Spotify', 'open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', 'music'],
    ['google-docs', 'Load Google Docs', `docs.google.com/document/d/${GID}/edit`, 'page'],
    ['figma', 'Load Figma', 'figma.com/design/abcDEF1234567890/Roadmap', 'shapes'],
    ['codepen', 'Load CodePen', 'codepen.io/team/pen/PNaGbb', 'code'],
    ['web', 'Load example.com', 'example.com/notes', 'globe'],
  ];
  for (const [provider, name, line, glyph] of want) {
    const c = card(page, provider);
    await expect(c.getByRole('button', { name })).toBeAttached();
    await expect(c.locator('.line')).toHaveText(line);
    await expect(c.locator(`.stand-in [data-icon="${glyph}"]`)).toHaveCount(1);
  }
  // Sizes: a video wide, a track short, a document tall.
  const sizes = (await storedBoard(page)).items.map((i) => [i.url, i.width, i.height]);
  expect(sizes).toContainEqual([`https://www.youtube.com/watch?v=${YT}`, 480, 306]);
  expect(sizes).toContainEqual(['https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', 480, 188]);
  expect(sizes).toContainEqual([`https://docs.google.com/document/d/${GID}/edit`, 480, 656]);
  expect(sizes).toContainEqual(['https://example.com/notes', 640, 516]);
  await expect(page.locator('.board iframe, .board .k-embed img')).toHaveCount(0);
  await page.waitForTimeout(600);
  expect(seen).toEqual([]);
});

test('any other https page: asked first, only after the click, then loaded with no referrer', async ({ page }) => {
  const seen = await offline(page);
  await newCanvas(page);
  await siteSays(page, 'allowed');
  await paste(page, 'https://example.com/notes');
  const c = card(page, 'web');
  await expect(c.getByRole('button', { name: 'Load example.com' })).toBeVisible();
  await expect(c.locator('.cap')).toHaveText('example.com');
  await page.waitForTimeout(400);
  expect(await asked(page)).toEqual([]);
  expect(seen).toEqual([]);

  await clickEmpty(page);
  await load(page, c);
  const frame = c.locator('iframe');
  await expect(frame).toHaveAttribute('src', 'https://example.com/notes');
  await expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  await expect(frame).toHaveAttribute('sandbox', SANDBOX);
  await expect(page.frameLocator('.board .k-embed iframe').locator('#stub')).toHaveText('example.com');
  expect(await asked(page)).toEqual(['https://example.com/notes']);
  expect(seen.every((u) => new URL(u).hostname === 'example.com')).toBe(true);
});

test('a site that refuses to be framed shows a link card with Open in Browser, and loads nothing in the card', async ({ page }) => {
  const seen = await offline(page);
  await newCanvas(page);
  await siteSays(page, 'blocked');
  await paste(page, 'https://refuses.example/page');
  const c = card(page, 'web');
  await clickEmpty(page);
  await load(page, c);

  const fallback = c.locator('[data-fallback]');
  await expect(fallback).toBeVisible();
  await expect(fallback).toContainText('refuses.example doesn’t allow being shown inside other apps.');
  await expect(c.locator('iframe, [data-cover]')).toHaveCount(0);
  expect(await asked(page)).toEqual(['https://refuses.example/page']);
  // The page itself asked nothing of the site (the check runs in the app's Rust side).
  expect(seen).toEqual([]);

  await c.getByRole('button', { name: 'Open in Browser' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened?: string[] }).__opened)).toEqual(['https://refuses.example/page']);

  await test.step('its menu: Reload, Open in Browser, Show as Link; Reload asks again', async () => {
    await c.locator('.cap').click({ button: 'right' });
    for (const name of ['Reload', 'Open in Browser', 'Show as Link', 'Edit Link']) await expect(page.getByRole('menuitem', { name })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Load', exact: true })).toHaveCount(0);
    await page.getByRole('menuitem', { name: 'Reload' }).click();
    await expect.poll(() => asked(page)).toEqual(['https://refuses.example/page', 'https://refuses.example/page']);
    await expect(fallback).toBeVisible();
  });

  await test.step('Enter on the card opens it in the browser', async () => {
    await expect(page.getByRole('menu')).toHaveCount(0);
    await c.locator('.cap').click();
    await expect(c).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length)).toBe(2);
  });
});

test('a page that never finishes loading gives up after a while, and Reload tries again', async ({ page }) => {
  const seen = await offline(page, { hang: /slow\.example/ });
  await newCanvas(page);
  await siteSays(page, 'unknown');
  await page.evaluate(() => ((window as unknown as { __embedTimeoutMs: number }).__embedTimeoutMs = 800));
  await paste(page, 'https://slow.example/');
  const c = card(page, 'web');
  await clickEmpty(page);
  await load(page, c);
  await expect(c.locator('iframe')).toHaveAttribute('src', 'https://slow.example/');
  const fallback = c.locator('[data-fallback]');
  await expect(fallback).toContainText('slow.example didn’t load in time.');
  await expect(c.locator('iframe')).toHaveCount(0);
  expect(seen.every((u) => new URL(u).hostname === 'slow.example')).toBe(true);

  await c.getByRole('button', { name: 'Reload' }).click();
  await expect(c.locator('iframe')).toHaveCount(1);
  await expect(fallback).toBeVisible();
});

test('embed cards move by a press anywhere while still, by their caption and rims once loaded, and by their face when the site can’t show', async ({ page }) => {
  await offline(page);
  await newCanvas(page);
  await siteSays(page, 'blocked');
  const DOC = 'https://www.desmos.com/calculator/zukjgk9iry';
  await paste(page, DOC);
  const docs = card(page, 'desmos');
  await expect(docs).toHaveCount(1);

  await test.step('a still card, not selected: a press anywhere on it moves it', async () => {
    await clickEmpty(page);
    await expect(docs.locator('[data-cover]')).toHaveCount(1);
    const before = await posOf(page, DOC);
    await drag(page, middle((await docs.locator('.pic').boundingBox())!), 120, 40);
    const now = await posOf(page, DOC);
    expect(now.x).toBeGreaterThan(before.x + 60);
    expect(now.y).toBeGreaterThan(before.y + 20);
    await expect(docs).toHaveClass(/selected/);
    await expect(docs.locator('iframe')).toHaveCount(0);
  });

  await test.step('loaded: the page takes clicks; the caption and the top and left rims move it (no rim over its scroll bar)', async () => {
    await clickEmpty(page);
    await load(page, docs);
    const frame = docs.locator('iframe');
    await expect(frame).toHaveAttribute('src', 'https://www.desmos.com/calculator/zukjgk9iry?embed');
    await expect(docs.locator('[data-cover]')).toHaveCount(0);
    const f = middle((await frame.boundingBox())!);
    expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [f.x, f.y] as const)).toBe('IFRAME');
    await expect(docs.locator('.rim.right')).toHaveCount(0);

    let before = await posOf(page, DOC);
    const cap = (await docs.locator('.cap').boundingBox())!;
    let during: string[] = [];
    await drag(page, { x: cap.x + 40, y: cap.y + cap.height / 2 }, 100, -60, async () => {
      during = await frames(page);
    });
    expect(during).toEqual(['none']);
    let now = await posOf(page, DOC);
    expect(now.x).toBeGreaterThan(before.x + 50);
    expect(now.y).toBeLessThan(before.y - 30);
    before = now;
    const top = (await docs.locator('.rim.top').boundingBox())!;
    await drag(page, { x: top.x + top.width / 4, y: top.y + top.height / 2 }, -90, 50);
    now = await posOf(page, DOC);
    expect(now.x).toBeLessThan(before.x - 45);
    expect(now.y).toBeGreaterThan(before.y + 25);
    before = now;
    const left = (await docs.locator('.rim.left').boundingBox())!;
    // Clear of the selection handle at the middle of the edge.
    await drag(page, { x: left.x + left.width / 2, y: left.y + left.height / 4 }, 0, -50);
    now = await posOf(page, DOC);
    expect(now.y).toBeLessThan(before.y - 25);
    await expect(frame).toHaveCount(1);
    expect(await frames(page)).toEqual(['auto']);
  });

  await test.step('a video’s card keeps a right rim too (its player has no scroll bar)', async () => {
    await paste(page, `https://youtu.be/${YT}`, { x: 120, y: 120 });
    await expect(card(page, 'youtube').locator('.rim.right')).toHaveCount(1);
  });

  await test.step('a site that can’t be shown: its face moves it, its button doesn’t', async () => {
    await paste(page, 'https://refuses.example/', { x: 160, y: 380 });
    const web = card(page, 'web');
    await clickEmpty(page);
    await load(page, web);
    const fallback = web.locator('[data-fallback]');
    await expect(fallback).toBeVisible();
    let before = await posOf(page, 'https://refuses.example/');
    const note = (await web.locator('.fb-note').boundingBox())!;
    await drag(page, middle(note), 90, 60);
    let now = await posOf(page, 'https://refuses.example/');
    expect(now.x).toBeGreaterThan(before.x + 45);
    expect(now.y).toBeGreaterThan(before.y + 30);
    before = now;
    const button = (await web.getByRole('button', { name: 'Open in Browser' }).boundingBox())!;
    await drag(page, middle(button), 80, 40);
    now = await posOf(page, 'https://refuses.example/');
    expect(now).toEqual(before);
  });
});

test('Show as Link and Show as Embed keep the address and title; Undo goes back', async ({ page }) => {
  await offline(page);
  await newCanvas(page);
  const WIKI = 'https://en.wikipedia.org/wiki/Fourier_series';

  await test.step('the Embed tool (E): an address a card can show, with a title', async () => {
    await expect(tool(page, 'embed')).toHaveAttribute('data-tip-key', 'E');
    await expect(tool(page, 'embed')).toHaveAttribute('aria-haspopup', 'dialog');
    await viewport(page).click({ position: { x: 30, y: 30 } });
    await page.keyboard.press('e');
    const dialog = page.getByRole('dialog', { name: 'Embed' });
    await expect(dialog).toBeVisible();
    const address = dialog.getByRole('textbox', { name: 'Web address' });
    await address.fill('http://example.com/');
    await expect(dialog.getByText('Only https addresses on the public web can be shown in a card.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Embed' })).toBeDisabled();
    await address.fill(WIKI);
    await dialog.getByRole('textbox', { name: 'Title (optional)' }).fill('Fourier series');
    await dialog.getByRole('button', { name: 'Embed' }).click();
    await expect(card(page, 'wikipedia')).toHaveCount(1);
    expect(await stored(page, WIKI)).toMatchObject({ kind: 'embed', title: 'Fourier series', width: 420, height: 636 });
  });

  await test.step('Show as Link: a link card, same address and title', async () => {
    await card(page, 'wikipedia').locator('.cap').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show as Link' }).click();
    const link = page.locator('.board .k-link');
    await expect(link).toHaveCount(1);
    await expect(link).toContainText('Fourier series');
    await expect(link).toContainText('en.wikipedia.org');
    expect(await stored(page, WIKI)).toMatchObject({ kind: 'link', title: 'Fourier series', height: 72 });
  });

  await test.step('Show as Embed: back in the card, at the site’s size', async () => {
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.locator('.board .k-link').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show as Embed' }).click();
    await expect(card(page, 'wikipedia')).toHaveCount(1);
    expect(await stored(page, WIKI)).toMatchObject({ kind: 'embed', title: 'Fourier series', width: 420, height: 636 });
  });

  await test.step('Undo goes back one step at a time', async () => {
    await page.keyboard.press(`${MOD}+z`);
    await expect(page.locator('.board .k-link')).toHaveCount(1);
    await page.keyboard.press(`${MOD}+z`);
    await expect(card(page, 'wikipedia')).toHaveCount(1);
  });

  await test.step('a link card to an address no card can show offers no Show as Embed', async () => {
    await paste(page, 'http://plain.example/', { x: 120, y: 120 });
    const plain = page.locator('.board .k-link', { hasText: 'plain.example' });
    await expect(plain).toHaveCount(1);
    await plain.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Edit Link' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Show as Embed' })).toHaveCount(0);
    await page.keyboard.press('Escape');
  });
});

test('pasting: an address a card can show becomes an embed; any other address a link; words stay words', async ({ page }) => {
  const seen = await offline(page);
  await newCanvas(page);
  const box = (await viewport(page).boundingBox())!;
  const spots = [0.2, 0.4, 0.6, 0.8].flatMap((fx) => [0.25, 0.7].map((fy) => ({ x: box.width * fx, y: box.height * fy })));
  const texts = ['https://example.com/a', 'http://example.com/b', 'example.com/c', `youtu.be/${YT}`, 'https://localhost:3000/', 'en.wikipedia.org/wiki/Fourier_series', 'javascript:alert(1)'];
  for (const [n, text] of texts.entries()) await paste(page, text, spots[n]);
  await expect(items(page)).toHaveCount(texts.length);
  const kinds = (await storedBoard(page)).items.map((i) => [i.kind, i.url || (i.content as { content?: { text: string }[] }[])[0]?.content?.[0]?.text]);
  expect(kinds).toEqual([
    ['embed', 'https://example.com/a'],
    ['link', 'http://example.com/b'],
    ['text', 'example.com/c'],
    ['embed', `https://www.youtube.com/watch?v=${YT}`],
    ['link', 'https://localhost:3000/'],
    ['embed', 'https://en.wikipedia.org/wiki/Fourier_series'],
    ['text', 'javascript:alert(1)'],
  ]);
  expect(seen).toEqual([]);
});

test('JSON Canvas: an embed card is a link node that comes back as an embed; another app’s link stays a link', async ({ page }) => {
  await newCanvas(page);
  const r = await page.evaluate(async (GID) => {
    const { toJsonCanvas, fromJsonCanvas } = await import('/src/lib/canvas/jsoncanvas.ts' as string);
    const { helpers } = await import('/src/lib/canvas/io.ts' as string);
    const { makeItem } = await import('/src/lib/canvas/model.ts' as string);
    const items = [
      makeItem({ kind: 'embed', x: 0, y: 0, width: 480, height: 656, z: 1, url: `https://docs.google.com/document/d/${GID}/edit`, title: 'Draft' }),
      makeItem({ kind: 'embed', x: 600, y: 0, width: 640, height: 516, z: 2, url: 'https://example.com/notes', title: '' }),
      makeItem({ kind: 'link', x: 0, y: 800, width: 320, height: 72, z: 3, url: 'https://example.org/', title: 'Example' }),
    ];
    const out = toJsonCanvas({ items, edges: [] }, helpers());
    const back = fromJsonCanvas(JSON.parse(JSON.stringify(out)), helpers());
    // The same nodes without our extra field: how another app would write them.
    const plain = fromJsonCanvas({ nodes: out.nodes.map(({ thoughtdesk: _x, ...n }: { thoughtdesk?: unknown }) => n) }, helpers());
    return { items, out, back, plain };
  }, GID);
  expect(r.out.nodes.map((n: { type: string; url?: string; thoughtdesk?: { kind: string } }) => [n.type, n.url, n.thoughtdesk?.kind])).toEqual([
    ['link', `https://docs.google.com/document/d/${GID}/edit`, 'embed'],
    ['link', 'https://example.com/notes', 'embed'],
    ['link', 'https://example.org/', 'link'],
  ]);
  expect(r.out.nodes[0].thoughtdesk).toMatchObject({ title: 'Draft' });
  expect([...r.back.items].sort((a, b) => a.z - b.z)).toEqual(r.items);
  expect(r.plain.items.map((i: { kind: string; url: string }) => [i.kind, i.url])).toEqual([
    ['link', `https://docs.google.com/document/d/${GID}/edit`],
    ['link', 'https://example.com/notes'],
    ['link', 'https://example.org/'],
  ]);
});

test('a board saved with a YouTube card (before embeds) opens it as an embed card, and saves it as one', async ({ page }) => {
  const seen = await offline(page);
  await newCanvas(page);
  const id = await page.evaluate(async (YT) => {
    const { store } = await import('/src/lib/store.svelte.ts' as string);
    const attrs = { id: 'old1', kind: 'youtube', x: 0, y: 0, width: 480, height: 306, z: 1, color: '', shape: '', src: '', page: '', url: `https://www.youtube.com/watch?v=${YT}`, title: 'Fourier series, visually' };
    await store.create(null, { kind: 'canvas', title: 'Old board', open: false, content: [{ type: 'canvasItem', attrs }] });
    const meta = [...store.byId.values()].find((m: { title: string }) => m.title === 'Old board') as { id: string };
    const { tabs } = await import('/src/lib/tabs.svelte.ts' as string);
    await tabs.openPage(meta.id);
    return meta.id;
  }, YT);
  const raw = () => page.evaluate(async (id) => {
    const { api } = await import('/src/lib/api.ts' as string);
    return (await api.getPage(id)).content as string;
  }, id);
  expect(await raw()).toContain('"kind":"youtube"');

  const yt = card(page, 'youtube');
  await expect(yt).toHaveCount(1);
  await expect(yt.getByRole('button', { name: 'Play Fourier series, visually' })).toBeVisible();
  await expect(yt.locator('.line')).toHaveText(`youtube.com · ${YT}`);
  await expect(page.locator('.board .k-youtube')).toHaveCount(0);

  // Moved: the board is saved, the card now as an embed.
  await clickEmpty(page);
  await drag(page, middle((await yt.locator('.pic').boundingBox())!), 80, 40);
  await expect.poll(async () => (await storedBoard(page)).items[0].x).not.toBe(0);
  await expect.poll(raw).toContain('"kind":"embed"');
  expect(await raw()).not.toContain('"kind":"youtube"');
  expect(seen).toEqual([]);
});
