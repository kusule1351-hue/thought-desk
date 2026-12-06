/**
 * Snapping a moving box to other items, and what shows it (docs/canvas.md,
 * Design): edges and centres line up within 6 screen px, and a gap can match
 * a gap already on the board. Guides are 1px lines across the aligned items
 * plus 16px each end, with an 8px tick at each aligned edge; equal gaps get a
 * bracket each and the gap's size in a pill. All in world units; the caller
 * passes the threshold and the 16px as world lengths for the zoom.
 */
import type { Rect } from './model';

export interface Guide {
  /** 'x': a vertical line at x = at; 'y': a horizontal one at y = at. */
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
  /** Where the aligned edges meet the line (along it). */
  ticks: number[];
}

export interface Gap {
  /** 'x': a horizontal bracket from `from` to `to` at height `at`; 'y': a vertical one. */
  axis: 'x' | 'y';
  from: number;
  to: number;
  at: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
  gaps: Gap[];
  /** The matched gap's size (for the pill), or null. */
  gap: number | null;
}

/** Gaps between neighbours already on the board, worked out once when a drag starts. */
export type Spacing = (Gap & { size: number })[];

const stops = (start: number, size: number) => [start, start + size / 2, start + size];
const overlapY = (a: Rect, b: Rect) => a.y < b.y + b.height && b.y < a.y + a.height;
const overlapX = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width;
const lined = (axis: 'x' | 'y', a: Rect, b: Rect) => (axis === 'x' ? overlapY(a, b) : overlapX(a, b));
const startOf = (axis: 'x' | 'y', r: Rect) => (axis === 'x' ? r.x : r.y);
const endOf = (axis: 'x' | 'y', r: Rect) => (axis === 'x' ? r.x + r.width : r.y + r.height);
const round = (n: number) => Math.round(n * 100) / 100;

/** Where a bracket between two lined-up boxes is drawn: across the middle of their overlap. */
function across(axis: 'x' | 'y', a: Rect, b: Rect): number {
  const lo = axis === 'x' ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
  const hi = axis === 'x' ? Math.min(a.y + a.height, b.y + b.height) : Math.min(a.x + a.width, b.x + b.width);
  return (lo + hi) / 2;
}

/** The gap between each item and its nearest neighbour to the right, and below. */
export function spacing(others: Rect[]): Spacing {
  const out: Spacing = [];
  for (const axis of ['x', 'y'] as const) {
    for (const a of others) {
      let next: Rect | null = null;
      for (const b of others) {
        if (b === a || !lined(axis, a, b) || startOf(axis, b) < endOf(axis, a)) continue;
        if (!next || startOf(axis, b) < startOf(axis, next)) next = b;
      }
      if (!next) continue;
      const size = round(startOf(axis, next) - endOf(axis, a));
      if (size > 0) out.push({ axis, from: endOf(axis, a), to: startOf(axis, next), at: across(axis, a, next), size });
    }
  }
  return out;
}

interface Candidate {
  delta: number;
  kind: 'align' | 'gap';
  at?: number;
  gap?: number;
}

/** How far to nudge `box` so it lines up with `others` (within `threshold`), and what to draw. `ext` is 16 screen px in world units. */
export function snap(box: Rect, others: Rect[], threshold: number, space: Spacing | null, ext = 16): SnapResult {
  const bx = best(candidates(box, others, threshold, space, 'x'));
  const by = best(candidates(box, others, threshold, space, 'y'));
  const dx = bx?.delta ?? 0;
  const dy = by?.delta ?? 0;
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  const guides: Guide[] = [];
  const gaps: Gap[] = [];
  let gap: number | null = null;
  for (const [axis, c] of [
    ['x', bx],
    ['y', by],
  ] as const) {
    if (!c) continue;
    if (c.kind === 'align') guides.push(guide(axis, c.at!, moved, others, ext));
    else {
      gap = c.gap!;
      gaps.push(...equalGaps(axis, moved, others, c.gap!, space));
    }
  }
  return { dx, dy, guides, gaps, gap };
}

/** Snapping one edge being dragged (a resize): the nearest edge or centre of another item. */
export function snapEdge(axis: 'x' | 'y', at: number, box: Rect, others: Rect[], threshold: number, ext = 16): { delta: number; guide: Guide | null } {
  let bestD = Infinity;
  let line = 0;
  for (const o of others) {
    for (const s of axis === 'x' ? stops(o.x, o.width) : stops(o.y, o.height)) {
      const d = s - at;
      if (Math.abs(d) <= threshold && Math.abs(d) < Math.abs(bestD)) {
        bestD = d;
        line = s;
      }
    }
  }
  if (bestD === Infinity) return { delta: 0, guide: null };
  // `box` is the resized box before the nudge; the guide spans it anyway (the nudge is a few px).
  return { delta: bestD, guide: guide(axis, line, box, others, ext) };
}

