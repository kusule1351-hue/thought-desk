/**
 * Dragging Plan's cards and columns (docs/plan.md).
 *
 * A card picked up lifts out of its column, tilted a little and with a deeper
 * shadow, and follows the pointer; a gap as tall as it opens where it would
 * land, and the cards around slide to make room. Let go, it settles into the
 * gap. Columns go the same way along the board, by their header.
 *
 * What's dragged stays where it is in the page, hidden: it *is* the gap, moved
 * along as the pointer goes (so nothing is taken out and put back, and a column
 * keeps its scroll and anything typed). Only in another column does a card's
 * gap stand in for it. On letting go the move is made first, then the copy
 * that followed the pointer flies to where the real one now is, and the two
 * swap in one go: there's never a frame with both or neither.
 *
 * Pointer events, not the browser's drag and drop (see tab-drag.svelte.ts):
 * a press becomes a drag once it has moved 4px, so a click still opens the
 * card; only then is the pointer captured, by the board. The pointer's moves
 * are taken once a frame. Esc, a cancelled pointer or the window losing focus
 * put it back. Near an edge the board (or the column) scrolls. One drop is one
 * change to undo (plan.svelte.ts).
 */
import { flushSync } from 'svelte';
import { plan } from './plan.svelte';

/** How far a press moves before it's a drag. */
const THRESHOLD = 4;
/** How near an edge the pointer is when scrolling starts, and the fastest it goes (px a frame). */
const EDGE = 48;
const SPEED = 14;
/** --dur-slow: the settle. Its end is also waited for this long (and a little), in case no transitionend comes. */
const SETTLE_MS = 320;
export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The copy's lift (the design spec): a card tilts and grows a little, a column only tilts. */
const LIFT = {
  card: { rotate: '1.2deg', scale: '1.02', background: '' },
  column: { rotate: '0.6deg', scale: '1', background: 'var(--bg-elevated)' },
};

/**
 * What's being dragged, for the board's look: the gap's height (a card's;
 * a column's gap is the column itself), and where it is: in a column before a
 * card (null: at the end), or at a place among the columns. `dropping` while
 * the move is made, so a gap that goes then goes at once.
 */
export const planDrag = $state<{
  kind: 'card' | 'column' | null;
  id: string | null;
  size: number;
  column: string | null;
  before: string | null;
  index: number;
  dropping: boolean;
}>({ kind: null, id: null, size: 0, column: null, before: null, index: 0, dropping: false });

let swallow = false;
/** Whether this click ends a drag, so it mustn't also open the card. */
export function tookClick(): boolean {
  const was = swallow;
  swallow = false;
  return was;
}

/** A drag that's settling: the next waits for it. */
let busy = false;

/** A card pressed: a drag, if the pointer moves far enough before it's let go. */
export function pressCard(e: PointerEvent, board: HTMLElement, id: string) {
  // Now: the event's currentTarget is gone once it has been handled.
  const el = e.currentTarget as HTMLElement;
  press(e, board, (start) => new CardDrag(el, board, id, start));
}

/** A column's header pressed: the column moves along the board. */
export function pressColumn(e: PointerEvent, board: HTMLElement, id: string) {
  const lane = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-lane]');
  if (!lane) return;
  press(e, board, (start) => new ColumnDrag(lane, board, id, start));
}

interface Drag {
  move(x: number, y: number): void;
  scroll(): void;
  drop(): void;
  cancel(): void;
}

