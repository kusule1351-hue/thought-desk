/**
 * A canvas's items and connectors, and how they're kept in a page body (editor
 * JSON whose children are canvasItem and canvasEdge nodes, see nodes.ts and
 * docs/canvas.md). Field names follow JSON Canvas 1.0, so export and import
 * (jsoncanvas.ts) map one to one. Items are never changed in place: an edit
 * makes a new object, so undo keeps references and Svelte redraws one item.
 */
import { EDGE_DEFAULTS, ITEM_DEFAULTS } from './nodes';

export interface Json {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: Json[];
  marks?: Json[];
  text?: string;
}

/** `embed`: a web page or a site's player shown in the card (providers.ts). Boards from before it say `youtube`, read as `embed`. */
export type ItemKind = 'text' | 'sticky' | 'shape' | 'image' | 'video' | 'embed' | 'page' | 'link';
export type Side = 'top' | 'right' | 'bottom' | 'left';
export type End = 'none' | 'arrow';
export type ShapeKind = 'rect' | 'ellipse';

export interface Item {
  id: string;
  kind: ItemKind;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Stacking: higher is in front. */
  z: number;
  /** A sticky note's colour, by name (colors.ts); '' is the default. */
  color: string;
  /** Shapes: 'rect' or 'ellipse'. */
  shape: ShapeKind | '';
  /** Pictures and video files: `tdfile://localhost/<stored>`. */
  src: string;
  /** A page preview's page, or a link card's database. */
  page: string;
  /** A link card's web address; an embed card's (the address a browser would open, providers.ts). */
  url: string;
  /** A link card's title; a picture's or video's description. */
  title: string;
  /** Rich text (text, sticky, a shape's label): editor blocks. */
  content: Json[];
}

export interface Edge {
  id: string;
  fromNode: string;
  /** '' = the side facing the other item, worked out when drawn. */
  fromSide: Side | '';
  fromEnd: End;
  toNode: string;
  toSide: Side | '';
  toEnd: End;
  color: string;
  label: string;
}

export interface Board {
  items: Item[];
  edges: Edge[];
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export const KINDS: ItemKind[] = ['text', 'sticky', 'shape', 'image', 'video', 'embed', 'page', 'link'];

/** An item kind as stored, older names read as today's: a YouTube card (before every site could be shown) is an embed. */
export function kindOf(v: unknown): ItemKind {
  return v === 'youtube' ? 'embed' : oneOf(v, KINDS, 'text');
}
export const SIDES: Side[] = ['top', 'right', 'bottom', 'left'];

/** Kinds whose content is rich text someone types. */
export function hasText(kind: ItemKind): boolean {
  return kind === 'text' || kind === 'sticky' || kind === 'shape';
}

/** The size a new item of a kind starts at (docs/canvas.md, Design). A text card's height follows its words. */
export function defaultSize(kind: ItemKind, _shape: ShapeKind | '' = ''): { width: number; height: number } {
  switch (kind) {
    case 'sticky':
      return { width: 176, height: 176 };
    case 'shape':
      return { width: 160, height: 96 };
    case 'image':
      return { width: 320, height: 276 };
    case 'video':
      return { width: 480, height: 270 + CAPTION };
    case 'embed':
      return { width: 640, height: 480 + CAPTION };
    case 'page':
      return { width: 320, height: 196 };
    case 'link':
      return { width: 320, height: LINK_HEIGHT };
    default:
      return { width: 260, height: 64 };
  }
}

/** A link card's height: fixed. */
export const LINK_HEIGHT = 72;
/** A picture's caption row, inside its card. */
export const CAPTION = 36;

/** The smallest an item can be resized to (and, for links, the largest width). */
export function sizeLimits(kind: ItemKind): { minW: number; minH: number; maxW: number } {
  switch (kind) {
    case 'sticky':
      return { minW: 120, minH: 120, maxW: Infinity };
    case 'image':
      return { minW: 64, minH: 64, maxW: Infinity };
    case 'video':
    case 'embed':
      return { minW: 160, minH: 90 + CAPTION, maxW: Infinity };
    case 'page':
      return { minW: 220, minH: 120, maxW: Infinity };
    case 'link':
      return { minW: 240, minH: LINK_HEIGHT, maxW: 480 };
    case 'shape':
      return { minW: 48, minH: 48, maxW: Infinity };
    default:
      return { minW: 120, minH: 24, maxW: Infinity };
  }
}

/**
 * A fresh id: 12 characters of base 36. Never a UUID: Rust reads every UUID in
 * a body as a link (backlinks), and duplicating a page rewrites the ones it knows.
 */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : d);