/** The nearest candidate; on a tie, lining up wins over spacing. */
function best(list: Candidate[]): Candidate | null {
  let out: Candidate | null = null;
  for (const c of list) {
    if (!out) out = c;
    else if (Math.abs(c.delta) < Math.abs(out.delta) - 0.01) out = c;
    else if (Math.abs(c.delta) <= Math.abs(out.delta) + 0.01 && c.kind === 'align' && out.kind === 'gap') out = c;
  }
  return out;
}

/** The neighbours just before and after a box on its row (axis x) or column (axis y). */
function neighbours(axis: 'x' | 'y', box: Rect, others: Rect[], slack: number): { before: Rect | null; after: Rect | null } {
  let before: Rect | null = null;
  let after: Rect | null = null;
  for (const o of others) {
    if (!lined(axis, box, o)) continue;
    if (endOf(axis, o) <= startOf(axis, box) + slack && (!before || endOf(axis, o) > endOf(axis, before))) before = o;
    if (startOf(axis, o) >= endOf(axis, box) - slack && (!after || startOf(axis, o) < startOf(axis, after))) after = o;
  }
  return { before, after };
}

function candidates(box: Rect, others: Rect[], threshold: number, space: Spacing | null, axis: 'x' | 'y'): Candidate[] {
  const out: Candidate[] = [];
  const pos = startOf(axis, box);
  const size = axis === 'x' ? box.width : box.height;
  const mine = stops(pos, size);
  for (const o of others) {
    for (const b of axis === 'x' ? stops(o.x, o.width) : stops(o.y, o.height)) {
      for (const a of mine) {
        const d = b - a;
        if (Math.abs(d) <= threshold) out.push({ delta: d, kind: 'align', at: b });
      }
    }
  }
  // Equal spacing: halfway between the neighbours, or a gap that's already on the board.
  const { before, after } = neighbours(axis, box, others, threshold);
  if (before && after) {
    const centred = (endOf(axis, before) + startOf(axis, after) - size) / 2;
    const g = centred - endOf(axis, before);
    if (g > 0 && Math.abs(centred - pos) <= threshold) out.push({ delta: centred - pos, kind: 'gap', gap: round(g) });
  }
  for (const s of space ?? []) {
    if (s.axis !== axis) continue;
    if (before) {
      const want = endOf(axis, before) + s.size;
      if (Math.abs(want - pos) <= threshold) out.push({ delta: want - pos, kind: 'gap', gap: s.size });
    }
    if (after) {
      const want = startOf(axis, after) - s.size - size;
      if (Math.abs(want - pos) <= threshold) out.push({ delta: want - pos, kind: 'gap', gap: s.size });
    }
  }
  return out;
}

/** The guide for a line: across everything whose edge or centre sits on it, plus `ext` each end. */
function guide(axis: 'x' | 'y', at: number, box: Rect, others: Rect[], ext: number): Guide {
  const on = (r: Rect) => (axis === 'x' ? stops(r.x, r.width) : stops(r.y, r.height)).some((s) => Math.abs(s - at) < 0.5);
  let from = Infinity;
  let to = -Infinity;
  const ticks: number[] = [];
  for (const r of [box, ...others.filter(on)]) {
    const a = axis === 'x' ? r.y : r.x;
    const b = a + (axis === 'x' ? r.height : r.width);
    from = Math.min(from, a);
    to = Math.max(to, b);
    ticks.push(a, b);
  }
  return { axis, at, from: from - ext, to: to + ext, ticks };
}

/** The box's own gaps of size `g`, and every other gap of that size on the board. */
function equalGaps(axis: 'x' | 'y', box: Rect, others: Rect[], g: number, space: Spacing | null): Gap[] {
  const out: Gap[] = [];
  const { before, after } = neighbours(axis, box, others, 0.5);
  if (before && Math.abs(startOf(axis, box) - endOf(axis, before) - g) < 0.5) out.push({ axis, from: endOf(axis, before), to: startOf(axis, box), at: across(axis, before, box) });
  if (after && Math.abs(startOf(axis, after) - endOf(axis, box) - g) < 0.5) out.push({ axis, from: endOf(axis, box), to: startOf(axis, after), at: across(axis, box, after) });
  for (const s of space ?? []) if (s.axis === axis && Math.abs(s.size - g) < 0.5) out.push({ axis: s.axis, from: s.from, to: s.to, at: s.at });
  return out;
}
