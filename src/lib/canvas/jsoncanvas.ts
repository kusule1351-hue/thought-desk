/**
 * JSON Canvas 1.0 (jsoncanvas.org), the open format Obsidian and others read:
 * export a board as a `.canvas` file and import one.
 *
 * JSON Canvas has text, file, link and group nodes. Our kinds map onto them
 * so another app shows something sensible (a sticky note is a coloured text
 * node, a shape a text node with its label, a page preview a file node named
 * after the page, a picture or video file a file node, an embed card (a web
 * page or a site's video shown in the card) a link node), and every node also carries a
 * `thoughtdesk` field with what that loses (our kind, the exact rich text,
 * the page's id, the sticky colour's name). Other apps ignore unknown fields,
 * so a file made here opens anywhere and comes back here unchanged.
 *
 * Pure functions: the page titles and Markdown helpers are passed in, so this
 * can be tested on its own (tests/e2e/canvas-jsoncanvas.spec.ts).
 */
import { fromCanvasColor, stickyColor, toCanvasColor } from './colors';
import { LINK_HEIGHT, makeEdge, makeItem, SIDES, type Board, type Edge, type Item, type Json, type Side } from './model';
import { embedFor } from './providers';
import { isVideoFile } from './video';

export interface JsonCanvasNode {
  id: string;
  type: 'text' | 'file' | 'link' | 'group';
  x: number;
  y: number;
  width: number;
  height: number;
  color?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  background?: string;
  backgroundStyle?: 'cover' | 'ratio' | 'repeat';
  /** Ours: what the node was on a Thought Desk canvas. */
  thoughtdesk?: Extra;
}

export interface JsonCanvasEdge {
  id: string;
  fromNode: string;
  fromSide?: Side;
  fromEnd?: 'none' | 'arrow';
  toNode: string;
  toSide?: Side;
  toEnd?: 'none' | 'arrow';
  color?: string;
  label?: string;
}

export interface JsonCanvas {
  nodes?: JsonCanvasNode[];
  edges?: JsonCanvasEdge[];
}

interface Extra {
  kind: Item['kind'];
  shape?: string;
  color?: string;
  src?: string;
  page?: string;
  title?: string;
  content?: Json[];
  z?: number;
}

export interface Helpers {
  /** Rich text blocks as Markdown (markdown.ts blocksMarkdown, joined). */
  toMarkdown: (blocks: Json[]) => string;
  /** Markdown as rich text blocks (assistant/from-markdown.ts), already fit for a card. */
  fromMarkdown: (markdown: string) => Json[];
  /** A page's title, for a file node's name. */
  titleOf: (id: string) => string;
}

const int = (n: number) => Math.round(n);

