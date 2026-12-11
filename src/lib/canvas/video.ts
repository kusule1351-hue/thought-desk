/**
 * Videos on a canvas: files from the computer (kept in the file library, like
 * pictures) and YouTube addresses. A YouTube card asks nothing of the web
 * until it's clicked; then it plays from youtube-nocookie.com, the one site
 * the app's Content-Security-Policy lets into a frame (tauri.conf.json).
 */
// No app state here: JSON Canvas export and import (jsoncanvas.ts) use this too.

/** What the Video tool's file picker offers, and what a drop or paste takes as a video. */
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const VIDEO_EXTS = ['mp4', 'm4v', 'webm', 'mov'];
export const VIDEO_ACCEPT = [...VIDEO_TYPES, ...VIDEO_EXTS.map((e) => `.${e}`)].join(',');

/** Whether a file (or a path in a JSON Canvas file) is a video the card can play. */
export function isVideoFile(f: { name: string; type?: string }): boolean {
  const dot = f.name.lastIndexOf('.');
  return VIDEO_TYPES.includes(f.type ?? '') || (dot > 0 && VIDEO_EXTS.includes(f.name.slice(dot + 1).toLowerCase()));
}

/** A YouTube video id: exactly 11 of A–Z, a–z, 0–9, "_" and "-". */
const ID = /^[A-Za-z0-9_-]{11}$/;
const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);

function parse(raw: string): URL | null {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && !u.port ? u : null;
  } catch {
    return null;
  }
}

/**
 * The video id in a YouTube address, or '' if it isn't one: youtube.com/watch?v=ID,
 * youtu.be/ID, youtube.com/shorts/ID and youtube.com/embed/ID (also on m. and
 * youtube-nocookie.com). Anything else, or an id that isn't exactly 11 safe
 * characters, is not a YouTube video.
 */
export function youtubeId(raw: string): string {
  const u = parse(raw);
  if (!u) return '';
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  let id = '';
  if (host === 'youtu.be' || host === 'www.youtu.be') id = parts.length === 1 ? parts[0] : '';
  else if (HOSTS.has(host)) {
    if (parts.length === 1 && parts[0] === 'watch') id = u.searchParams.get('v') ?? '';
    else if (parts.length === 2 && (parts[0] === 'shorts' || parts[0] === 'embed')) id = parts[1];
  }
  return ID.test(id) ? id : '';
}

/** A Short: an upright video (its card starts upright). */
export function isShort(raw: string): boolean {
  return !!youtubeId(raw) && parse(raw)!.pathname.startsWith('/shorts/');
}

/** The one form a YouTube card keeps its address in (also what export writes). */
export function youtubeUrl(raw: string): string {
  const id = youtubeId(raw);
  if (!id) return raw;
  return isShort(raw) ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`;
}

/** The player, loaded only once the card is clicked: no cookies until it plays, and nothing suggested from other channels at the end. */
export function youtubeEmbed(id: string): string {
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
}