function press(e: PointerEvent, board: HTMLElement, make: (start: { x: number; y: number }) => Drag) {
  swallow = false;
  if (e.button !== 0 || !e.isPrimary || planDrag.kind || busy) return;
  // Not the controls inside it: the round check, a menu button, a field.
  if ((e.target as Element).closest('button, input, textarea, select, a, [contenteditable]')) return;
  const start = { x: e.clientX, y: e.clientY };
  let drag: Drag | null = null;
  let frame = 0;
  /** The pointer's latest place, not yet taken (moves come faster than frames). */
  let next: { x: number; y: number } | null = null;

  const take = () => {
    if (!drag || !next) return;
    const p = next;
    next = null;
    drag.move(p.x, p.y);
  };
  const loop = () => {
    take();
    drag?.scroll();
    frame = requestAnimationFrame(loop);
  };
  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!drag) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < THRESHOLD) return;
      try {
        board.setPointerCapture(e.pointerId);
      } catch {
        // A pointer that's already gone: the drag still runs on the window's events.
      }
      // Text isn't selected while dragging.
      window.getSelection()?.removeAllRanges();
      drag = make(start);
      frame = requestAnimationFrame(loop);
    }
    ev.preventDefault();
    next = { x: ev.clientX, y: ev.clientY };
  };
  const finish = (drop: boolean) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', key, true);
    board.removeEventListener('lostpointercapture', cancel);
    cancelAnimationFrame(frame);
    if (!drag) return;
    // Where it was let go counts, even if no frame came since.
    if (drop) take();
    try {
      if (board.hasPointerCapture(e.pointerId)) board.releasePointerCapture(e.pointerId);
    } catch {
      // Gone already.
    }
    // The click that follows letting go is the drag's, not one that opens the card.
    swallow = true;
    const release = () => setTimeout(() => (swallow = false));
    if (drop) release();
    else window.addEventListener('pointerup', release, { once: true, capture: true });
    const d = drag;
    drag = null;
    if (drop) d.drop();
    else d.cancel();
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId === e.pointerId) finish(true);
  };
  const cancel = () => finish(false);
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !drag) return;
    ev.preventDefault();
    ev.stopPropagation();
    finish(false);
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', key, true);
  board.addEventListener('lostpointercapture', cancel);
}

/** How fast to scroll for a pointer at `p` in [lo, hi]: toward the nearer edge, faster nearer it. */
function speed(p: number, lo: number, hi: number): number {
  if (hi - lo < EDGE * 2) return 0;
  if (p < lo + EDGE) return -SPEED * Math.min(1, (lo + EDGE - p) / EDGE);
  if (p > hi - EDGE) return SPEED * Math.min(1, (p - (hi - EDGE)) / EDGE);
  return 0;
}

/**
 * Where an element sits in the layout, in the viewport, leaving out transforms:
 * a gap still sliding (animate:flip) is measured where it will stop, not where
 * it's shown. Through its offset parents up to the board, each one's scroll taken off.
 */
function placed(el: HTMLElement, root: HTMLElement): { left: number; top: number } {
  let left = 0;
  let top = 0;
  let x: HTMLElement | null = el;
  while (x && x !== root) {
    left += x.offsetLeft;
    top += x.offsetTop;
    const p = x.offsetParent as HTMLElement | null;
    if (!p) break;
    if (p !== root) {
      left += p.clientLeft - p.scrollLeft;
      top += p.clientTop - p.scrollTop;
    }
    x = p;
  }
  if (x !== root) {
    // Not under the board after all: as shown.
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top };
  }
  const r = root.getBoundingClientRect();
  return { left: r.left + root.clientLeft - root.scrollLeft + left, top: r.top + root.clientTop - root.scrollTop + top };
}

/**
 * Where the board will rest once its snapping is back on (it's off during a
 * drag): the nearest column start within a third of its width, as Chromium's
 * proximity snapping picks, or where it is. Turned back on anywhere else, it
 * would jump there in one frame.
 */
