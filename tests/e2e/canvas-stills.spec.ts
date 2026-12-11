// Video stills on web cards (docs/canvas.md, Video stills; src/lib/canvas/thumbs.ts):
// a YouTube or Vimeo card fetches the video's picture once (through embed.rs; in
// these tests, window.__thumbnailFetch in the dev stand-in), keeps it in the file
// library, and shows it behind the play button, offline too. Nothing else asks.
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { canvasesSection, newCanvas, storedBoard, viewport } from './canvas-kit';

const YT = 'spUNpyF58BY';
const YT2 = 'jNQXAC9IVRw';
const YT3 = 'dQw4w9WgXcQ';
const maxres = (id: string) => `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`;
const hq = (id: string) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

type Answer = 'big' | 'tiny' | 'missing' | 'offline' | { json: unknown };

/**
 * Answers thumbnail_fetch in the dev stand-in by address (anything not listed: no
 * network), and keeps every address asked in window.__stillsAsked. 'big' is a
 * 1280×720 JPEG, 'tiny' YouTube's 120×90 "no picture" one.
 */
async function stillsSay(page: Page, answers: Record<string, Answer>) {
  await page.evaluate((answers) => {
    const w = window as unknown as { __stillsAsked?: string[]; __thumbnailFetch: (url: string) => Promise<ArrayBuffer> };
    w.__stillsAsked ??= [];
    const jpeg = async (width: number, height: number) => {
      const c = new OffscreenCanvas(width, height);
      const g = c.getContext('2d')!;
      g.fillStyle = width > 200 ? '#3a4a5c' : '#cccccc';
      g.fillRect(0, 0, width, height);
      return (await c.convertToBlob({ type: 'image/jpeg', quality: 0.8 })).arrayBuffer();
    };
    w.__thumbnailFetch = async (url: string) => {
      w.__stillsAsked!.push(url);
      const a = answers[url];
      if (a === 'big') return jpeg(1280, 720);
      if (a === 'tiny') return jpeg(120, 90);
      if (a === 'missing') throw 'status 404';
      if (a && typeof a === 'object') return new TextEncoder().encode(JSON.stringify(a.json)).buffer as ArrayBuffer;
      throw 'offline';
    };
  }, answers);
}
const stillsAsked = (page: Page) => page.evaluate(() => (window as unknown as { __stillsAsked?: string[] }).__stillsAsked ?? []);

/**
 * Requests off this computer (none should happen: the stand-in answers instead).
 * *.localhost is this computer too: the stand-in's address for a library file that
 * isn't there is http://tdfile.localhost/… (the ones that are, blob:).
 */
function watchNetwork(page: Page): string[] {
  const seen: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    const here = ['localhost', '127.0.0.1'].includes(u.hostname) || u.hostname.endsWith('.localhost');
    if (!here && !['data:', 'blob:'].includes(u.protocol)) seen.push(r.url());
  });
  return seen;
}

async function paste(page: Page, text: string, at: { x: number; y: number }) {
  await viewport(page).click({ position: at });
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}

const cardFor = (page: Page, provider: string, nth = 0) => page.locator('.board .k-embed', { has: page.locator(`[data-provider="${provider}"]`) }).nth(nth);
const stillOf = (card: ReturnType<typeof cardFor>) => card.locator('img[data-still]');

