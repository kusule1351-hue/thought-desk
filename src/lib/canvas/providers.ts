/**
 * Web embeds on a canvas (docs/canvas.md, Web embeds): which addresses a card
 * can show inside itself, and how. Sites that publish an embed form (YouTube,
 * Vimeo, Google Docs, Spotify…) load that, from their own address; any other
 * public https page is tried as it is. Nothing here touches the network: a
 * card shows a still stand-in and asks nothing of the web until it's clicked.
 *
 * Strict on purpose. An address only counts as a site's when every part the
 * embed form needs is there and well formed (an id of the right length and
 * alphabet, the right path); anything else falls through to "any other site",
 * which must be https on a public host name. Credentials, ports, IP literals,
 * localhost and local network names are never loaded in a frame.
 */
// No app state here: JSON Canvas export and import, PNG export and the tests use this too.
import { youtubeEmbed, youtubeId, youtubeUrl } from './video';

export type ProviderId =
  | 'youtube'
  | 'vimeo'
  | 'loom'
  | 'figma'
  | 'google-docs'
  | 'google-sheets'
  | 'google-slides'
  | 'google-forms'
  | 'google-drive'
  | 'spotify'
  | 'soundcloud'
  | 'codepen'
  | 'codesandbox'
  | 'gist'
  | 'excalidraw'
  | 'miro'
  | 'desmos'
  | 'geogebra'
  | 'wikipedia'
  | 'web';

/** How a frame is allowed to send where it was opened from. */
export type Referrer = 'no-referrer' | 'strict-origin-when-cross-origin';

export type Embed = {
  provider: ProviderId;
  /** The site's name ('' for any other site: the card calls it a web page). */
  label: string;
  /** An Icon.svelte glyph, one colour like every icon. */
  glyph: string;
  /** The address someone would open in a browser: what the card keeps. */
  url: string;
  /** What the frame loads. Always https. */
  src: string;
  /** The host, without "www." (the card's caption). */
  host: string;
  /** The stand-in's line under its symbol ("youtube.com · ID", or the host and path). */
  line: string;
  /** The frame's size at first (the caption row comes on top). */
  width: number;
  height: number;
  /** A video: the card keeps its shape when resized. */
  keepRatio: boolean;
  /** The stand-in shows a play button (videos), rather than the site's symbol. */
  plays: boolean;
  /** The frame's `allow` list (features it may use). */
  allow: string;
  referrer: Referrer;
  /** A site that publishes its embed form: no need to ask first whether it may be framed. */
  known: boolean;
};

type Found = Partial<Embed> & { url: string; src: string };
type Provider = {
  id: ProviderId;
  label: string;
  glyph: string;
  hosts: readonly string[];
  /** The embed for an address on one of `hosts`, or null if it isn't one this site embeds. */
  match: (u: URL, parts: string[]) => Found | null;
  width: number;
  height: number;
  keepRatio?: boolean;
  plays?: boolean;
  allow?: string;
  referrer?: Referrer;
};

const VIDEO_ALLOW = 'autoplay; encrypted-media; picture-in-picture; fullscreen';

// ------------------------------------------------------------------ addresses

/** Top-level names that only mean something on a local network (or never resolve). */
const LOCAL_TLD = /\.(localhost|local|internal|intranet|lan|home|corp|arpa|test|invalid)$/;

/** A host a frame may load: a public DNS name. */
function publicHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h.includes('.')) return false; // localhost, single-label intranet names
  if (h.startsWith('[')) return false; // IPv6 literal
  if (/^[\d.]+$/.test(h)) return false; // IPv4 literal (URL writes 0x7f.1 and the like as dotted digits)
  if (h === 'localhost' || LOCAL_TLD.test(h)) return false;
  return /^[a-z0-9.-]+$/.test(h) && !h.split('.').some((label) => !label || label.startsWith('-') || label.endsWith('-'));
}

/**
 * A typed, pasted or stored address as a URL a card may use, or null: http or
 * https only (a scheme-less "youtu.be/…" is read as https), no user name or
 * password, no port, a public host.
 */