/** Makes a name safe as a file name in a vault. */
const fileName = (title: string) => (title || 'Untitled').replace(/[\\/:*?"<>|#^[\]]+/g, ' ').trim() || 'Untitled';

/** A board as JSON Canvas. Nodes go bottom to top (the format's stacking order). */
export function toJsonCanvas(board: Board, h: Helpers): Required<JsonCanvas> {
  const nodes = [...board.items]
    .sort((a, b) => a.z - b.z)
    .map((i): JsonCanvasNode => {
      const base = { id: i.id, x: int(i.x), y: int(i.y), width: int(i.width), height: int(i.height) };
      const extra: Extra = { kind: i.kind, z: i.z };
      switch (i.kind) {
        case 'sticky':
          return { ...base, type: 'text', text: h.toMarkdown(i.content), color: toCanvasColor(i.color), thoughtdesk: { ...extra, color: stickyColor(i.color), content: i.content } };
        case 'shape':
          return { ...base, type: 'text', text: h.toMarkdown(i.content), thoughtdesk: { ...extra, shape: i.shape, content: i.content } };
        case 'image':
        case 'video': {
          const stored = /([A-Za-z0-9.]+)$/.exec(i.src)?.[1] ?? '';
          return { ...base, type: 'file', file: stored ? `attachments/${stored}` : fileName(i.title), thoughtdesk: { ...extra, src: i.src, title: i.title } };
        }
        case 'embed':
          // A link node (Obsidian shows a web address in the node too); `thoughtdesk` brings the embed card back.
          return { ...base, type: 'link', url: i.url, thoughtdesk: { ...extra, title: i.title } };
        case 'page':
          return { ...base, type: 'file', file: `${fileName(h.titleOf(i.page))}.md`, thoughtdesk: { ...extra, page: i.page } };
        case 'link':
          if (i.page) return { ...base, type: 'file', file: `${fileName(h.titleOf(i.page))}.md`, thoughtdesk: { ...extra, page: i.page } };
          return { ...base, type: 'link', url: i.url, thoughtdesk: { ...extra, title: i.title } };
        default:
          return { ...base, type: 'text', text: h.toMarkdown(i.content), thoughtdesk: { ...extra, content: i.content } };
      }
    });
  const edges = board.edges.map((e): JsonCanvasEdge => {
    const out: JsonCanvasEdge = { id: e.id, fromNode: e.fromNode, toNode: e.toNode, fromEnd: e.fromEnd, toEnd: e.toEnd };
    if (e.fromSide) out.fromSide = e.fromSide;
    if (e.toSide) out.toSide = e.toSide;
    if (e.label) out.label = e.label;
    return out;
  });
  return { nodes, edges };
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const IMAGE = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i;
/** A library file's address (sync/text.ts canonicalSrc): the only kind a picture or video card may point at. */
const fileSrc = (v: unknown) => (typeof v === 'string' && /^tdfile:\/\/localhost\/[A-Za-z0-9.]+$/.test(v) ? v : '');

/** A link card at a JSON Canvas node's place (its height fixed, its width within a link card's). */
const linkAt = (geo: { id: string; x: number; y: number; width: number; height: number }, z: number, url: string, title: string, page = '') =>
  makeItem({ ...geo, z, kind: 'link', page, url, title, height: LINK_HEIGHT, width: Math.min(480, Math.max(240, geo.width)) });

/** A JSON Canvas file as a board. Throws on something that isn't one. */
export function fromJsonCanvas(input: unknown, h: Helpers): Board {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('not a canvas');
  const doc = input as JsonCanvas;
  if ((doc.nodes !== undefined && !Array.isArray(doc.nodes)) || (doc.edges !== undefined && !Array.isArray(doc.edges))) throw new Error('not a canvas');
  // Both lists are optional ("{}" is an empty canvas), but other JSON with neither isn't one.
  if (doc.nodes === undefined && doc.edges === undefined && Object.keys(doc).length) throw new Error('not a canvas');
  const items: Item[] = [];
  const seen = new Set<string>();
  for (const [n, raw] of (doc.nodes ?? []).entries()) {
    if (!raw || typeof raw !== 'object') continue;
    const id = str(raw.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const geo = { id, x: num(raw.x, 0), y: num(raw.y, 0), width: Math.max(16, num(raw.width, 250)), height: Math.max(16, num(raw.height, 60)) };
    const x = raw.thoughtdesk && typeof raw.thoughtdesk === 'object' ? raw.thoughtdesk : null;
    const z = num(x?.z, n);
    const content = (fallback: string) => (Array.isArray(x?.content) ? (x!.content as Json[]) : h.fromMarkdown(fallback));
    // Made here: back exactly as it was.
    // ("youtube" is an embed card from before every site could be shown.)
    if (x && ['text', 'sticky', 'shape', 'image', 'video', 'embed', 'youtube', 'page', 'link'].includes(x.kind)) {
      const kind = x.kind as Item['kind'] | 'youtube';
      if (kind === 'text' || kind === 'sticky' || kind === 'shape') {
        items.push(makeItem({ ...geo, z, kind, shape: kind === 'shape' ? (x.shape === 'ellipse' ? 'ellipse' : 'rect') : '', color: kind === 'sticky' ? stickyColor(str(x.color)) : '', content: content(str(raw.text)) }));
      } else if (kind === 'image' || kind === 'video') items.push(makeItem({ ...geo, z, kind, src: fileSrc(x.src), title: str(x.title) }));
      else if (kind === 'embed' || kind === 'youtube') {
        // Only an address a card can show (providers.ts) comes back as an embed; anything else as a plain link.
        const url = str(raw.url);
        const embed = embedFor(url);
        if (embed) items.push(makeItem({ ...geo, z, kind: 'embed', url: embed.url, title: str(x.title) }));
        else items.push(linkAt(geo, z, url, str(x.title)));
      } else if (kind === 'page') items.push(makeItem({ ...geo, z, kind, page: str(x.page) }));
      else items.push(makeItem({ ...geo, z, kind: 'link', page: str(x.page), url: str(raw.url), title: str(x.title), height: LINK_HEIGHT }));
      continue;
    }
    // From another app: the nearest thing we have. A web address stays a link card ("Show
    // as Embed" in its menu shows the site in the card); nothing is fetched to import.
    const type = str(raw.type);
    if (type === 'text') {
      const color = str(raw.color);
      items.push(makeItem({ ...geo, z, kind: color ? 'sticky' : 'text', color: color ? fromCanvasColor(color) : '', content: h.fromMarkdown(str(raw.text)) }));
    } else if (type === 'link') {
      items.push(linkAt(geo, z, str(raw.url), ''));
    } else if (type === 'group') {
      // A group frames what's inside it: an outlined rectangle behind them, with its label.
      const label = str(raw.label);
      items.push(makeItem({ ...geo, z: -1000 + n, kind: 'shape', shape: 'rect', content: label ? [{ type: 'paragraph', content: [{ type: 'text', text: label }] }] : [] }));
    } else if (type === 'file') {
      // The file itself isn't in the .canvas: its name, as a note.
      const file = str(raw.file) + (str(raw.subpath) || '');
      const name = file.split('/').pop() || file;
      items.push(makeItem({ ...geo, z, kind: 'text', content: name ? [{ type: 'paragraph', content: [{ type: 'text', text: IMAGE.test(name) ? `🖼 ${name}` : isVideoFile({ name }) ? `🎬 ${name}` : `📄 ${name}` }] }] : [] }));
    }
  }
  const ids = new Set(items.map((i) => i.id));
  const edges: Edge[] = [];
  const seenEdges = new Set<string>();
  for (const raw of doc.edges ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const from = str(raw.fromNode);
    const to = str(raw.toNode);
    const id = str(raw.id);
    if (!id || seenEdges.has(id) || !ids.has(from) || !ids.has(to) || from === to) continue;
    seenEdges.add(id);
    const side = (s: unknown) => (SIDES.includes(s as Side) ? (s as Side) : '');
    const end = (v: unknown, d: 'none' | 'arrow') => (v === 'none' || v === 'arrow' ? v : d);
    edges.push(
      makeEdge({
        id,
        fromNode: from,
        toNode: to,
        fromSide: side(raw.fromSide),
        toSide: side(raw.toSide),
        fromEnd: end(raw.fromEnd, 'none'),
        toEnd: end(raw.toEnd, 'arrow'),
        label: str(raw.label),
      }),
    );
  }
  return { items, edges };
}