const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (list.includes(v as T) ? (v as T) : d);

/** An item with every field present and of the right type (a kind from an older version read as today's, see kindOf). */
export function makeItem(fields: Partial<Item> & { kind: ItemKind }): Item {
  const kind = kindOf(fields.kind);
  const size = defaultSize(kind, fields.shape ?? '');
  return {
    id: fields.id || newId(),
    kind,
    x: num(fields.x, 0),
    y: num(fields.y, 0),
    width: Math.max(16, num(fields.width, size.width)),
    height: Math.max(16, num(fields.height, size.height)),
    z: num(fields.z, 0),
    color: str(fields.color, ''),
    shape: kind === 'shape' ? oneOf(fields.shape, ['rect', 'ellipse'] as const, 'rect') : '',
    src: str(fields.src, ''),
    page: str(fields.page, ''),
    url: str(fields.url, ''),
    title: str(fields.title, ''),
    content: Array.isArray(fields.content) ? fields.content : [],
  };
}

export function makeEdge(fields: Partial<Edge> & { fromNode: string; toNode: string }): Edge {
  return {
    id: fields.id || newId(),
    fromNode: fields.fromNode,
    fromSide: oneOf(fields.fromSide, ['', ...SIDES] as const, ''),
    fromEnd: oneOf(fields.fromEnd, ['none', 'arrow'] as const, 'none'),
    toNode: fields.toNode,
    toSide: oneOf(fields.toSide, ['', ...SIDES] as const, ''),
    toEnd: oneOf(fields.toEnd, ['none', 'arrow'] as const, 'arrow'),
    color: str(fields.color, ''),
    label: str(fields.label, ''),
  };
}

// ------------------------------------------------------------------ the body

/** A stored body as a board; anything it can't read is left out (an empty board for a body that isn't one). */
export function parseBody(content: string): Board {
  if (!content) return { items: [], edges: [] };
  try {
    return fromDoc(JSON.parse(content) as Json);
  } catch {
    return { items: [], edges: [] };
  }
}

/** A board from editor JSON (a stored body, or what a synced document says). */
export function fromDoc(doc: Json): Board {
  const items: Item[] = [];
  const edges: Edge[] = [];
  const seen = new Set<string>();
  for (const node of doc?.content ?? []) {
    const a = node.attrs ?? {};
    const id = str(a.id, '');
    if (!id || seen.has(id)) continue;
    if (node.type === 'canvasItem') {
      seen.add(id);
      items.push(makeItem({ ...(a as Partial<Item>), id, kind: kindOf(a.kind), content: node.content ?? [] }));
    } else if (node.type === 'canvasEdge') {
      seen.add(id);
      edges.push(makeEdge({ ...(a as Partial<Edge>), id, fromNode: str(a.fromNode, ''), toNode: str(a.toNode, '') }));
    }
  }
  // A connector whose item is gone (deleted on another computer) isn't drawn.
  const ids = new Set(items.map((i) => i.id));
  return { items, edges: edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode) && e.fromNode !== e.toNode) };
}

/** The board as editor JSON: items in their order, then connectors. Every attribute is written (sync compares them). */
export function toDoc(board: Board): Json {
  const items = board.items.map((i): Json => {
    const attrs: Record<string, unknown> = {};
    for (const key of Object.keys(ITEM_DEFAULTS) as (keyof typeof ITEM_DEFAULTS)[]) attrs[key] = i[key];
    return i.content.length ? { type: 'canvasItem', attrs, content: i.content } : { type: 'canvasItem', attrs };
  });
  const edges = board.edges.map((e): Json => {
    const attrs: Record<string, unknown> = {};
    for (const key of Object.keys(EDGE_DEFAULTS) as (keyof typeof EDGE_DEFAULTS)[]) attrs[key] = e[key];
    return { type: 'canvasEdge', attrs };
  });
  return { type: 'doc', content: [...items, ...edges] };
}

export function serialize(board: Board): string {
  return JSON.stringify(toDoc(board));
}

/** Plain text of rich text blocks, a block to a line. */
export function plainText(content: Json[]): string {
  const walk = (n: Json): string => {
    if (n.text) return n.text;
    if (n.type === 'hardBreak') return '\n';
    const inner = (n.content ?? []).map(walk);
    return n.type?.endsWith('List') || n.type === 'listItem' || n.type === 'blockquote' ? inner.join('\n') : inner.join('');
  };
  return content.map(walk).join('\n');
}

