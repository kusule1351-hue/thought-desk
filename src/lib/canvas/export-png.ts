/**
 * A canvas (or its selection) as a PNG, drawn from the model with Canvas2D in
 * the board's own colours (the current theme), at twice the size for sharp
 * text, capped so a huge board still fits in memory. Nothing is screenshotted:
 * items far off screen (culled from the DOM) are drawn like the rest.
 * Pictures are re-encoded first (export-images.ts), so the canvas stays clean
 * and can be saved.
 */
import { normalizeFileUrl } from '../api';
import { iconMarkup } from '../components/Icon.svelte';
import { exportImage } from '../export-images';
import { stickyColor } from './colors';
import { arrowHead, bounds, CAPTION, curve, curveBounds, hostOf, midpoint, plainText, type Board, type Edge, type Item, type Json, type Rect } from './model';
import { embedFor, type Embed } from './providers';
import { isStill, stillKey } from './thumbs';

export interface PngText {
  /** A page's or database's title. */
  titleOf: (id: string) => string;
  /** A page preview's first lines. */
  excerptOf: (id: string) => Promise<string[]>;
  /** "Edited yesterday", for a page preview's foot. */
  editedOf: (id: string) => string;
  /** The word for a database (a database link card's second line). */
  database: string;
  /** A gone page's note. */
  missing: string;
  /** An embed card's caption when it has no title and its address can't be read. */
  embed: string;
}

const PAD = 32;
const MAX_SIDE = 8192;
const MAX_PIXELS = 36_000_000;

/** CSS colours read from the theme, through a hidden probe (so var() and color-mix are resolved). */
function palette(host: Element) {
  const probe = document.createElement('div');
  probe.style.display = 'none';
  host.appendChild(probe);
  const read = (value: string, sticky?: string) => {
    if (sticky) probe.setAttribute('data-sticky', sticky);
    else probe.removeAttribute('data-sticky');
    probe.style.color = value;
    return getComputedStyle(probe).color;
  };
  const css = getComputedStyle(host);
  const colors = {
    bg: read('var(--canvas-bg)'),
    card: read('var(--bg-elevated)'),
    sidebar: read('var(--bg-sidebar)'),
    grouped: read('var(--bg-grouped)'),
    text: read('var(--text)'),
    text2: read('var(--text-2)'),
    text3: read('var(--text-3)'),
    text4: read('var(--text-4)'),
    fill: read('var(--fill)'),
    hairline: read('var(--hairline)'),
    sticky: Object.fromEntries(['sand', 'sage', 'sky', 'lilac', 'blush', 'stone'].map((k) => [k, { fill: read('var(--st-fill)', k), text: read('var(--st-text)', k) }])),
    font: css.getPropertyValue('--font-ui').trim() || 'system-ui, sans-serif',
    dark: document.documentElement.dataset.theme === 'dark',
  };
  probe.remove();
  return colors;
}
type Palette = ReturnType<typeof palette>;

