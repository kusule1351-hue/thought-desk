// Videos on a canvas (docs/canvas.md): files from the computer play in their
// card; YouTube addresses become an embed card (canvas-embed.spec.ts has the
// rest) that asks nothing of YouTube until it's clicked, then plays from
// youtube-nocookie.com. Every request to YouTube's hosts is answered here, so
// the tests stay offline.
import fs from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect, open, MOD } from './fixtures';
import { camera, enableCanvas, items, newCanvas, storedBoard, tool, untilTyping, viewport } from './canvas-kit';

/** A 1.2-second, 160×90 MP4 (VP9), 2 KB, recorded in Chromium. */
const TINY_MP4 = fs.readFileSync(new URL('./media/tiny.mp4', import.meta.url));
const ID = 'dQw4w9WgXcQ';

const YOUTUBE_HOSTS = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|ytimg\.com|googlevideo\.com|ggpht\.com|doubleclick\.net|googleapis\.com|gstatic\.com)$/;

/** Every request the page (and its frames) makes to YouTube's hosts, each answered with a stub player. */
async function watchYouTube(page: Page): Promise<string[]> {
  const seen: string[] = [];
  page.on('request', (r) => {
    try {
      if (YOUTUBE_HOSTS.test(new URL(r.url()).hostname)) seen.push(r.url());
    } catch {
      /* not a URL with a host */
    }
  });
  await page.route(
    (url) => YOUTUBE_HOSTS.test(url.hostname),
    (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Player</title><p id="stub">stub player</p>' }),
  );
  return seen;
}

/** The page point for a world point, with the board's camera now. */
async function screenOf(page: Page, wx: number, wy: number) {
  const box = (await viewport(page).boundingBox())!;
  const c = await camera(page);
  return { x: box.x + c.x + wx * c.z, y: box.y + c.y + wy * c.z };
}

/** Clicks an empty corner of the board (top right), which lets go of the selection. */
async function clickEmpty(page: Page) {
  const box = (await viewport(page).boundingBox())!;
  await viewport(page).click({ position: { x: box.width - 30, y: 30 } });
}

/**
 * The board always draws the card that has the keyboard (and what's selected):
 * a sticky note far from the videos takes it, and the selection is let go,
 * so scrolling away can stop drawing the videos.
 */
async function focusElsewhere(page: Page) {
  await tool(page, 'sticky').click();
  const p = await screenOf(page, -380, -300);
  await page.mouse.click(p.x, p.y);
  await untilTyping(page);
  await page.keyboard.type('elsewhere');
  await page.keyboard.press('Escape');
  await clickEmpty(page);
}

/** Where the board keeps the (first) item of a kind now. */
async function posOf(page: Page, kind: string) {
  const i = (await storedBoard(page)).items.find((x) => x.kind === kind)!;
  return { x: Number(i.x), y: Number(i.y) };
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

/** How the players on the board take the pointer (`pointer-events` of each video and frame). */
const players = (page: Page) => page.evaluate(() => [...document.querySelectorAll('.board video, .board iframe')].map((el) => getComputedStyle(el).pointerEvents));

const middle = (b: { x: number; y: number; width: number; height: number }) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });

async function pageMenu(page: Page, name: string) {
  await page.locator('.main-pane .pane-nav [data-tip="More"]').click();
  await page.getByRole('menuitem', { name }).click();
}

async function addVideoFile(page: Page, name = 'tiny clip.mp4') {
  const chooser = page.waitForEvent('filechooser');
  await tool(page, 'video').click();
  await page.getByRole('menuitem', { name: 'Video File…' }).click();
  const fc = await chooser;
  expect(fc.isMultiple()).toBe(true);
  expect(await fc.element().getAttribute('accept')).toContain('video/mp4');
  await fc.setFiles({ name, mimeType: 'video/mp4', buffer: TINY_MP4 });
}