/** What search finds a canvas by: every item's words, and every connector's label. */
export function boardText(board: Board): string {
  const lines: string[] = [];
  for (const i of [...board.items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (i.kind === 'link' || i.kind === 'embed') lines.push(i.title, i.url);
    if (i.kind === 'image' || i.kind === 'video') lines.push(i.title);
    const text = plainText(i.content);
    if (text) lines.push(text);
  }
  for (const e of board.edges) lines.push(e.label);
  return lines.filter((l) => l.trim()).join('\n');
}

/** A typed or pasted address as a full one ("example.com" → "https://example.com"); "" if it isn't one. */
export function normalizeUrl(raw: string): string {
  const s = raw.trim();
  if (!s || /\s/.test(s)) return '';
  const full = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : /^[\w-]+(\.[\w-]+)+(\/|$|:\d)/.test(s) ? `https://${s}` : '';
  if (!full) return '';
  try {
    const u = new URL(full);
    return u.protocol === 'http:' || u.protocol === 'https:' || u.protocol === 'mailto:' ? u.href : '';
  } catch {
    return '';
  }
}

/** A link's host without "www." (what a link card shows when it has no title). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

// ------------------------------------------------------------------ geometry

export function rectOf(i: Rect): Rect {
  return { x: i.x, y: i.y, width: i.width, height: i.height };
}

export function intersects(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

export function contains(r: Rect, p: Point): boolean {
  return p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;
}

/** The smallest rectangle around them all, or null for none. */
export function bounds(rects: Rect[]): Rect | null {
  if (!rects.length) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.width);
    y1 = Math.max(y1, r.y + r.height);
  }
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

const center = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });

/** The middle of one side of a box. */
export function anchor(r: Rect, side: Side): Point {
  switch (side) {
    case 'top':
      return { x: r.x + r.width / 2, y: r.y };
    case 'bottom':
      return { x: r.x + r.width / 2, y: r.y + r.height };
    case 'left':
      return { x: r.x, y: r.y + r.height / 2 };
    default:
      return { x: r.x + r.width, y: r.y + r.height / 2 };
  }
}

const NORMAL: Record<Side, Point> = { top: { x: 0, y: -1 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 }, right: { x: 1, y: 0 } };

/** The sides of two boxes that face each other. */
export function facingSides(a: Rect, b: Rect): [Side, Side] {
  const ca = center(a);
  const cb = center(b);
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  const horizontal = Math.abs(dx) / ((a.width + b.width) / 2 || 1) > Math.abs(dy) / ((a.height + b.height) / 2 || 1);
  if (horizontal) return dx >= 0 ? ['right', 'left'] : ['left', 'right'];
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom'];
}

/** The side of a box that faces a point. */
export function sideToward(r: Rect, p: Point): Side {
  return facingSides(r, { x: p.x, y: p.y, width: 0, height: 0 })[0];
}

export interface Curve {
  /** Start, the two control points, end (a cubic Bézier). */
  p0: Point;
  c1: Point;
  c2: Point;
  p1: Point;
  fromSide: Side;
  toSide: Side;
}

/** How far outside a card's edge a connector starts and ends, so it never touches the card's shadow. */
export const GAP = 4;

/**
 * The curve of a connector from box `a` to box `b` (or to a loose point,
 * while one is being drawn): a cubic Bézier whose handles run straight out of
 * each side, k = clamp(0.45 × distance, 48, 160) long.
 */