/** Draws an icon (Icon.svelte's paths) in a colour; the play button's the same one the card shows. */
function iconImage(name: string, color: string, size: number, stroke = 1.8, filled = false): Promise<HTMLImageElement | null> {
  const svg = iconMarkup(name, size, stroke, filled).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replace(/currentColor/g, color);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

async function picture(src: string): Promise<ImageBitmap | null> {
  const png = await exportImage(normalizeFileUrl(src));
  if (!png) return null;
  try {
    return await createImageBitmap(new Blob([png.bytes as BlobPart], { type: 'image/png' }));
  } catch {
    return null;
  }
}

/** Lines of `text` that fit `width` at the current font. */
function wrap(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/(\s+)/);
    let line = '';
    for (const w of words) {
      const next = line + w;
      if (ctx.measureText(next).width <= width || !line.trim()) line = next;
      else {
        out.push(line.trimEnd());
        line = w.trimStart();
      }
      // A single word longer than the line: cut it.
      while (ctx.measureText(line).width > width && line.length > 1) {
        let cut = line.length - 1;
        while (cut > 1 && ctx.measureText(line.slice(0, cut)).width > width) cut--;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

interface Style {
  size: number;
  line: number;
  weight: number;
  color: string;
  gap: number;
}

/** Rich text blocks, a block at a time; stops at `bottom`. Returns where it ended. */
function drawBlocks(ctx: CanvasRenderingContext2D, blocks: Json[], x: number, y: number, width: number, bottom: number, style: (b: Json, n: number) => Style, font: string, align: 'left' | 'center' = 'left'): number {
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = align;
  const ax = align === 'center' ? x + width / 2 : x;
  for (const [n, b] of blocks.entries()) {
    const s = style(b, n);
    ctx.font = `${s.weight} ${s.size}px ${font}`;
    ctx.fillStyle = s.color;
    const list = b.type === 'bulletList' || b.type === 'orderedList' || b.type === 'taskList';
    const items = list ? (b.content ?? []) : [b];
    for (const [k, it] of items.entries()) {
      const prefix = !list ? '' : b.type === 'orderedList' ? `${k + 1}. ` : b.type === 'taskList' ? (it.attrs?.checked ? '☑ ' : '☐ ') : '• ';
      for (const line of wrap(ctx, prefix + plainText([it]), width)) {
        if (y + s.line > bottom + 1) return y;
        ctx.fillText(line, ax, y + s.size + (s.line - s.size) / 2 - 2);
        y += s.line;
      }
    }
    y += s.gap;
  }
  return y;
}

function shadow(ctx: CanvasRenderingContext2D, p: Palette, on: boolean) {
  ctx.shadowColor = on ? (p.dark ? 'rgba(0,0,0,0.5)' : 'rgba(0,0,0,0.1)') : 'transparent';
  ctx.shadowBlur = on ? 14 : 0;
  ctx.shadowOffsetY = on ? 4 : 0;
}

/** The board's PNG. `only`: just these items (and the connectors between them). */
export async function renderPng(board: Board, host: Element, text: PngText, only?: Set<string>): Promise<Uint8Array> {
  const items = [...(only ? board.items.filter((i) => only.has(i.id)) : board.items)].sort((a, b) => a.z - b.z);
  const ids = new Set(items.map((i) => i.id));
  const byId = new Map(items.map((i) => [i.id, i]));
  const edges = board.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode));
  const curves = edges.map((e) => ({ e, c: curve(byId.get(e.fromNode)!, byId.get(e.toNode)!, e.fromSide, e.toSide) }));
  const box: Rect = bounds([...items, ...curves.map((x) => curveBounds(x.c))]) ?? { x: 0, y: 0, width: 320, height: 200 };
  const w = box.width + PAD * 2;
  const h = box.height + PAD * 2;
  const scale = Math.max(0.1, Math.min(2, MAX_SIDE / w, MAX_SIDE / h, Math.sqrt(MAX_PIXELS / (w * h))));
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * scale);
  canvas.height = Math.ceil(h * scale);
  const ctx = canvas.getContext('2d')!;
  const p = palette(host);
  ctx.scale(scale, scale);
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.translate(PAD - box.x, PAD - box.y);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Connectors first: they sit under the cards.
  for (const { e, c } of curves) {
    ctx.strokeStyle = p.text3;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(c.p0.x, c.p0.y);
    ctx.bezierCurveTo(c.c1.x, c.c1.y, c.c2.x, c.c2.y, c.p1.x, c.p1.y);
    ctx.stroke();
    for (const head of heads(e, c)) ctx.stroke(new Path2D(head));
  }
  ctx.font = `500 12px ${p.font}`;
  for (const { e, c } of curves) {
    if (!e.label) continue;
    const m = midpoint(c);
    const label = fit(ctx, e.label, 180);
    const lw = ctx.measureText(label).width + 20;
    shadow(ctx, p, true);
    ctx.shadowBlur = 3;
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = p.card;
    ctx.beginPath();
    ctx.roundRect(m.x - lw / 2, m.y - 11, lw, 22, 11);
    ctx.fill();
    shadow(ctx, p, false);
    ctx.fillStyle = p.text2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, m.x, m.y + 0.5);
  }

  const excerpts = new Map(await Promise.all(items.filter((i) => i.kind === 'page').map(async (i) => [i.id, await text.excerptOf(i.page).catch(() => [])] as const)));
  // Pictures, and video cards' stills (thumbs.ts: always a library file, never fetched to export).
  const pictures = new Map(
    await Promise.all(items.filter((i) => i.kind === 'image' || (i.kind === 'embed' && isStill(i.src) && stillKey(embedFor(i.url)))).map(async (i) => [i.id, await picture(i.src)] as const)),
  );
  const icons = {
    image: await iconImage('image', p.text3, 14),
    film: await iconImage('film', p.text3, 14),
    page: await iconImage('page', p.text2, 16),
    globe: await iconImage('globe', p.text2, 20),
    database: await iconImage('database', p.text2, 20),
    external: await iconImage('external', p.text4, 15),
    play: await iconImage('play', p.card, 22, 1.4, true),
    playOnStill: await iconImage('play', '#ffffff', 22, 1.4, true),
  };
  // Embed cards: each site's symbol, small for the caption and larger for the stand-in.
  const embeds = new Map(items.filter((i) => i.kind === 'embed').map((i) => [i.id, embedFor(i.url)] as const));
  const glyphNames = [...new Set([...embeds.values()].map((e) => e?.glyph ?? 'globe'))];
  const glyphs = new Map(
    await Promise.all(glyphNames.map(async (n) => [n, { cap: await iconImage(n, p.text3, 14), big: await iconImage(n, p.text2, 22) }] as const)),
  );

  for (const i of items) {
    ctx.save();
    const embed = embeds.get(i.id) ?? null;
    drawItem(ctx, i, p, text, excerpts.get(i.id) ?? [], pictures.get(i.id) ?? null, icons, { embed, ...(glyphs.get(embed?.glyph ?? 'globe') ?? { cap: null, big: null }) });
    ctx.restore();
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG');
  return new Uint8Array(await blob.arrayBuffer());
}