function snapPoint(board: HTMLElement): number {
  const now = board.scrollLeft;
  const max = board.scrollWidth - board.clientWidth;
  const pad = parseFloat(getComputedStyle(board).scrollPaddingLeft) || 0;
  let best = now;
  let gap = Infinity;
  for (const area of board.firstElementChild?.children ?? []) {
    if (!(area instanceof HTMLElement) || !getComputedStyle(area).scrollSnapAlign.includes('start')) continue;
    const p = Math.max(0, Math.min(max, placed(area, board).left - board.getBoundingClientRect().left - board.clientLeft + now - pad));
    if (Math.abs(p - now) < gap) {
      gap = Math.abs(p - now);
      best = p;
    }
  }
  return gap <= board.clientWidth / 3 ? Math.round(best) : now;
}

/** Scrolls the board to `to` over the settle, eased like it. */
function glide(board: HTMLElement, to: number) {
  const from = board.scrollLeft;
  if (Math.abs(to - from) < 1) return;
  const start = performance.now();
  const step = (t: number) => {
    const k = Math.min(1, (t - start) / SETTLE_MS);
    board.scrollLeft = from + (to - from) * (1 - (1 - k) ** 3);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/**
 * A copy of what's dragged that follows the pointer, above everything: a
 * holder we own, moved with transform, around a copy of the element that
 * keeps its look. The copy's own rules (scoped to its component, so stronger
 * than any here) would bring their own transitions, and the lift needs others:
 * those are set on it directly.
 */
function ghostOf(el: HTMLElement, r: DOMRect, kind: 'card' | 'column'): { ghost: HTMLElement; body: HTMLElement } {
  const ghost = document.createElement('div');
  ghost.className = `plan-ghost plan-ghost-${kind}`;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  Object.assign(ghost.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  const body = el.cloneNode(true) as HTMLElement;
  body.removeAttribute('id');
  for (const x of body.querySelectorAll('[id]')) x.removeAttribute('id');
  // How it was, not how it looks while chosen or hovered.
  body.classList.remove('selected', 'over');
  body.classList.add('plan-ghost-body');
  // It fills its holder: its own width (a column's is --lane-w, set only on the board) doesn't reach here.
  Object.assign(body.style, { width: '100%', height: '100%', maxHeight: 'none', margin: '0' });
  body.style.transition = still()
    ? 'none'
    : ['rotate', 'scale', 'box-shadow', 'background-color'].map((p) => `${p} var(--dur) var(--ease-out)`).join(', ');
  ghost.append(body);
  document.body.append(ghost);
  // A copy starts scrolled to the top: a column's cards show as they were.
  const from = el.querySelectorAll<HTMLElement>('[data-cards]');
  body.querySelectorAll<HTMLElement>('[data-cards]').forEach((list, i) => (list.scrollTop = from[i]?.scrollTop ?? 0));
  document.documentElement.classList.add('plan-dragging');
  return { ghost, body };
}

abstract class Base implements Drag {
  x: number;
  y: number;
  readonly ghost: HTMLElement;
  readonly body: HTMLElement;
  readonly rect: DOMRect;

  constructor(
    readonly el: HTMLElement,
    readonly board: HTMLElement,
    readonly id: string,
    readonly start: { x: number; y: number },
    readonly kind: 'card' | 'column',
  ) {
    this.x = start.x;
    this.y = start.y;
    this.rect = el.getBoundingClientRect();
    ({ ghost: this.ghost, body: this.body } = ghostOf(el, this.rect, kind));
    plan.dragging = true;
    // Lifted in the next frame, so it's seen to lift; at once, and without the tilt, for reduced motion.
    if (still()) this.lift();
    else requestAnimationFrame(() => this.ghost.isConnected && !this.ghost.classList.contains('settling') && this.lift());
  }

  lift() {
    const l = LIFT[this.kind];
    this.ghost.classList.add('lifted');
    Object.assign(this.body.style, {
      rotate: still() ? '' : l.rotate,
      scale: still() ? '' : l.scale,
      boxShadow: 'var(--shadow-lift)',
      background: l.background,
    });
  }

  abstract target(): void;
  abstract commit(): void;
  /** Where it was picked up: a cancel goes back there. */
  abstract home(): void;
  /** The element it lands as: itself, still hidden in its gap. */
  abstract real(): HTMLElement | null;

  move(x: number, y: number) {
    this.x = x;
    this.y = y;
    this.place(x - this.start.x, y - this.start.y);
    this.target();
  }

  place(dx: number, dy: number) {
    this.ghost.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
  }

  /** Near the board's sides it scrolls along; near a column's top or bottom, that column scrolls. */
  scroll() {
    const b = this.board.getBoundingClientRect();
    const dx = speed(this.x, b.left, b.right);
    let moved = false;
    if (dx && this.y >= b.top && this.y <= b.bottom) {
      const before = this.board.scrollLeft;
      this.board.scrollLeft += dx;
      moved = this.board.scrollLeft !== before;
    }
    const list = this.listAt();
    if (list) {
      const r = list.getBoundingClientRect();
      const dy = this.x >= r.left && this.x <= r.right ? speed(this.y, r.top, r.bottom) : 0;
      if (dy) {
        const before = list.scrollTop;
        list.scrollTop += dy;
        moved ||= list.scrollTop !== before;
      }
    }
    if (moved) this.target();
  }

  listAt(): HTMLElement | null {
    return null;
  }

  /** A card may be a different height where it lands (Done strikes it, drops its date): its gap follows. */
  fit(_real: HTMLElement) {}

  /**
   * The move made (or not), then into its place: the copy flies to where the
   * real one now is, and on the frame it gets there they swap.
   */
  settle(change: boolean) {
    busy = true;
    flushSync(() => {
      planDrag.dropping = true;
      if (change) this.commit();
    });
    const real = this.real();
    if (real) this.fit(real);
    // Where the board will rest when snapping comes back on: it gets there as the copy lands.
    const rest = snapPoint(this.board);
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      this.board.scrollLeft = rest;
      // One task: the real one shows, the copy goes and snapping is back (already where it snaps to) before the next frame is drawn.
      flushSync(() => Object.assign(planDrag, { kind: null, id: null, size: 0, column: null, before: null, index: 0, dropping: false }));
      this.ghost.remove();
      document.documentElement.classList.remove('plan-dragging');
      busy = false;
      plan.dragEnded();
    };
    if (!real || still()) return end();
    const to = placed(real, this.board);
    // Measured before the board glides: where the real one will be once it has.
    to.left -= rest - this.board.scrollLeft;
    glide(this.board, rest);
    this.ghost.classList.remove('lifted');
    this.ghost.classList.add('settling');
    this.ghost.style.transition = `transform var(--dur-slow) var(--spring)`;
    this.ghost.style.transform = `translate3d(${to.left - this.rect.left}px, ${to.top - this.rect.top}px, 0)`;
    this.body.style.transition = ['rotate', 'scale', 'box-shadow', 'background-color'].map((p) => `${p} var(--dur-slow) var(--ease-out)`).join(', ');
    Object.assign(this.body.style, { rotate: '', scale: '', boxShadow: '', background: '' });
    const landed = () => requestAnimationFrame(end);
    this.ghost.addEventListener('transitionend', (ev) => ev.target === this.ghost && ev.propertyName === 'transform' && landed());
    setTimeout(landed, SETTLE_MS + 60);
  }

  drop() {
    this.settle(true);
  }

  cancel() {
    flushSync(() => this.home());
    this.settle(false);
  }
}

class CardDrag extends Base {
  readonly from: { column: string | null; before: string | null };

  constructor(el: HTMLElement, board: HTMLElement, id: string, start: { x: number; y: number }) {
    super(el, board, id, start, 'card');
    const item = plan.itemById.get(id);
    const lane = item ? plan.lanes.find((l) => l.column.id === item.columnId) : undefined;
    const i = lane ? lane.items.findIndex((x) => x.card.id === id) : -1;
    this.from = { column: item?.columnId ?? null, before: lane && i >= 0 ? (lane.items[i + 1]?.card.id ?? null) : null };
    // Its own place becomes the gap: nothing around it moves yet.
    flushSync(() =>
      Object.assign(planDrag, { kind: 'card', id, size: this.rect.height, column: this.from.column, before: this.from.before, index: 0, dropping: false }),
    );
  }

  lanes() {
    return [...this.board.querySelectorAll<HTMLElement>('[data-lane]')];
  }

  /** The column the pointer is over, or the nearest one across. */
  laneAt(): HTMLElement | null {
    let best: HTMLElement | null = null;
    let gap = Infinity;
    for (const lane of this.lanes()) {
      const r = lane.getBoundingClientRect();
      const d = this.x < r.left ? r.left - this.x : this.x > r.right ? this.x - r.right : 0;
      if (d < gap) {
        gap = d;
        best = lane;
      }
    }
    return best;
  }

  listAt() {
    return this.laneAt()?.querySelector<HTMLElement>('[data-cards]') ?? null;
  }

  /**
   * Where it would land: before the first card whose middle is below the
   * pointer. Measured from layout (offsets), not from where cards are shown
   * while they slide, so the gap doesn't chase them. The gap itself has no
   * `data-card`, so it's not counted.
   */
  target() {
    const lane = this.laneAt();
    if (!lane) return;
    const column = lane.dataset.lane ?? null;
    const list = lane.querySelector<HTMLElement>('[data-cards]');
    let before: string | null = null;
    if (list) {
      const top = list.getBoundingClientRect().top - list.scrollTop;
      for (const c of list.querySelectorAll<HTMLElement>('[data-card]')) {
        if (this.y < top + c.offsetTop + c.offsetHeight / 2) {
          before = c.dataset.card ?? null;
          break;
        }
      }
    }
    // Past the cards shown (a Done column shows only its latest): before the first one hidden.
    if (before === null) before = lane.dataset.endBefore || null;
    if (column !== planDrag.column || before !== planDrag.before) {
      planDrag.column = column;
      planDrag.before = before;
    }
  }

  real() {
    return this.board.querySelector<HTMLElement>(`[data-gap="${CSS.escape(this.id)}"] > .card`);
  }

  fit(real: HTMLElement) {
    const h = real.offsetHeight;
    if (h && Math.abs(h - planDrag.size) > 0.5) flushSync(() => (planDrag.size = h));
  }

  commit() {
    if (planDrag.column) plan.moveCard(this.id, planDrag.column, planDrag.before);
  }

  home() {
    planDrag.column = this.from.column;
    planDrag.before = this.from.before;
  }
}

class ColumnDrag extends Base {
  readonly from: number;

  constructor(el: HTMLElement, board: HTMLElement, id: string, start: { x: number; y: number }) {
    super(el, board, id, start, 'column');
    this.from = Math.max(0, plan.boardColumns.findIndex((c) => c.id === id));
    flushSync(() =>
      Object.assign(planDrag, { kind: 'column', id, size: this.rect.width, column: null, before: null, index: this.from, dropping: false }),
    );
  }

  /** Columns move along the board only. */
  place(dx: number) {
    this.ghost.style.transform = `translate3d(${dx}px, 0, 0)`;
  }

  /** Its place: after every other column whose middle is left of the pointer (its own gap isn't counted). */
  target() {
    let index = 0;
    for (const lane of this.board.querySelectorAll<HTMLElement>('[data-lane]')) {
      if (lane.dataset.lane === this.id) continue;
      if (this.x > placed(lane, this.board).left + lane.offsetWidth / 2) index++;
    }
    if (index !== planDrag.index) planDrag.index = index;
  }

  real() {
    return this.board.querySelector<HTMLElement>(`[data-lane="${CSS.escape(this.id)}"]`);
  }

  commit() {
    plan.moveColumn(this.id, planDrag.index);
  }

  home() {
    planDrag.index = this.from;
  }
}