export function curve(a: Rect, b: Rect | Point, fromSide: Side | '', toSide: Side | ''): Curve {
  const box = 'width' in b ? b : { x: b.x, y: b.y, width: 0, height: 0 };
  const [fa, tb] = facingSides(a, box);
  const fs = fromSide || fa;
  const ts = toSide || ('width' in b ? tb : (({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' }) as const)[fs]);
  const n0 = NORMAL[fs];
  const n1 = NORMAL[ts];
  const a0 = anchor(a, fs);
  const p0 = { x: a0.x + n0.x * GAP, y: a0.y + n0.y * GAP };
  const b1 = 'width' in b ? anchor(b, ts) : { x: b.x, y: b.y };
  const p1 = 'width' in b ? { x: b1.x + n1.x * GAP, y: b1.y + n1.y * GAP } : b1;
  const k = Math.max(48, Math.min(160, Math.hypot(p1.x - p0.x, p1.y - p0.y) * 0.45));
  return { p0, c1: { x: p0.x + n0.x * k, y: p0.y + n0.y * k }, c2: { x: p1.x + n1.x * k, y: p1.y + n1.y * k }, p1, fromSide: fs, toSide: ts };
}

/** A point along a curve, t from 0 to 1. */
export function pointAt(c: Curve, t: number): Point {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return { x: a * c.p0.x + b * c.c1.x + d * c.c2.x + e * c.p1.x, y: a * c.p0.y + b * c.c1.y + d * c.c2.y + e * c.p1.y };
}

/** The squared distance from a point to a curve (sampled), for hit testing. */
export function distanceToCurve(c: Curve, p: Point): number {
  let best = Infinity;
  for (let i = 0; i <= 24; i++) {
    const q = pointAt(c, i / 24);
    best = Math.min(best, (q.x - p.x) ** 2 + (q.y - p.y) ** 2);
  }
  return Math.sqrt(best);
}

export function curvePath(c: Curve): string {
  const f = (p: Point) => `${round2(p.x)} ${round2(p.y)}`;
  return `M ${f(c.p0)} C ${f(c.c1)}, ${f(c.c2)}, ${f(c.p1)}`;
}

/** The point halfway along a curve (where its label goes). */
export function midpoint(c: Curve): Point {
  return { x: (c.p0.x + 3 * c.c1.x + 3 * c.c2.x + c.p1.x) / 8, y: (c.p0.y + 3 * c.c1.y + 3 * c.c2.y + c.p1.y) / 8 };
}

/** An open chevron at `tip`, pointing away from `from`: two 9px arms at ±28° (stroked, not filled). */
export function arrowHead(tip: Point, from: Point, size = 9): string {
  const a = Math.atan2(tip.y - from.y, tip.x - from.x);
  const s = (28 * Math.PI) / 180;
  const l = { x: tip.x - size * Math.cos(a - s), y: tip.y - size * Math.sin(a - s) };
  const r = { x: tip.x - size * Math.cos(a + s), y: tip.y - size * Math.sin(a + s) };
  return `M ${round2(l.x)} ${round2(l.y)} L ${round2(tip.x)} ${round2(tip.y)} L ${round2(r.x)} ${round2(r.y)}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The box a connector's curve stays within (for culling). */
export function curveBounds(c: Curve): Rect {
  return bounds([c.p0, c.c1, c.c2, c.p1].map((p) => ({ x: p.x, y: p.y, width: 0, height: 0 })))!;
}

/** Items in reading order: top to bottom, then left to right (Tab's order). */
export function readingOrder(items: Item[]): Item[] {
  return [...items].sort((a, b) => Math.round(a.y / 24) - Math.round(b.y / 24) || a.x - b.x || a.y - b.y);
}

/** The nearest item in a direction from a box (arrow keys between items): ahead counts, sideways counts double. */
export function nearestInDirection(items: Item[], from: Rect, dir: 'left' | 'right' | 'up' | 'down', skip: string): Item | null {
  const c = center(from);
  let best: Item | null = null;
  let bestScore = Infinity;
  for (const i of items) {
    if (i.id === skip) continue;
    const p = center(i);
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const ahead = dir === 'left' ? -dx : dir === 'right' ? dx : dir === 'up' ? -dy : dy;
    const side = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);
    if (ahead <= 1) continue;
    const score = ahead + side * 2;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

export function maxZ(items: Item[]): number {
  return items.reduce((m, i) => Math.max(m, i.z), 0);
}

export function minZ(items: Item[]): number {
  return items.reduce((m, i) => Math.min(m, i.z), 0);
}

/** Copies of items (and the connectors among them) with fresh ids, moved by (dx, dy). */
export function cloneWithNewIds(items: Item[], edges: Edge[], dx: number, dy: number, z0: number): Board {
  const ids = new Map(items.map((i) => [i.id, newId()]));
  const order = [...items].sort((a, b) => a.z - b.z);
  return {
    items: order.map((i, n) => ({ ...i, id: ids.get(i.id)!, x: i.x + dx, y: i.y + dy, z: z0 + n })),
    edges: edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)).map((e) => ({ ...e, id: newId(), fromNode: ids.get(e.fromNode)!, toNode: ids.get(e.toNode)! })),
  };
}