/** The still is drawn: decoded, faded in, a real picture. */
async function expectStill(card: ReturnType<typeof cardFor>, width = 1280) {
  await expect(stillOf(card)).toHaveClass(/ready/);
  await expect.poll(() => stillOf(card).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(width);
  await expect(card.locator('.stand-in')).toHaveClass(/on-still/);
}

/** Opens another page, then the canvas again: every card is drawn anew. */
async function drawAgain(page: Page) {
  await page.locator('.sidebar').getByText('Design review', { exact: true }).first().click();
  await expect(page.locator('.board')).toHaveCount(0);
  await canvasesSection(page).locator('[role="treeitem"]').first().click();
  await expect(page.locator('.board .viewport')).toBeVisible();
}

test('a YouTube card fetches its still once, keeps it in Files, and shows it offline', async ({ page }) => {
  const seen = watchNetwork(page);
  await newCanvas(page);
  await stillsSay(page, { [maxres(YT)]: 'big' });
  const box = (await viewport(page).boundingBox())!;
  await paste(page, `https://www.youtube.com/watch?v=${YT}`, { x: box.width / 2, y: box.height / 2 });
  const yt = cardFor(page, 'youtube');
  await expectStill(yt);
  // Behind the play button: the disc and the caption stay, the drawn line gives way.
  await expect(yt.locator('.disc')).toBeVisible();
  await expect(yt.locator('.line')).toBeHidden();
  await expect(yt.locator('.cap')).toContainText('youtube.com');
  expect(await stillsAsked(page)).toEqual([maxres(YT)]);

  // Kept as a library file (sealed and synced like any picture), named after the card.
  const item = (await storedBoard(page)).items.find((i) => i.kind === 'embed')!;
  expect(String(item.src)).toMatch(/^tdfile:\/\/localhost\/[A-Za-z0-9.]+$/);
  const files = await page.evaluate(async () => {
    const { library } = await import('/src/lib/library.svelte.ts' as string);
    return library.files.map((f: { name: string; mime: string }) => `${f.name} ${f.mime}`);
  });
  expect(files).toContain(`youtube.com · ${YT} (thumbnail).jpg image/jpeg`);

  // A second card for the same video uses the same file: nothing more is asked.
  await paste(page, `https://youtu.be/${YT}`, { x: 120, y: 120 });
  await expectStill(cardFor(page, 'youtube', 1));
  expect(await stillsAsked(page)).toEqual([maxres(YT)]);

  // Offline now: drawn again, both cards still show it, from the library.
  await stillsSay(page, {});
  await page.route(/ytimg|vimeocdn|vimeo\.com|youtube/, (route) => route.abort());
  await drawAgain(page);
  await expectStill(cardFor(page, 'youtube', 0));
  await expectStill(cardFor(page, 'youtube', 1));
  expect(await stillsAsked(page)).toEqual([maxres(YT)]);
  expect(seen).toEqual([]);
});

test('no large picture: the smaller one; no picture at all: the drawn stand-in, asked again later', async ({ page }) => {
  await newCanvas(page);
  // The first video has no large picture (YouTube answers with its 120×90 grey one).
  await stillsSay(page, { [maxres(YT)]: 'tiny', [hq(YT)]: 'big', [maxres(YT2)]: 'missing', [hq(YT2)]: 'missing' });
  const box = (await viewport(page).boundingBox())!;
  await paste(page, `https://www.youtube.com/watch?v=${YT}`, { x: box.width / 2 - 260, y: box.height / 2 });
  await expectStill(cardFor(page, 'youtube'));
  expect(await stillsAsked(page)).toEqual([maxres(YT), hq(YT)]);

  // The second has none (removed, or private): it keeps the drawn stand-in, without a still.
  await paste(page, `https://www.youtube.com/watch?v=${YT2}`, { x: box.width / 2 + 260, y: box.height / 2 });
  const gone = cardFor(page, 'youtube', 1);
  await expect.poll(() => stillsAsked(page)).toEqual([maxres(YT), hq(YT), maxres(YT2), hq(YT2)]);
  await expect(gone.locator('.disc')).toBeVisible();
  await expect(gone.locator('.line')).toBeVisible();
  await expect(stillOf(gone)).toHaveCount(0);
  expect((await storedBoard(page)).items.find((i) => String(i.url).includes(YT2))!.src).toBe('');

  // Drawn again soon after: not asked again (no tight loop).
  await drawAgain(page);
  await expect(cardFor(page, 'youtube', 1).locator('.disc')).toBeVisible();
  await page.waitForTimeout(300);
  expect((await stillsAsked(page)).length).toBe(4);

  // Back online with a picture this time: the next time it's drawn, it's asked and shown.
  await stillsSay(page, { [maxres(YT2)]: 'big' });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await drawAgain(page);
  await expectStill(cardFor(page, 'youtube', 1));
  expect((await stillsAsked(page)).slice(4)).toEqual([maxres(YT2)]);
});

test('Vimeo: the still Vimeo names in its oEmbed answer; other cards never ask for one', async ({ page }) => {
  const seen = watchNetwork(page);
  await newCanvas(page);
  const oembed = `https://vimeo.com/api/oembed.json?url=${encodeURIComponent('https://vimeo.com/76979871')}&width=1280`;
  const image = 'https://i.vimeocdn.com/video/452001751-8216e0571c25-d_1280';
  await stillsSay(page, { [oembed]: { json: { type: 'video', thumbnail_url: `${image}?region=us` } }, [image]: 'big' });
  const box = (await viewport(page).boundingBox())!;
  await paste(page, 'https://vimeo.com/76979871', { x: box.width / 2, y: box.height / 2 });
  await expectStill(cardFor(page, 'vimeo'));
  // Only Vimeo's own image host, without the query.
  expect(await stillsAsked(page)).toEqual([oembed, image]);

  // A still named anywhere else is never fetched.
  await stillsSay(page, {});
  await page.evaluate(() => {
    const w = window as unknown as { __stillsAsked: string[]; __thumbnailFetch: (url: string) => Promise<ArrayBuffer> };
    w.__stillsAsked = [];
    w.__thumbnailFetch = async (url: string) => {
      w.__stillsAsked.push(url);
      if (url.includes('oembed')) return new TextEncoder().encode(JSON.stringify({ thumbnail_url: 'https://evil.example/still.jpg' })).buffer as ArrayBuffer;
      throw 'offline';
    };
  });
  await paste(page, 'https://vimeo.com/123456789', { x: 120, y: 120 });
  await expect.poll(() => stillsAsked(page)).toHaveLength(1);
  await page.waitForTimeout(300);
  expect(await stillsAsked(page)).toEqual([`https://vimeo.com/api/oembed.json?url=${encodeURIComponent('https://vimeo.com/123456789')}&width=1280`]);
  await expect(stillOf(cardFor(page, 'vimeo', 1))).toHaveCount(0);

  // Sites that aren't videos, a link and a Loom video (no still source): nothing asked.
  // Zoomed out to 25% first, so each paste lands on empty board.
  await page.evaluate(() => ((window as unknown as { __stillsAsked: string[] }).__stillsAsked = []));
  await viewport(page).click({ position: { x: 40, y: box.height - 40 } });
  for (let n = 0; n < 3; n++) await page.keyboard.press('Minus');
  await page.waitForTimeout(450);
  await paste(page, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC', { x: 100, y: 100 });
  await paste(page, 'https://docs.google.com/document/d/1A2B3C4D5E6F7G8H9I0J1K2L3M4N5O6P7Q8R9S0T1U2V/edit', { x: box.width - 100, y: 120 });
  await paste(page, 'https://example.org/article', { x: box.width - 100, y: box.height - 120 });
  await paste(page, 'http://example.org/plain-link', { x: 140, y: box.height - 120 });
  await paste(page, 'https://www.loom.com/share/0123456789abcdef0123456789abcdef', { x: box.width / 2, y: box.height - 80 });
  await expect(page.locator('.board [data-item]')).toHaveCount(7);
  await page.waitForTimeout(400);
  expect(await stillsAsked(page)).toEqual([]);
  expect(seen).toEqual([]);
});

test('a still whose file is gone is fetched again; another address drops the old video’s still', async ({ page, errors }) => {
  const seen = watchNetwork(page);
  // A library file that isn't there answers at once, as the app's own file protocol does.
  // (Left to the network, the stand-in's address for it tries port 80 on this computer: refused
  // at once on Linux, later on Windows, so when the card asked again depended on the machine.)
  await page.route(/^https?:\/\/tdfile\.localhost\//, (route) => route.fulfill({ status: 404 }));
  await newCanvas(page);
  // Every video here has its answer from the start: a card asks the moment it's drawn.
  await stillsSay(page, { [maxres(YT)]: 'big', [maxres(YT2)]: 'big', [maxres(YT3)]: 'big' });
  const box = (await viewport(page).boundingBox())!;
  await paste(page, `https://www.youtube.com/watch?v=${YT}`, { x: box.width / 2, y: box.height / 2 });
  const yt = cardFor(page, 'youtube');
  await expectStill(yt);
  const first = String((await storedBoard(page)).items[0].src);

  // Edit Link to another video: its own still replaces the old one.
  await yt.locator('.cap').click();
  await page.getByRole('button', { name: 'Edit Link' }).click();
  const field = page.getByRole('textbox', { name: /address/i });
  await field.fill(`https://www.youtube.com/watch?v=${YT2}`);
  await field.press('Enter');
  await expect.poll(async () => String((await storedBoard(page)).items[0].src)).not.toBe(first);
  await expectStill(yt);
  expect(await stillsAsked(page)).toEqual([maxres(YT), maxres(YT2)]);
  const second = String((await storedBoard(page)).items[0].src);

  expect(second).toMatch(/^tdfile:\/\/localhost\//);

  // A card whose still's file is gone for good (deleted from Files on another computer, say):
  // the picture can't load and the library has no such file, so the card fetches it again.
  const gone = 'tdfile://localhost/0123456789abcdef0123456789abcdef.jpg';
  await page.evaluate(
    async ({ gone, url }) => {
      const { store } = await import('/src/lib/store.svelte.ts' as string);
      const { boardOf } = await import('/src/lib/canvas/registry.ts' as string);
      const { makeItem } = await import('/src/lib/canvas/model.ts' as string);
      boardOf(store.currentId)!.add({ items: [makeItem({ kind: 'embed', x: -700, y: 0, width: 480, height: 306, z: 9, url, src: gone })], edges: [] });
    },
    { gone, url: `https://www.youtube.com/watch?v=${YT3}` },
  );
  await page.getByRole('button', { name: 'Zoom to Fit' }).click();
  // (Added, the card gets an id of its own.)
  const planted = async () => (await storedBoard(page)).items.find((i) => String(i.url).includes(YT3))!;
  // Fetched again and kept as another library file: not the gone one, nor none ('', on the way).
  await expect
    .poll(async () => {
      const src = String((await planted()).src);
      return src === gone ? 'the gone file' : src;
    })
    .toMatch(/^tdfile:\/\/localhost\/[A-Za-z0-9.]+$/);
  await expectStill(page.locator(`.board .k-embed[data-item="${String((await planted()).id)}"]`));
  expect(await stillsAsked(page)).toEqual([maxres(YT), maxres(YT2), maxres(YT3)]);
  expect(seen).toEqual([]);
  // The browser's own note about the missing file, and nothing else.
  const others = errors.filter((e) => !e.includes('Failed to load resource'));
  errors.splice(0, errors.length, ...others);
});