async function addYouTube(page: Page, address: string) {
  await tool(page, 'video').click();
  await page.getByRole('menuitem', { name: 'Video Link…' }).click();
  await page.getByRole('textbox', { name: 'YouTube, Vimeo or Loom address' }).fill(address);
  await page.getByRole('button', { name: 'Add Video' }).click();
}

test.describe('video files', () => {
  test('picked with the Video tool (M), it plays in its card, keeps its shape, and moves by its body, caption or edges', async ({ page }) => {
    await newCanvas(page);
    await expect(tool(page, 'video')).toHaveAttribute('data-tip-key', 'M');
    await expect(tool(page, 'video')).toHaveAttribute('aria-haspopup', 'menu');

    await test.step('the key opens the same menu', async () => {
      await viewport(page).click({ position: { x: 30, y: 30 } });
      await page.keyboard.press('m');
      await expect(page.getByRole('menuitem', { name: 'Video File…' })).toBeVisible();
      await expect(page.getByRole('menuitem', { name: 'Video Link…' })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
    });

    await addVideoFile(page);
    const card = page.locator('.board .k-video');
    const video = card.locator('video');

    await test.step('a player with its own controls, reading only the start of the file', async () => {
      await expect(card).toHaveCount(1);
      await expect(video).toHaveAttribute('controls', '');
      await expect(video).toHaveAttribute('preload', 'metadata');
      await expect(video).toHaveAttribute('src', /#t=0\.1$/);
      await expect(card.locator('.cap')).toHaveText('tiny clip');
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.readyState)).toBeGreaterThanOrEqual(1);
      expect(await video.evaluate((v: HTMLVideoElement) => [v.videoWidth, v.videoHeight])).toEqual([160, 90]);
      await expect(card.locator('.cant')).toHaveCount(0);
    });

    let start: Record<string, unknown>;
    await test.step('stored like a picture: a library file, the card the video’s shape', async () => {
      const stored = await storedBoard(page);
      start = stored.items.find((i) => i.kind === 'video')!;
      expect(String(start.src)).toMatch(/^tdfile:\/\/localhost\/[a-z0-9]+\.mp4$/);
      // 160×90 grows to a 320px long edge, plus the 36px caption row.
      expect([start.width, start.height]).toEqual([320, 180 + 36]);
      expect(start.title).toBe('tiny clip');
    });

    await test.step('not selected, the player is covered: a press anywhere on it picks the card up and moves it', async () => {
      await clickEmpty(page);
      await expect(card).not.toHaveClass(/selected/);
      await expect(card.locator('[data-cover]')).toHaveCount(1);
      const before = await posOf(page, 'video');
      let during: string[] = [];
      await drag(page, middle((await video.boundingBox())!), 120, 60, async () => {
        during = await players(page);
      });
      // While it moves, no player takes the pointer.
      expect(during).toEqual(['none']);
      const now = await posOf(page, 'video');
      expect(now.x).toBeGreaterThan(before.x + 60);
      expect(now.y).toBeGreaterThan(before.y + 20);
      await expect(card).toHaveClass(/selected/);
      expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
      expect(await players(page)).toEqual(['auto']);
    });

    await test.step('the first click on it only selects it; then its controls are free', async () => {
      await clickEmpty(page);
      const box = (await video.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
      await expect(card).toHaveClass(/selected/);
      expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
      // Paused and selected: the cover stops above the player's control bar.
      await expect(card.locator('[data-cover]')).toHaveClass(/leaves-controls/);
    });

    await test.step('selected, a click on the player’s Play plays it, a click on the bar seeks, and the card stays put', async () => {
      await video.evaluate((v: HTMLVideoElement) => (v.loop = true));
      const before = await posOf(page, 'video');
      const box = (await video.boundingBox())!;
      // Chromium's control bar: Play at its left, 48px up; the timeline 21px up, inset 16px.
      await page.mouse.click(box.x + 24, box.y + box.height - 48);
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused)).toBe(true);
      expect(await posOf(page, 'video')).toEqual(before);
      // Playing and selected: nothing covers the player.
      await expect(card.locator('[data-cover]')).toHaveCount(0);
      await page.mouse.click(box.x + 24, box.y + box.height - 48);
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
      await page.mouse.click(box.x + 16 + (box.width - 32) * 0.75, box.y + box.height - 21);
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(0.6);
      expect(await posOf(page, 'video')).toEqual(before);
      await expect(card).toHaveClass(/selected/);
    });

    await test.step('playing, the caption row (its grip showing) and the rims along the player move it', async () => {
      await video.evaluate((v: HTMLVideoElement) => v.play());
      await expect(card.locator('[data-cover]')).toHaveCount(0);
      await expect(card.locator('.grip')).toHaveCSS('opacity', '1');
      let before = await posOf(page, 'video');
      const cap = (await card.locator('.cap').boundingBox())!;
      await drag(page, { x: cap.x + 40, y: cap.y + cap.height / 2 }, 100, 50);
      let now = await posOf(page, 'video');
      expect(now.x).toBeGreaterThan(before.x + 50);
      expect(now.y).toBeGreaterThan(before.y + 20);
      before = now;
      // Along the top edge of the player (clear of the selection's handles), and over it on the way.
      const top = (await card.locator('.rim.top').boundingBox())!;
      await drag(page, { x: top.x + top.width / 4, y: top.y + top.height / 2 }, -100, 60);
      now = await posOf(page, 'video');
      expect(now.x).toBeLessThan(before.x - 50);
      expect(now.y).toBeGreaterThan(before.y + 20);
      before = now;
      const left = (await card.locator('.rim.left').boundingBox())!;
      await drag(page, { x: left.x + left.width / 2, y: left.y + left.height / 4 }, 0, -50);
      now = await posOf(page, 'video');
      expect(now.y).toBeLessThan(before.y - 20);
      expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);
      await video.evaluate((v: HTMLVideoElement) => {
        v.pause();
        v.loop = false;
      });
    });

    await test.step('resizing keeps the video’s shape, even sideways', async () => {
      await card.locator('.cap').click();
      const handle = page.locator('.board [data-handle="e"]');
      const h = (await handle.boundingBox())!;
      await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
      await page.mouse.down();
      await page.mouse.move(h.x + h.width / 2 + 160, h.y + h.height / 2, { steps: 8 });
      await page.mouse.up();
      const now = (await storedBoard(page)).items.find((i) => i.kind === 'video')!;
      expect(Number(now.width)).toBeGreaterThan(400);
      expect(Math.abs((Number(now.height) - 36) / Number(now.width) - 90 / 160)).toBeLessThan(0.01);
    });

    await test.step('Enter plays and pauses it; Escape on the player hands the keys back to the card', async () => {
      await card.locator('.cap').click();
      // The caption drag and clicks above can add up to a double-click, which plays it too.
      await video.evaluate((v: HTMLVideoElement) => v.pause());
      await expect(card).toBeFocused();
      await page.keyboard.press('Enter');
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => !v.paused || v.ended)).toBe(true);
      await video.evaluate((v: HTMLVideoElement) => (v.loop = true));
      await page.keyboard.press('Enter');
      await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
      await video.focus();
      await page.keyboard.press('Escape');
      await expect(card).toBeFocused();
    });

    await test.step('scrolled far out of sight, its player lets go of the file', async () => {
      // Kept, so the old element can be checked after the card stops being drawn.
      await video.evaluate((v) => ((window as unknown as { __oldVideo: HTMLVideoElement }).__oldVideo = v));
      await focusElsewhere(page);
      for (let n = 0; n < 6; n++) await page.mouse.wheel(0, 2000);
      await expect(card).toHaveCount(0);
      const old = await page.evaluate(() => {
        const v = (window as unknown as { __oldVideo: HTMLVideoElement }).__oldVideo;
        return { connected: v.isConnected, paused: v.paused, src: v.getAttribute('src') };
      });
      expect(old).toEqual({ connected: false, paused: true, src: null });
    });
  });

  test('a file too big for the library is refused with a clear message; other files are said no to', async ({ page }) => {
    await newCanvas(page);
    const drop = (name: string, type: string, size?: number) =>
      page.evaluate(
        ([name, type, size]) => {
          // The library reads a file's size: this one claims 251 MB without holding it.
          const real = Object.getOwnPropertyDescriptor(Blob.prototype, 'size')!;
          if (size)
            Object.defineProperty(Blob.prototype, 'size', {
              configurable: true,
              get(this: Blob) {
                return this instanceof File && this.name === name ? size : real.get!.call(this);
              },
            });
          const vp = document.querySelector('.board .viewport')!;
          const dt = new DataTransfer();
          dt.items.add(new File([new Uint8Array(32)], name, { type }));
          const r = vp.getBoundingClientRect();
          vp.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }));
          return new Promise<void>((resolve) =>
            setTimeout(() => {
              if (size) Object.defineProperty(Blob.prototype, 'size', real);
              resolve();
            }, 500),
          );
        },
        [name, type, size ?? 0] as const,
      );

    await drop('lecture.mp4', 'video/mp4', 251 * 1024 * 1024);
    await expect(page.locator('.toast', { hasText: '“lecture.mp4” is larger than 250 MB' })).toBeVisible();
    await expect(items(page)).toHaveCount(0);

    await drop('notes.zip', 'application/zip');
    await expect(page.locator('.toast', { hasText: 'Only pictures and videos can be added here.' })).toBeVisible();
    await expect(items(page)).toHaveCount(0);
  });
});