export function webAddress(raw: string): URL | null {
  const s = raw.trim();
  if (!s || s.length > 4096 || /\s/.test(s)) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || u.port) return null;
  return publicHost(u.hostname) ? u : null;
}

/** The same address on https (the only scheme a frame loads). */
function secure(u: URL): string {
  const copy = new URL(u.href);
  copy.protocol = 'https:';
  return copy.href;
}

const hostOf = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, '');
const segments = (u: URL) => u.pathname.split('/').filter(Boolean);

// ------------------------------------------------------------------ the sites

const GOOGLE_ID = /^[A-Za-z0-9_-]{20,}$/;
const docs = (kind: string, u: URL, parts: string[], form: (base: string) => string, published: (base: string) => string): Found | null => {
  if (parts[0] !== kind || parts[1] !== 'd') return null;
  // Published: /<kind>/d/e/<id>/…
  if (parts[2] === 'e' && GOOGLE_ID.test(parts[3] ?? '')) return { url: secure(u), src: published(`https://docs.google.com/${kind}/d/e/${parts[3]}`) };
  if (!GOOGLE_ID.test(parts[2] ?? '')) return null;
  return { url: secure(u), src: form(`https://docs.google.com/${kind}/d/${parts[2]}`) };
};

const SPOTIFY_TYPES = new Set(['track', 'album', 'playlist', 'episode', 'show', 'artist']);
const SOUNDCLOUD_RESERVED = new Set(['discover', 'stream', 'upload', 'you', 'search', 'charts', 'pages', 'settings', 'messages', 'notifications', 'jobs', 'mobile', 'people', 'tags', 'popular', 'signin', 'logout', 'connect', 'imprint', 'terms-of-use', 'player']);
const NAME = /^[A-Za-z0-9_-]{1,100}$/;

