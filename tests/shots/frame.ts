// Turns screenshots (taken at 2×) into the README's pictures, in the browser: scaled down
// with high-quality smoothing so text stays sharp, framed, and encoded as WebP (quality 90)
// with a PNG copy for review.

import type { Browser, Page } from '@playwright/test';

export interface Encoded {
  webp: Buffer;
  png: Buffer;
}

/** A part of a screenshot, in its own pixels. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The feature pictures' frame: rounded corners (transparent outside) and a thin grey line that reads on light and dark pages. */
const CARD = { radius: 24, width: 2, color: 'rgba(128, 128, 136, 0.42)' };

/**
 * `shot` (a PNG), or the part `crop` of it, scaled to `width`×`height`. With `frame`,
 * clipped to rounded corners with a hairline round it.
 */
export async function encode(encoder: Page, shot: Buffer, width: number, height: number, { crop, frame = true }: { crop?: Rect; frame?: boolean } = {}): Promise<Encoded> {
  const out = await encoder.evaluate(
    async ({ data, W, H, crop, frame }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const c = crop ?? { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };
      let src = new OffscreenCanvas(Math.round(c.width), Math.round(c.height));
      src.getContext('2d')!.drawImage(img, c.x, c.y, c.width, c.height, 0, 0, src.width, src.height);
      // Halves first while it is at least twice too big: each step averages 2×2 pixels evenly.
      while (src.width >= W * 2 && src.height >= H * 2) {
        const half = new OffscreenCanvas(Math.round(src.width / 2), Math.round(src.height / 2));
        const hx = half.getContext('2d')!;
        hx.imageSmoothingEnabled = true;
        hx.imageSmoothingQuality = 'high';
        hx.drawImage(src, 0, 0, half.width, half.height);
        src = half;
      }
      const canvas = new OffscreenCanvas(W, H);
      const ctx = canvas.getContext('2d')!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (frame) {
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(0, 0, W, H, frame.radius);
        ctx.clip();
      }
      ctx.drawImage(src, 0, 0, W, H);
      if (frame) {
        ctx.restore();
        const inset = frame.width / 2;
        ctx.beginPath();
        ctx.roundRect(inset, inset, W - frame.width, H - frame.width, frame.radius - inset);
        ctx.lineWidth = frame.width;
        ctx.strokeStyle = frame.color;
        ctx.stroke();
      }
      const b64 = async (type: string, quality?: number) => {
        const bytes = new Uint8Array(await (await canvas.convertToBlob({ type, quality })).arrayBuffer());
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(s);
      };
      return { webp: await b64('image/webp', 0.9), png: await b64('image/png') };
    },
    { data: shot.toString('base64'), W: width, H: height, crop: crop ?? null, frame: frame ? CARD : null },
  );
  return { webp: Buffer.from(out.webp, 'base64'), png: Buffer.from(out.png, 'base64') };
}

/** macOS's window buttons, drawn where the Mac app leaves room for them (tauri.macos.conf.json: x 16, y 18; 12px buttons, 20px apart). */
function lights(scale: number): string {
  const d = 12 * scale;
  const colors = [
    ['#ff5f57', '#e0443e'],
    ['#febc2e', '#dea123'],
    ['#28c840', '#1aab29'],
  ];
  return `<span class="lights" style="left:${16 * scale}px;top:${18 * scale}px;gap:${8 * scale}px">${colors
    .map(([fill, ring]) => `<i style="width:${d}px;height:${d}px;background:${fill};box-shadow:inset 0 0 0 ${0.5 * scale}px ${ring}"></i>`)
    .join('')}</span>`;
}

/**
 * The hero: two whole app windows on a transparent ground, each shot at `size` CSS pixels
 * (2×) and shown 960 wide. The dark one stands in front on the left; the light one is behind
 * on the right and higher, placed so the dark window covers only the empty margin left of its
 * words (`lightText`: where they start, in CSS pixels from its left edge). Every outer edge of
 * both windows shows.
 */
export async function hero(browser: Browser, encoder: Page, dark: Buffer, light: Buffer, size: { width: number; height: number }, lightText: number): Promise<Encoded> {
  const shown = 960;
  const scale = shown / size.width;
  const tall = Math.round(size.height * scale);
  /** Ground round the windows, enough for their shadows. */
  const edge = 40;
  const front = { left: edge, top: edge + Math.round(tall * 0.3) };
  // 72px between the dark window's right edge and the light window's words.
  const back = { left: Math.max(edge, Math.round(front.left + shown + 72 - lightText * scale)), top: edge };
  const W = back.left + shown + edge;
  const H = front.top + tall + 64;
  const win = (cls: string, png: Buffer, left: number, top: number) =>
    `<div class="win ${cls}" style="left:${left}px;top:${top}px;width:${shown}px;height:${tall}px"><img src="data:image/png;base64,${png.toString('base64')}">${lights(scale)}</div>`;
  const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.setContent(`<!doctype html>
    <style>
      html, body { margin: 0; background: transparent; }
      body { width: ${W}px; height: ${H}px; position: relative; overflow: hidden; }
      .win { position: absolute; border-radius: 10px; overflow: hidden;
        box-shadow: 0 0 0 0.5px rgba(0, 0, 0, 0.26), 0 20px 44px -12px rgba(0, 0, 0, 0.34), 0 6px 14px -6px rgba(0, 0, 0, 0.16); }
      .win img { display: block; width: 100%; height: 100%; }
      .win.dark::after { content: ''; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 0.5px rgba(255, 255, 255, 0.16); }
      .lights { position: absolute; display: flex; }
      .lights i { display: block; border-radius: 50%; }
    </style>
    ${win('light', light, back.left, back.top)}
    ${win('dark', dark, front.left, front.top)}`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const shot = await page.screenshot({ omitBackground: true });
  await context.close();
  return encode(encoder, shot, W, H, { frame: false });
}