test.describe('YouTube', () => {
  test('an address becomes a still card that asks nothing of YouTube until it’s clicked', async ({ page }) => {
    const requests = await watchYouTube(page);
    await newCanvas(page);
    const card = page.locator('.board .k-embed');

    await test.step('pasted: a still stand-in, nothing fetched', async () => {
      // The board takes the keyboard (and the paste lands where the pointer is: the middle).
      const box = (await viewport(page).boundingBox())!;
      await viewport(page).click({ position: { x: box.width / 2, y: box.height / 2 } });
      await page.evaluate((text) => {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }, `https://youtu.be/${ID}?si=shared`);
      await expect(card).toHaveCount(1);
      await expect(card.getByRole('button', { name: 'Play YouTube' })).toBeVisible();
      await expect(card).toContainText(`youtube.com · ${ID}`);
      await expect(card.locator('iframe, img')).toHaveCount(0);
      const stored = (await storedBoard(page)).items.find((i) => i.kind === 'embed')!;
      expect(stored).toMatchObject({ url: `https://www.youtube.com/watch?v=${ID}`, width: 480, height: 270 + 36 });
      await page.waitForTimeout(600);
      expect(requests).toEqual([]);
    });

    await test.step('a still: a press anywhere on it moves it, selected or not, and the first click only selects it', async () => {
      await clickEmpty(page);
      await expect(card).not.toHaveClass(/selected/);
      let before = await posOf(page, 'embed');
      await drag(page, middle((await card.locator('.pic').boundingBox())!), 120, 60);
      let now = await posOf(page, 'embed');
      expect(now.x).toBeGreaterThan(before.x + 60);
      expect(now.y).toBeGreaterThan(before.y + 20);
      await expect(card).toHaveClass(/selected/);
      // Selected, a drag from the still moves it too, rather than starting the player.
      before = now;
      await drag(page, middle((await card.locator('.pic').boundingBox())!), -80, 40);
      now = await posOf(page, 'embed');
      expect(now.x).toBeLessThan(before.x - 40);
      expect(now.y).toBeGreaterThan(before.y + 20);
      await clickEmpty(page);
      await card.locator('.pic').click();
      await expect(card).toHaveClass(/selected/);
      await expect(card.locator('iframe')).toHaveCount(0);
      expect(requests).toEqual([]);
    });

    await test.step('clicked once selected: the player, from youtube-nocookie.com only', async () => {
      await card.locator('.pic').click();
      const frame = card.locator('iframe');
      await expect(frame).toHaveAttribute('src', `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1&rel=0&playsinline=1`);
      await expect(frame).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-forms allow-presentation');
      await expect(frame).toHaveAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
      await expect(page.frameLocator('.board .k-embed iframe').locator('#stub')).toHaveText('stub player');
      expect(requests.length).toBeGreaterThan(0);
      expect(requests.every((u) => new URL(u).hostname === 'www.youtube-nocookie.com')).toBe(true);
    });

    await test.step('playing: a selected card’s player takes clicks; the caption and rims move it, and any press once it’s let go', async () => {
      const frame = card.locator('iframe');
      await expect(card.locator('[data-cover]')).toHaveCount(0);
      const f = middle((await frame.boundingBox())!);
      expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.tagName, [f.x, f.y] as const)).toBe('IFRAME');
      expect(await players(page)).toEqual(['auto']);

      let before = await posOf(page, 'embed');
      const cap = (await card.locator('.cap').boundingBox())!;
      let during: string[] = [];
      await drag(page, { x: cap.x + 40, y: cap.y + cap.height / 2 }, 100, 50, async () => {
        during = await players(page);
      });
      expect(during).toEqual(['none']);
      let now = await posOf(page, 'embed');
      expect(now.x).toBeGreaterThan(before.x + 50);
      expect(now.y).toBeGreaterThan(before.y + 20);
      before = now;
      // From the top edge, down across the player.
      const top = (await card.locator('.rim.top').boundingBox())!;
      await drag(page, { x: top.x + top.width / 4, y: top.y + top.height / 2 }, -100, 80);
      now = await posOf(page, 'embed');
      expect(now.x).toBeLessThan(before.x - 50);
      expect(now.y).toBeGreaterThan(before.y + 40);
      await expect(frame).toHaveCount(1);

      // Let go, the player is covered again: a press anywhere moves the card, and it keeps playing.
      await clickEmpty(page);
      await expect(card.locator('[data-cover]')).toHaveCount(1);
      before = await posOf(page, 'embed');
      await drag(page, middle((await frame.boundingBox())!), 90, -40);
      now = await posOf(page, 'embed');
      expect(now.x).toBeGreaterThan(before.x + 45);
      expect(now.y).toBeLessThan(before.y - 20);
      await expect(frame).toHaveCount(1);
      expect(requests.every((u) => new URL(u).hostname === 'www.youtube-nocookie.com')).toBe(true);
    });

    await test.step('scrolled far out of sight, the player goes; back in view it waits for a click again', async () => {
      await focusElsewhere(page);
      for (let n = 0; n < 6; n++) await page.mouse.wheel(0, 2000);
      await expect(card).toHaveCount(0);
      for (let n = 0; n < 6; n++) await page.mouse.wheel(0, -2000);
      await expect(card).toHaveCount(1);
      await expect(card.locator('iframe')).toHaveCount(0);
      await expect(card.getByRole('button', { name: 'Play YouTube' })).toBeVisible();
    });
  });

  test('the Video tool takes a YouTube address (a Short stands upright); anything else is refused', async ({ page }) => {
    const requests = await watchYouTube(page);
    await newCanvas(page);

    await tool(page, 'video').click();
    await page.getByRole('menuitem', { name: 'Video Link…' }).click();
    const field = page.getByRole('textbox', { name: 'YouTube, Vimeo or Loom address' });
    await field.fill('https://example.com/watch?v=dQw4w9WgXcQ');
    await expect(page.getByText('That isn’t a YouTube, Vimeo or Loom video’s address.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add Video' })).toBeDisabled();
    // Escape closes the box, even while the menu that opened it is still fading out.
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Video Link' })).toHaveCount(0);
    await expect(page.getByRole('menu')).toHaveCount(0);

    await addYouTube(page, `youtube.com/shorts/${ID}`);
    const card = page.locator('.board .k-embed');
    await expect(card).toHaveCount(1);
    const stored = (await storedBoard(page)).items.find((i) => i.kind === 'embed')!;
    expect(stored.url).toBe(`https://www.youtube.com/shorts/${ID}`);
    expect(Number(stored.height) - 36).toBeGreaterThan(Number(stored.width));

    // The Link tool makes a plain link card, even for a video; Show as Embed plays it in the card.
    await tool(page, 'link').click();
    await page.getByRole('textbox', { name: 'Web address' }).fill(`https://www.youtube.com/watch?v=${ID}&t=42`);
    await page.getByRole('button', { name: 'Add Link' }).click();
    const link = page.locator('.board .k-link');
    await expect(link).toHaveCount(1);
    await expect(card).toHaveCount(1);
    await link.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Show as Embed' }).click();
    await expect(link).toHaveCount(0);
    await expect(card).toHaveCount(2);

    // Exports draw both as still cards, and fetch nothing to do it.
    await pageMenu(page, 'Export as PNG');
    await expect.poll(() => page.evaluate(() => (window as any).__lastExport?.ext)).toBe('png');
    expect(requests).toEqual([]);
  });

  test('only real YouTube video addresses count', async ({ page }) => {
    await enableCanvas(page);
    await open(page);
    const ids = await page.evaluate(async (id) => {
      const { youtubeId } = await import('/src/lib/canvas/video.ts' as string);
      const yes = [
        `https://www.youtube.com/watch?v=${id}`,
        `youtube.com/watch?v=${id}&t=10s`,
        `https://m.youtube.com/watch?feature=share&v=${id}`,
        `https://youtu.be/${id}?si=x`,
        `https://www.youtube.com/shorts/${id}`,
        `https://www.youtube.com/embed/${id}`,
        `https://www.youtube-nocookie.com/embed/${id}`,
      ];
      const no = [
        `https://www.youtube.com/watch?v=${id.slice(1)}`,
        `https://www.youtube.com/watch?v=${id}Q`,
        'https://www.youtube.com/watch?v=dQw4w9WgX"Q',
        'https://www.youtube.com/watch?v=dQw4w9W%3Cb%3E',
        `https://evil.example/watch?v=${id}`,
        `https://youtube.com.evil.example/watch?v=${id}`,
        `javascript:alert(1)//youtu.be/${id}`,
        `https://user@youtu.be/${id}`,
        `https://youtu.be:8443/${id}`,
        `https://youtu.be/${id}/more`,
        'https://www.youtube.com/channel/UCabcdefghijk',
        `https://www.youtube.com/playlist?list=${id}`,
        `ftp://youtu.be/${id}`,
      ];
      return { yes: yes.map(youtubeId), no: no.map(youtubeId) };
    }, ID);
    expect(ids.yes).toEqual(Array(7).fill(ID));
    expect(ids.no).toEqual(Array(13).fill(''));
  });
});

