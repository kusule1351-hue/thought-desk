/**
 * Things coming onto a canvas from outside it: pictures and videos (picked,
 * pasted or dropped), web addresses and plain text. Files go into the file
 * library like a page's do (its size limit and message too), and the card
 * points at the stored file.
 */
import { normalizeFileUrl } from '../api';
import { library, pickFiles } from '../library.svelte';
import { canonicalSrc } from '../sync/text';
import { CAPTION, makeItem, normalizeUrl, type Item, type Point } from './model';
import { embedCard, embedFor, type Embed } from './providers';
import { paragraphs } from './richtext';
import { VIDEO_ACCEPT } from './video';

/** The longest side a new picture or video starts at. */
const LONG_EDGE = 480;
/** 16:9 when a video's size can't be read. */
const WIDE = { width: 1920, height: 1080 };

/** A picture's natural size (a fallback if it can't be read). */
function naturalSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth || 320, height: img.naturalHeight || 240 });
    img.onerror = () => resolve({ width: 320, height: 240 });
    img.src = src;
  });
}

/** A video's frame size, read from its first bytes (WIDE if it can't be read in time). The probe lets go of the file at once. */
function videoSize(src: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    let done = false;
    const finish = (width: number, height: number) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      v.removeAttribute('src');
      v.load();
      resolve({ width, height });
    };
    const timer = setTimeout(() => finish(WIDE.width, WIDE.height), 4000);
    v.preload = 'metadata';
    v.muted = true;
    v.onloadedmetadata = () => (v.videoWidth && v.videoHeight ? finish(v.videoWidth, v.videoHeight) : finish(WIDE.width, WIDE.height));
    v.onerror = () => finish(WIDE.width, WIDE.height);
    v.src = src;
  });
}

/** A card for a video of a natural size: its long edge between 320 and LONG_EDGE, plus the caption row. */
function mediaBox(size: { width: number; height: number }) {
  const long = Math.max(size.width, size.height);
  const k = Math.min(LONG_EDGE, Math.max(320, long)) / long;
  return { width: Math.round(size.width * k), height: Math.round(size.height * k) + CAPTION };
}

/** Picture cards for image files, the first centred on `at`, the rest stepping down and right. */
export async function imageItems(files: File[], at: Point, z0: number): Promise<Item[]> {
  const images = files.filter((f) => f.type.startsWith('image/'));
  if (!images.length) return [];
  const added = await library.add(images);
  const items: Item[] = [];
  for (const [n, f] of added.entries()) {
    // Stored the portable way (tdfile://localhost/…), as the page editor's pictures are; shown through normalizeFileUrl.
    const src = canonicalSrc(`tdfile://localhost/${f.stored}`);
    const size = await naturalSize(normalizeFileUrl(src));
    const k = Math.min(1, LONG_EDGE / Math.max(size.width, size.height));
    const width = Math.max(64, Math.round(size.width * k));
    const height = Math.max(64, Math.round(size.height * k)) + CAPTION;
    items.push(
      makeItem({
        kind: 'image',
        src,
        title: f.name.replace(/\.[^.]+$/, ''),
        x: Math.round(at.x - width / 2 + n * 24),
        y: Math.round(at.y - height / 2 + n * 24),
        width,
        height,
        z: z0 + n,
      }),
    );
  }
  return items;
}

/** Video cards for video files (stored like pictures, so they sync the same way). */
export async function videoItems(files: File[], at: Point, z0: number): Promise<Item[]> {
  if (!files.length) return [];
  const added = await library.add(files);
  const items: Item[] = [];
  for (const [n, f] of added.entries()) {
    const src = canonicalSrc(`tdfile://localhost/${f.stored}`);
    const { width, height } = mediaBox(await videoSize(normalizeFileUrl(src)));
    items.push(
      makeItem({
        kind: 'video',
        src,
        title: f.name.replace(/\.[^.]+$/, ''),
        x: Math.round(at.x - width / 2 + n * 24),
        y: Math.round(at.y - height / 2 + n * 24),
        width,
        height,
        z: z0 + n,
      }),
    );
  }
  return items;
}

/** Asks for pictures from the computer. */
export const pickImages = () => pickFiles({ multiple: true, accept: 'image/*' });

/** Asks for videos from the computer (MP4, WebM, QuickTime). */
export const pickVideos = () => pickFiles({ multiple: true, accept: VIDEO_ACCEPT });

/** A link card for an address, centred on `at`. */
export function linkItem(url: string, title: string, at: Point, z: number): Item {
  return makeItem({ kind: 'link', url, title, x: Math.round(at.x - 160), y: Math.round(at.y - 36), z });
}

/** An embed card for a web page or a site's player, centred on `at`, at the site's own size (a video wide, or upright for a Short). Nothing is fetched to make it. */
export function embedItem(e: Embed, title: string, at: Point, z: number): Item {
  const { width, height } = embedCard(e, CAPTION);
  return makeItem({ kind: 'embed', url: e.url, title, x: Math.round(at.x - width / 2), y: Math.round(at.y - height / 2), width, height, z });
}

/** The card for a dropped address: the site in the card when it can be shown there, a link card otherwise. */
export function urlItem(url: string, title: string, at: Point, z: number): Item {
  const e = embedFor(url);
  return e ? embedItem(e, title, at, z) : linkItem(url, title, at, z);
}

const hasScheme = (s: string) => /^[a-z][a-z0-9+.-]*:/i.test(s);

/**
 * What pasted or dropped text becomes: an embed card for a site that shows in
 * a card (a known site even without "https://", any other only when the
 * address is written out in full, with https), a link card for any other
 * address, a text card otherwise.
 */
export function textItem(text: string, at: Point, z: number): Item | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const embed = embedFor(trimmed);
  if (embed && (embed.known || hasScheme(trimmed))) return embedItem(embed, '', at, z);
  const url = normalizeUrl(trimmed);
  if (url && hasScheme(trimmed)) return linkItem(url, '', at, z);
  return makeItem({ kind: 'text', content: paragraphs(trimmed.slice(0, 20000)), x: Math.round(at.x - 130), y: Math.round(at.y - 32), z });
}