function heads(e: Edge, c: ReturnType<typeof curve>): string[] {
  const out: string[] = [];
  if (e.toEnd === 'arrow') out.push(arrowHead(c.p1, c.c2));
  if (e.fromEnd === 'arrow') out.push(arrowHead(c.p0, c.c1));
  return out;
}

/** A label cut to a width, with an ellipsis. */
function fit(ctx: CanvasRenderingContext2D, s: string, width: number): string {
  if (ctx.measureText(s).width <= width) return s;
  let out = s;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > width) out = out.slice(0, -1);
  return `${out}…`;
}

type Icons = Record<'image' | 'film' | 'page' | 'globe' | 'database' | 'external' | 'play' | 'playOnStill', HTMLImageElement | null>;
/** An embed card's site, and its symbol drawn small (caption) and large (stand-in). */
type EmbedArt = { embed: Embed | null; cap: HTMLImageElement | null; big: HTMLImageElement | null };

function drawItem(ctx: CanvasRenderingContext2D, i: Item, p: Palette, text: PngText, excerpt: string[], pic: ImageBitmap | null, icons: Icons, art: EmbedArt) {
  const { x, y, width: w, height: h } = i;
  const rr = (r: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
  };
  const font = p.font;
  const card = (r = 10) => {
    shadow(ctx, p, true);
    ctx.fillStyle = p.card;
    rr(r);
    ctx.fill();
    shadow(ctx, p, false);
    ctx.strokeStyle = p.hairline;
    ctx.lineWidth = 0.5;
    ctx.stroke();
  };
  const clip = (r: number) => {
    rr(r);
    ctx.clip();
  };
  const gone = (i.kind === 'page' || (i.kind === 'link' && !!i.page)) && !text.titleOf(i.page);

  if (gone) {
    ctx.fillStyle = p.grouped;
    rr(10);
    ctx.fill();
    ctx.font = `400 13px ${font}`;
    ctx.fillStyle = p.text3;
    ctx.textBaseline = 'middle';
    ctx.fillText(fit(ctx, text.missing, w - 28), x + 14, y + Math.min(h / 2, 22));
    return;
  }

  switch (i.kind) {
    case 'text': {
      card();
      clip(10);
      drawBlocks(ctx, i.content, x + 22, y + 20, w - 44, y + h - 4, (b) => heading(b, p) ?? { size: 15, line: 22.5, weight: 400, color: p.text2, gap: 6 }, font);
      break;
    }
    case 'sticky': {
      const c = p.sticky[stickyColor(i.color)];
      shadow(ctx, p, true);
      ctx.fillStyle = c.fill;
      rr(6);
      ctx.fill();
      shadow(ctx, p, false);
      clip(6);
      const many = i.content.length > 1;
      drawBlocks(ctx, i.content, x + 16, y + 16, w - 32, y + h - 12, (b, n) => ({ size: 15, line: 21.75, weight: n === 0 && many ? 600 : 400, color: c.text, gap: n === 0 && many ? 4 : 6, ...(heading(b, p) ? { size: 17, weight: 650 } : {}) }), font);
      break;
    }
    case 'shape': {
      ctx.beginPath();
      if (i.shape === 'ellipse') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      else ctx.roundRect(x, y, w, h, 8);
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = p.card;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = p.text3;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // The label, centred both ways.
      ctx.font = `500 14px ${font}`;
      const lines = wrap(ctx, plainText(i.content), w - 40).slice(0, Math.max(1, Math.floor((h - 8) / 18.2)));
      ctx.fillStyle = p.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const top = y + h / 2 - (lines.length * 18.2) / 2 + 9.1;
      lines.forEach((l, n) => ctx.fillText(l, x + w / 2, top + n * 18.2));
      break;
    }
    case 'image': {
      card();
      clip(10);
      const ph = h - CAPTION;
      ctx.fillStyle = p.sidebar;
      ctx.fillRect(x, y, w, ph);
      if (pic) {
        // Cover the picture area, as the card does.
        const k = Math.max(w / pic.width, ph / pic.height);
        const sw = w / k;
        const sh = ph / k;
        ctx.drawImage(pic, (pic.width - sw) / 2, (pic.height - sh) / 2, sw, sh, x, y, w, ph);
      }
      if (icons.image) ctx.drawImage(icons.image, x + 14, y + ph + 11, 14, 14);
      ctx.font = `400 12px ${font}`;
      ctx.fillStyle = p.text3;
      ctx.textBaseline = 'middle';
      ctx.fillText(fit(ctx, i.title, w - 50), x + 36, y + ph + 18);
      break;
    }
    case 'video':
    case 'embed': {
      // A still stand-in, as the card shows before it plays or loads: the play button (or the
      // site's symbol) and the address. Nothing is fetched to export.
      card();
      clip(10);
      const ph = h - CAPTION;
      ctx.fillStyle = p.sidebar;
      ctx.fillRect(x, y, w, ph);
      const e = art.embed;
      const cx = x + w / 2;
      const cy = y + ph / 2 - (i.kind === 'embed' && !pic ? 10 : 0);
      if (pic) {
        // A video card's still, as the card shows it: covering the frame under a light scrim,
        // the play button dark glass with a white triangle.
        const k = Math.max(w / pic.width, ph / pic.height);
        const sw = w / k;
        const sh = ph / k;
        ctx.drawImage(pic, (pic.width - sw) / 2, (pic.height - sh) / 2, sw, sh, x, y, w, ph);
        const scrim = ctx.createLinearGradient(0, y, 0, y + ph);
        scrim.addColorStop(0, 'rgb(0 0 0 / 0.1)');
        scrim.addColorStop(1, 'rgb(0 0 0 / 0.32)');
        ctx.fillStyle = scrim;
        ctx.fillRect(x, y, w, ph);
        ctx.fillStyle = 'rgb(0 0 0 / 0.5)';
        ctx.beginPath();
        ctx.arc(cx, cy, 28, 0, Math.PI * 2);
        ctx.fill();
        if (icons.playOnStill) ctx.drawImage(icons.playOnStill, cx - 11, cy - 11, 22, 22);
      } else if (i.kind === 'video' || e?.plays) {
        ctx.fillStyle = p.text;
        ctx.beginPath();
        ctx.arc(cx, cy, 28, 0, Math.PI * 2);
        ctx.fill();
        // The card's own glyph, centred on the disc like the card's (optically centred in the icon).
        if (icons.play) ctx.drawImage(icons.play, cx - 11, cy - 11, 22, 22);
      } else {
        ctx.fillStyle = p.fill;
        ctx.beginPath();
        ctx.roundRect(cx - 24, cy - 24, 48, 48, 10);
        ctx.fill();
        if (art.big) ctx.drawImage(art.big, cx - 11, cy - 11, 22, 22);
      }
      ctx.font = `400 12px ${font}`;
      ctx.fillStyle = p.text3;
      ctx.textBaseline = 'middle';
      if (i.kind === 'embed') {
        if (!pic) {
          ctx.textAlign = 'center';
          ctx.fillText(fit(ctx, e?.line ?? i.url, w - 32), cx, cy + (e?.plays ? 46 : 42));
          ctx.textAlign = 'left';
        }
        if (art.cap) ctx.drawImage(art.cap, x + 14, y + ph + 11, 14, 14);
        const host = e?.host ?? hostOf(i.url);
        const title = i.title || e?.label || host || text.embed;
        const shown = fit(ctx, title, w - 50);
        ctx.fillText(shown, x + 36, y + ph + 18);
        const after = x + 36 + ctx.measureText(shown).width + 8;
        if (host && host !== title && after < x + w - 40) {
          ctx.fillStyle = p.text4;
          ctx.fillText(fit(ctx, host, x + w - 14 - after), after, y + ph + 18);
        }
      } else {
        if (icons.film) ctx.drawImage(icons.film, x + 14, y + ph + 11, 14, 14);
        ctx.fillText(fit(ctx, i.title, w - 50), x + 36, y + ph + 18);
      }
      break;
    }
    case 'page': {
      card();
      clip(10);
      if (icons.page) ctx.drawImage(icons.page, x + 14, y + 14, 16, 16);
      ctx.font = `600 14px ${font}`;
      ctx.fillStyle = p.text;
      ctx.textBaseline = 'middle';
      ctx.fillText(fit(ctx, text.titleOf(i.page), w - 52), x + 38, y + 22);
      // The first lines, fading out towards the foot.
      const top = y + 44;
      const bottom = y + h - 32;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, top, w, bottom - top);
      ctx.clip();
      ctx.font = `400 13px ${font}`;
      ctx.fillStyle = p.text2;
      ctx.textBaseline = 'alphabetic';
      let ly = top;
      for (const para of excerpt) {
        for (const line of wrap(ctx, para, w - 32)) {
          if (ly > bottom) break;
          const fade = (ly - top) / Math.max(1, bottom - top);
          ctx.globalAlpha = fade < 0.6 ? 1 : Math.max(0, 1 - (fade - 0.6) / 0.4);
          ctx.fillText(line, x + 16, ly + 15);
          ly += 20.15;
        }
        ly += 6;
      }
      ctx.restore();
      ctx.font = `400 12px ${font}`;
      ctx.fillStyle = p.text3;
      ctx.textBaseline = 'middle';
      ctx.fillText(fit(ctx, text.editedOf(i.page), w - 32), x + 16, y + h - 16);
      break;
    }
    case 'link': {
      card();
      clip(10);
      ctx.fillStyle = p.fill;
      ctx.beginPath();
      ctx.roundRect(x + 14, y + h / 2 - 20, 40, 40, 8);
      ctx.fill();
      const glyph = i.page ? icons.database : icons.globe;
      if (glyph) ctx.drawImage(glyph, x + 24, y + h / 2 - 10, 20, 20);
      const title = i.page ? text.titleOf(i.page) : i.title || hostOf(i.url);
      const sub = i.page ? text.database : hostOf(i.url);
      ctx.textBaseline = 'alphabetic';
      ctx.font = `600 14px ${font}`;
      ctx.fillStyle = p.text;
      ctx.fillText(fit(ctx, title, w - 110), x + 66, y + h / 2 - 2);
      ctx.font = `400 12px ${font}`;
      ctx.fillStyle = p.text3;
      ctx.fillText(fit(ctx, sub, w - 110), x + 66, y + h / 2 + 15);
      if (icons.external && !i.page) ctx.drawImage(icons.external, x + w - 31, y + h / 2 - 7.5, 15, 15);
      break;
    }
  }
}

function heading(b: Json, p: Palette): Style | null {
  if (b.type !== 'heading') return null;
  const level = Number(b.attrs?.level ?? 1);
  if (level <= 1) return { size: 22, line: 26.4, weight: 650, color: p.text, gap: 6 };
  if (level === 2) return { size: 18, line: 22.5, weight: 650, color: p.text, gap: 6 };
  return { size: 15, line: 19.5, weight: 650, color: p.text, gap: 6 };
}