const PROVIDERS: readonly Provider[] = [
  {
    id: 'youtube',
    label: 'YouTube',
    glyph: 'video',
    hosts: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be', 'www.youtu.be'],
    match: (u) => {
      const id = youtubeId(u.href);
      if (!id) return null;
      const url = youtubeUrl(u.href);
      const short = url.includes('/shorts/');
      return { url, src: youtubeEmbed(id), line: `youtube.com · ${id}`, ...(short ? { width: 270, height: 480 } : {}) };
    },
    width: 480,
    height: 270,
    keepRatio: true,
    plays: true,
    allow: VIDEO_ALLOW,
    // YouTube's player refuses to play when it can't tell where it's embedded.
    referrer: 'strict-origin-when-cross-origin',
  },
  {
    id: 'vimeo',
    label: 'Vimeo',
    glyph: 'video',
    hosts: ['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'],
    match: (u, parts) => {
      const ID = /^\d{6,12}$/;
      const HASH = /^[0-9a-f]{6,20}$/;
      let id = '';
      let hash = '';
      if (u.hostname === 'player.vimeo.com') {
        if (parts.length === 2 && parts[0] === 'video') [, id] = parts;
        hash = u.searchParams.get('h') ?? '';
      } else if (parts.length === 1 || parts.length === 2) {
        [id, hash = ''] = parts;
      } else if (parts.length === 3 && parts[0] === 'channels') id = parts[2];
      else if (parts.length === 4 && parts[0] === 'groups' && parts[2] === 'videos') id = parts[3];
      else if (parts.length === 4 && parts[0] === 'showcase' && parts[2] === 'video') id = parts[3];
      if (!ID.test(id) || (hash && !HASH.test(hash))) return null;
      return {
        url: `https://vimeo.com/${id}${hash ? `/${hash}` : ''}`,
        src: `https://player.vimeo.com/video/${id}?dnt=1&autoplay=1${hash ? `&h=${hash}` : ''}`,
        line: `vimeo.com · ${id}`,
      };
    },
    width: 480,
    height: 270,
    keepRatio: true,
    plays: true,
    allow: 'autoplay; fullscreen; picture-in-picture',
    referrer: 'strict-origin-when-cross-origin',
  },
  {
    id: 'loom',
    label: 'Loom',
    glyph: 'video',
    hosts: ['loom.com', 'www.loom.com'],
    match: (u, parts) => {
      if (parts.length !== 2 || (parts[0] !== 'share' && parts[0] !== 'embed')) return null;
      // Sometimes a title comes first: /share/weekly-update-<id>.
      const id = /(?:^|-)([0-9a-f]{32})$/.exec(parts[1])?.[1];
      if (!id) return null;
      return { url: `https://www.loom.com/share/${id}`, src: `https://www.loom.com/embed/${id}`, line: `loom.com · ${id.slice(0, 8)}…` };
    },
    width: 480,
    height: 270,
    keepRatio: true,
    plays: true,
    allow: 'fullscreen',
  },
  {
    id: 'figma',
    label: 'Figma',
    glyph: 'shapes',
    hosts: ['figma.com', 'www.figma.com'],
    match: (u, parts) => {
      if (parts.length < 2 || !['file', 'design', 'proto', 'board', 'slides', 'deck'].includes(parts[0]) || !/^[A-Za-z0-9]{10,128}$/.test(parts[1])) return null;
      const url = new URL(secure(u));
      url.hostname = 'www.figma.com';
      return { url: url.href, src: `https://www.figma.com/embed?embed_host=thoughtdesk&url=${encodeURIComponent(url.href)}` };
    },
    width: 640,
    height: 450,
    allow: 'fullscreen',
  },
  {
    id: 'google-docs',
    label: 'Google Docs',
    glyph: 'page',
    hosts: ['docs.google.com'],
    match: (u, parts) => docs('document', u, parts, (b) => `${b}/preview`, (b) => `${b}/pub?embedded=true`),
    width: 480,
    height: 620,
  },
  {
    id: 'google-sheets',
    label: 'Google Sheets',
    glyph: 'sheet',
    hosts: ['docs.google.com'],
    match: (u, parts) => docs('spreadsheets', u, parts, (b) => `${b}/preview`, (b) => `${b}/pubhtml?widget=true&headers=false`),
    width: 640,
    height: 400,
  },
  {
    id: 'google-slides',
    label: 'Google Slides',
    glyph: 'presentation',
    hosts: ['docs.google.com'],
    match: (u, parts) => docs('presentation', u, parts, (b) => `${b}/preview`, (b) => `${b}/embed?start=false&loop=false`),
    width: 640,
    height: 389,
    allow: 'fullscreen',
  },
  {
    id: 'google-forms',
    label: 'Google Forms',
    glyph: 'form',
    hosts: ['docs.google.com'],
    match: (u, parts) => docs('forms', u, parts, (b) => `${b}/viewform?embedded=true`, (b) => `${b}/viewform?embedded=true`),
    width: 480,
    height: 620,
  },
  {
    id: 'google-drive',
    label: 'Google Drive',
    glyph: 'file',
    hosts: ['drive.google.com'],
    match: (u, parts) => {
      if (parts[0] !== 'file' || parts[1] !== 'd' || !GOOGLE_ID.test(parts[2] ?? '')) return null;
      return { url: secure(u), src: `https://drive.google.com/file/d/${parts[2]}/preview` };
    },
    width: 480,
    height: 620,
    allow: 'fullscreen',
  },
  {
    id: 'spotify',
    label: 'Spotify',
    glyph: 'music',
    hosts: ['open.spotify.com'],
    match: (_u, parts) => {
      const p = [...parts];
      if (/^intl-[a-z]{2}(-[a-z]{2})?$/i.test(p[0] ?? '')) p.shift();
      if (p[0] === 'embed') p.shift();
      const [type, id] = p;
      if (p.length !== 2 || !SPOTIFY_TYPES.has(type) || !/^[A-Za-z0-9]{22}$/.test(id)) return null;
      const short = type === 'track' || type === 'episode';
      return { url: `https://open.spotify.com/${type}/${id}`, src: `https://open.spotify.com/embed/${type}/${id}`, ...(short ? {} : { height: 352 }) };
    },
    width: 480,
    height: 152,
    allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture',
  },
  {
    id: 'soundcloud',
    label: 'SoundCloud',
    glyph: 'music',
    hosts: ['soundcloud.com', 'www.soundcloud.com', 'm.soundcloud.com'],
    match: (_u, parts) => {
      const set = parts.length === 3 && parts[1] === 'sets';
      if (!(parts.length === 2 || set) || SOUNDCLOUD_RESERVED.has(parts[0]) || !parts.every((p) => NAME.test(p))) return null;
      const url = `https://soundcloud.com/${parts.join('/')}`;
      const src = `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&color=%23333333&auto_play=false&hide_related=true&show_comments=false&show_reposts=false&visual=false`;
      return { url, src, ...(set ? { height: 450 } : {}) };
    },
    width: 480,
    height: 166,
    allow: 'autoplay',
  },
  {
    id: 'codepen',
    label: 'CodePen',
    glyph: 'code',
    hosts: ['codepen.io'],
    match: (_u, parts) => {
      if (parts.length !== 3 || !NAME.test(parts[0]) || !['pen', 'full', 'details', 'embed', 'debug'].includes(parts[1]) || !/^[A-Za-z0-9]{4,12}$/.test(parts[2])) return null;
      return { url: `https://codepen.io/${parts[0]}/pen/${parts[2]}`, src: `https://codepen.io/${parts[0]}/embed/${parts[2]}?default-tab=result` };
    },
    width: 640,
    height: 400,
  },
  {
    id: 'codesandbox',
    label: 'CodeSandbox',
    glyph: 'code',
    hosts: ['codesandbox.io'],
    match: (_u, parts) => {
      let id = '';
      if (parts.length === 2 && (parts[0] === 's' || parts[0] === 'embed')) id = parts[1];
      else if (parts.length === 3 && parts[0] === 'p' && (parts[1] === 'sandbox' || parts[1] === 'devbox')) id = parts[2];
      if (!/^[A-Za-z0-9-]{3,80}$/.test(id)) return null;
      return { url: `https://codesandbox.io/s/${id}`, src: `https://codesandbox.io/embed/${id}` };
    },
    width: 640,
    height: 480,
  },
  {
    id: 'gist',
    label: 'GitHub Gist',
    glyph: 'code',
    hosts: ['gist.github.com'],
    match: (_u, parts) => {
      // The .pibb form is GitHub's own page for showing a gist in a frame.
      const id = (parts[1] ?? '').replace(/\.pibb$/, '');
      if (parts.length !== 2 || !NAME.test(parts[0]) || !/^[0-9a-f]{20,40}$/.test(id)) return null;
      return { url: `https://gist.github.com/${parts[0]}/${id}`, src: `https://gist.github.com/${parts[0]}/${id}.pibb` };
    },
    width: 560,
    height: 360,
  },
  {
    id: 'excalidraw',
    label: 'Excalidraw',
    glyph: 'board',
    hosts: ['excalidraw.com', 'link.excalidraw.com'],
    match: (u, parts) => {
      if (u.hostname === 'link.excalidraw.com') {
        // Excalidraw+ shared links: read-only (made for embedding) and public.
        if (parts.length !== 2 || (parts[0] !== 'readonly' && parts[0] !== 'l') || !/^[A-Za-z0-9_-]{6,64}$/.test(parts[1])) return null;
        return { url: secure(u), src: secure(u) };
      }
      // A shared scene lives in the address's #json=…: it never reaches a server.
      if (parts.length || !/^#(json|room)=[A-Za-z0-9_,-]+$/.test(u.hash)) return null;
      return { url: secure(u), src: secure(u) };
    },
    width: 640,
    height: 480,
    allow: 'fullscreen; clipboard-write',
  },
  {
    id: 'miro',
    label: 'Miro',
    glyph: 'board',
    hosts: ['miro.com', 'www.miro.com'],
    match: (_u, parts) => {
      if (parts.length !== 3 || parts[0] !== 'app' || (parts[1] !== 'board' && parts[1] !== 'live-embed') || !/^[A-Za-z0-9_=-]{8,64}$/.test(parts[2])) return null;
      return { url: `https://miro.com/app/board/${parts[2]}/`, src: `https://miro.com/app/live-embed/${parts[2]}/` };
    },
    width: 640,
    height: 480,
    allow: 'fullscreen',
  },
  {
    id: 'desmos',
    label: 'Desmos',
    glyph: 'function',
    hosts: ['desmos.com', 'www.desmos.com'],
    match: (_u, parts) => {
      if (parts.length !== 2 || !['calculator', 'geometry', '3d'].includes(parts[0]) || !/^[a-z0-9]{6,20}$/.test(parts[1])) return null;
      const base = `https://www.desmos.com/${parts[0]}/${parts[1]}`;
      return { url: base, src: `${base}?embed` };
    },
    width: 560,
    height: 420,
  },
  {
    id: 'geogebra',
    label: 'GeoGebra',
    glyph: 'function',
    hosts: ['geogebra.org', 'www.geogebra.org'],
    match: (_u, parts) => {
      let id = '';
      if (parts.length === 2 && ['m', 'classic', 'calculator', 'graphing', 'geometry', '3d'].includes(parts[0])) id = parts[1];
      else if (parts.length === 4 && parts[0] === 'material' && parts[2] === 'id' && (parts[1] === 'show' || parts[1] === 'iframe')) id = parts[3];
      if (!/^[A-Za-z0-9]{6,12}$/.test(id)) return null;
      return { url: `https://www.geogebra.org/m/${id}`, src: `https://www.geogebra.org/material/iframe/id/${id}` };
    },
    width: 640,
    height: 480,
    allow: 'fullscreen',
  },
  {
    id: 'wikipedia',
    label: 'Wikipedia',
    glyph: 'book',
    hosts: [],
    match: (u, parts) => {
      const m = /^([a-z]{2,3}(?:-[a-z0-9]{2,8})*)\.(?:m\.)?wikipedia\.org$/.exec(u.hostname.toLowerCase());
      if (!m || parts[0] !== 'wiki' || parts.length < 2) return null;
      const page = u.pathname.slice('/wiki/'.length);
      // The mobile site: a narrow card reads like a phone.
      return { url: `https://${m[1]}.wikipedia.org/wiki/${page}${u.hash}`, src: `https://${m[1]}.m.wikipedia.org/wiki/${page}${u.hash}` };
    },
    width: 420,
    height: 600,
  },
];

/** What a card shows for an address: a site's embed, any other https page, or null (it can only be a link). */
export function embedFor(raw: string): Embed | null {
  const u = webAddress(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  const parts = segments(u);
  for (const p of PROVIDERS) {
    if (p.hosts.length && !p.hosts.includes(host)) continue;
    const found = p.match(u, parts);
    if (found) return finish(p, found);
  }
  // Any other site: only over https (an http page would load without encryption).
  if (u.protocol !== 'https:') return null;
  return {
    provider: 'web',
    label: '',
    glyph: 'globe',
    url: u.href,
    src: u.href,
    host: hostOf(u),
    line: pathLine(u),
    width: 640,
    height: 480,
    keepRatio: false,
    plays: false,
    allow: 'fullscreen',
    referrer: 'no-referrer',
    known: false,
  };
}

function finish(p: Provider, f: Found): Embed {
  const u = new URL(f.url);
  return {
    provider: p.id,
    label: p.label,
    glyph: p.glyph,
    host: hostOf(u),
    line: f.line ?? pathLine(u),
    width: p.width,
    height: p.height,
    keepRatio: !!p.keepRatio,
    plays: !!p.plays,
    allow: p.allow ?? '',
    referrer: p.referrer ?? 'no-referrer',
    known: true,
    ...f,
  };
}

/** The host and a readable path, for a stand-in ("en.wikipedia.org/wiki/Fourier series"). */
function pathLine(u: URL): string {
  let path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
  try {
    path = decodeURIComponent(path).replace(/_/g, ' ');
  } catch {
    /* keep it encoded */
  }
  return hostOf(u) + path;
}

/** Whether an address can be shown in a card (a site's embed, or an https page). */
export const canEmbed = (raw: string): boolean => !!embedFor(raw);

/** The card's size for an embed: the frame, then the caption row. */
export function embedCard(e: Embed, caption: number): { width: number; height: number } {
  return { width: e.width, height: e.height + caption };
}

/** Every site with its own embed form, for the docs and the tests. */
export const KNOWN_SITES: readonly { id: ProviderId; label: string; glyph: string }[] = PROVIDERS.map(({ id, label, glyph }) => ({ id, label, glyph }));
