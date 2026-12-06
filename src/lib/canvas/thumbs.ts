/**
 * Video stills for web cards (docs/canvas.md, Video stills): a YouTube or Vimeo
 * card shows the video's own picture behind its play button, kept in the file
 * library so it shows offline and syncs (sealed, like any picture) to the other
 * computers, which then never ask YouTube or Vimeo for it.
 *
 * The one thing on a canvas that reaches the web before a click: when a video
 * card is made or first drawn without a still, the app asks YouTube's image host
 * (or Vimeo's oEmbed, then its image host) for it, through Rust (embed.rs,
 * `thumbnail_fetch`, which takes only those addresses). No cookies, no referrer.
 * Only the video's id leaves the computer, as part of the address.
 */
import { api } from '../api';
import { t } from '../i18n';
import { library } from '../library.svelte';
import { canonicalSrc } from '../sync/text';
import type { Embed } from './providers';
import { youtubeId } from './video';

/** After a failure (offline, removed, private), the card stays drawn and asks again once this has passed and it's shown again. */
const RETRY_AFTER = 10 * 60_000;
/** At most this many stills on their way at once (opening a board full of videos). */
const AT_ONCE = 3;

/** "youtube:<id>" or "vimeo:<id>[/<hash>]": one still per video, whatever the card. */
export function stillKey(e: Embed | null | undefined): string | null {
  if (!e) return null;
  if (e.provider === 'youtube') {
    const id = youtubeId(e.url);
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? `youtube:${id}` : null;
  }
  if (e.provider === 'vimeo') {
    const m = /^https:\/\/vimeo\.com\/(\d{6,12})(?:\/([0-9a-f]{6,20}))?$/.exec(e.url);
    return m ? `vimeo:${m[1]}${m[2] ? `/${m[2]}` : ''}` : null;
  }
  return null;
}

/** A still a card may show: one in the file library, never a web address. */
export function isStill(src: string): boolean {
  return /^tdfile:\/\/localhost\/[A-Za-z0-9.]+$/.test(src);
}

/** This session: a video's still in the library, so another card for it (or the same one drawn again) just uses it. */
const known = new Map<string, string>();
const pending = new Map<string, Promise<string | null>>();
/** When a still that didn't come may be asked for again. */
const retryAt = new Map<string, number>();

if (typeof window !== 'undefined') window.addEventListener('online', () => retryAt.clear());

/** A card that already has its still: others for the same video use it too. */
export function rememberStill(e: Embed | null | undefined, src: string) {
  const key = stillKey(e);
  if (key && isStill(src)) known.set(key, src);
}

/** A still whose file is gone from the library: the next card to need it fetches it again. */
export function forgetStill(src: string) {
  for (const [key, s] of known) if (s === src) known.delete(key);
}

/**
 * The still for a video card, as a library address (`tdfile://localhost/…`): one this
 * session already has, or fetched now and stored. Null when there's none to be had
 * (not a video site, offline, asked too recently, the video's gone).
 */
export function stillFor(e: Embed, name: string): Promise<string | null> | null {
  const key = stillKey(e);
  if (!key) return null;
  const have = known.get(key);
  if (have) return Promise.resolve(have);
  if ((retryAt.get(key) ?? 0) > Date.now()) return null;
  let p = pending.get(key);
  if (!p) {
    p = queued(() => fetchAndKeep(key, name))
      .catch(() => null)
      .then((src) => {
        if (src) {
          known.set(key, src);
          retryAt.delete(key);
        } else retryAt.set(key, Date.now() + RETRY_AFTER);
        return src;
      })
      .finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

let running = 0;
const waiting: (() => void)[] = [];
async function queued<T>(job: () => Promise<T>): Promise<T> {
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  running++;
  try {
    return await job();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

async function fetchAndKeep(key: string, name: string): Promise<string | null> {
  const bytes = await fetchStill(key);
  if (!bytes) return null;
  const type = imageType(bytes);
  if (!type) return null;
  const file = new File([bytes as BlobPart], `${t('canvas.embed.stillFile', { name: fileName(name) })}.${type.ext}`, { type: type.mime });
  const [meta] = await library.add([file], { quiet: true });
  return meta ? canonicalSrc(`tdfile://localhost/${meta.stored}`) : null;
}

/** The still's bytes: YouTube's large picture, or its smaller one; Vimeo's through its oEmbed answer. */
async function fetchStill(key: string): Promise<Uint8Array | null> {
  const [site, id] = key.split(/:(.*)/s);
  if (site === 'youtube') {
    // A video with no large picture answers with a 120×90 grey one (and a 404): then the smaller one.
    for (const size of ['maxresdefault', 'hqdefault']) {
      const bytes = await ask(`https://i.ytimg.com/vi/${id}/${size}.jpg`);
      if (bytes && (await bigEnough(bytes))) return bytes;
    }
    return null;
  }
  if (site === 'vimeo') {
    const answer = await ask(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${id}`)}&width=1280`);
    if (!answer) return null;
    let still: unknown;
    try {
      still = JSON.parse(new TextDecoder().decode(answer))?.thumbnail_url;
    } catch {
      return null;
    }
    // Only Vimeo's own image host, without its query (embed.rs takes nothing else).
    const m = typeof still === 'string' ? /^https:\/\/i\.vimeocdn\.com\/video\/([A-Za-z0-9_-]{1,200})(\.jpg|\.webp)?(?:\?[^#]*)?$/.exec(still) : null;
    if (!m) return null;
    const bytes = await ask(`https://i.vimeocdn.com/video/${m[1]}${m[2] ?? ''}`);
    return bytes && (await bigEnough(bytes)) ? bytes : null;
  }
  return null;
}

async function ask(url: string): Promise<Uint8Array | null> {
  try {
    const got: unknown = await api.thumbnailFetch(url);
    if (got instanceof ArrayBuffer) return new Uint8Array(got);
    if (got instanceof Uint8Array) return got;
    return null;
  } catch {
    return null;
  }
}

/** A real picture, bigger than YouTube's "no picture" placeholder (120×90). */
async function bigEnough(bytes: Uint8Array): Promise<boolean> {
  const type = imageType(bytes);
  if (!type) return false;
  try {
    const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: type.mime }));
    const ok = bitmap.width > 120 && bitmap.height > 90;
    bitmap.close();
    return ok;
  } catch {
    return false;
  }
}

/** What the bytes are, by their first ones (never by what the server said). */
function imageType(b: Uint8Array): { mime: string; ext: string } | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

/** A card's title as part of a file name. */
function fileName(name: string): string {
  const clean = name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  return clean.length > 80 ? `${clean.slice(0, 79).trimEnd()}…` : clean;
}