test('JSON Canvas: a video file is a file node, a YouTube embed a link node; ours come back as they were', async ({ page }) => {
  await enableCanvas(page);
  await open(page);
  const r = await page.evaluate(async (id) => {
    const { toJsonCanvas, fromJsonCanvas } = await import('/src/lib/canvas/jsoncanvas.ts' as string);
    const { helpers } = await import('/src/lib/canvas/io.ts' as string);
    const { makeItem } = await import('/src/lib/canvas/model.ts' as string);
    const items = [
      makeItem({ kind: 'video', x: 0, y: 0, width: 320, height: 216, z: 1, src: 'tdfile://localhost/abc123.mp4', title: 'Clip' }),
      makeItem({ kind: 'embed', x: 400, y: 0, width: 480, height: 306, z: 2, url: `https://www.youtube.com/watch?v=${id}`, title: 'Talk' }),
    ];
    const out = toJsonCanvas({ items, edges: [] }, helpers());
    const back = fromJsonCanvas(JSON.parse(JSON.stringify(out)), helpers());
    const foreign = fromJsonCanvas(
      {
        nodes: [
          { id: 'a', type: 'link', x: 0, y: 0, width: 400, height: 300, url: `https://youtu.be/${id}` },
          { id: 'b', type: 'file', x: 0, y: 400, width: 400, height: 300, file: 'media/clip.mp4' },
          { id: 'c', type: 'link', x: 500, y: 0, width: 400, height: 300, url: 'https://www.youtube.com/watch?v=nope' },
        ],
      },
      helpers(),
    );
    // A file made to look like ours can't point a video card outside the library, or make an
    // embed of an address no card may show (an ordinary https page is like one pasted: it
    // loads only when clicked, after asking the site).
    const crafted = fromJsonCanvas(
      {
        nodes: [
          { id: 'v', type: 'file', x: 0, y: 0, width: 320, height: 216, file: 'x.mp4', thoughtdesk: { kind: 'video', src: 'https://evil.example/x.mp4' } },
          { id: 'y', type: 'link', x: 400, y: 0, width: 480, height: 306, url: 'https://evil.example/', thoughtdesk: { kind: 'youtube' } },
          { id: 'j', type: 'link', x: 400, y: 400, width: 480, height: 306, url: 'javascript:alert(1)', thoughtdesk: { kind: 'embed' } },
          { id: 'l', type: 'link', x: 400, y: 800, width: 480, height: 306, url: 'https://localhost:1420/', thoughtdesk: { kind: 'embed' } },
        ],
      },
      helpers(),
    );
    return { out, items, back, foreign, crafted };
  }, ID);

  expect(r.out.nodes.map((n: { type: string; file?: string; url?: string }) => [n.type, n.file ?? n.url])).toEqual([
    ['file', 'attachments/abc123.mp4'],
    ['link', `https://www.youtube.com/watch?v=${ID}`],
  ]);
  expect(r.out.nodes[0].thoughtdesk).toMatchObject({ kind: 'video', src: 'tdfile://localhost/abc123.mp4', title: 'Clip' });
  expect(r.out.nodes[1].thoughtdesk).toMatchObject({ kind: 'embed', title: 'Talk' });
  expect([...r.back.items].sort((a, b) => a.z - b.z)).toEqual(r.items);

  const byId = (b: { items: { id: string }[] }, id: string) => b.items.find((i) => i.id === id) as Record<string, unknown>;
  // Another app's link node stays a link card, even a video's (Show as Embed is one click away).
  expect(byId(r.foreign, 'a')).toMatchObject({ kind: 'link', url: `https://youtu.be/${ID}`, height: 72 });
  expect(JSON.stringify(byId(r.foreign, 'b').content)).toContain('🎬 clip.mp4');
  expect(byId(r.foreign, 'c')).toMatchObject({ kind: 'link', url: 'https://www.youtube.com/watch?v=nope' });
  expect(byId(r.crafted, 'v')).toMatchObject({ kind: 'video', src: '' });
  expect(byId(r.crafted, 'y')).toMatchObject({ kind: 'embed', url: 'https://evil.example/' });
  expect(byId(r.crafted, 'j')).toMatchObject({ kind: 'link', url: 'javascript:alert(1)' });
  expect(byId(r.crafted, 'l')).toMatchObject({ kind: 'link', url: 'https://localhost:1420/' });
});

test('the shortcuts list has the Video and Embed keys with the canvas tools', async ({ page }) => {
  await newCanvas(page);
  await page.keyboard.press(`${MOD}+Slash`);
  const help = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  const canvasKeys = help.locator('.row .what');
  await expect(canvasKeys.filter({ hasText: /^Video$/ })).toHaveCount(1);
  await expect(canvasKeys.filter({ hasText: /^Embed$/ })).toHaveCount(1);
});
