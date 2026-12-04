/**
 * Dragging tabs. Along its row a tab follows the pointer and the tabs it
 * passes slide out of its way; let go, it settles into the gap. A page's tab
 * taken off its row goes to the other pane: from the main pane onto the side
 * (its tab or its page), from the side among the main pane's tabs or onto
 * its page. Over the pages the drop targets are split view's own
 * (SplitDrop.svelte): the layout makes room and an outline marks where the
 * page will land, as for a page dragged from the sidebar.
 *
 * Pointer events, not the browser's drag and drop: that fights the window's
 * drag regions (Tauri's data-tauri-drag-region) and is unreliable in
 * WebView2 and WKWebView. A press becomes a drag once it has moved 4px, so a
 * click still switches tabs, a middle-click still closes one and the × still
 * works; only then is the pointer captured. Esc, a cancelled pointer or the
 * window losing focus put the tab back where it was.
 */
import { flushSync } from 'svelte';
import { drag, endDrag, pageChip } from './components/TreeItem.svelte';
import { split } from './split.svelte';
import { store } from './store.svelte';
import { tabs } from './tabs.svelte';
import type { PageMeta } from './types';

export type Pane = 'main' | 'side';

/** How far a press moves before it's a drag. */
const THRESHOLD = 4;
/** How far above or below its row the pointer can stray before a page's tab comes off it. */
const STRAY = 28;
/** A tab's own transitions (TabStrip.svelte), kept while its place moves too. */
const OWN = 'color var(--dur-fast) var(--ease), font-weight var(--dur-fast) var(--ease), opacity var(--dur) var(--ease)';
/** Tabs making way, and settling. */
const SLIDE = `${OWN}, transform 180ms var(--ease)`;
const SETTLE_MS = 200;

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The tab being dragged, for its row's look: which one (its pane and id),
 * whether it's off its row (a pill follows the pointer instead), and which
 * row is making way (its own, or the main one for a side tab coming in).
 */
export const tabDrag = $state<{ pane: Pane | null; id: string | null; off: boolean; parting: Pane | null }>({ pane: null, id: null, off: false, parting: null });

/** Each pane's list of tabs (TabStrip.svelte registers its own). */
export const strips: Partial<Record<Pane, HTMLElement>> = {};

/** While set, a tab that appears in a row is there at once instead of growing in (it was dropped into a gap already open for it). */
export const landing = { now: false };

let swallow = false;
/** Whether this click ends a drag, so it mustn't also switch to the tab. */
export function tookClick(): boolean {
  const was = swallow;
  swallow = false;
  return was;
}

/** A row's tabs, in order (not one that's closing). */
const tabEls = (list: HTMLElement) => Array.from(list.querySelectorAll<HTMLElement>(':scope > .tab[role=tab]'));

/** Who last set a tab's slide: a drag, or a tidy-up waiting for it to settle. */
const owner = new WeakMap<HTMLElement, number>();
let turn = 0;
/** Tabs a drag is moving: a tidy-up still waiting for them leaves them be. */
function claim(els: HTMLElement[]) {
  for (const el of els) owner.set(el, ++turn);
}
/** Once they've settled, tabs lose the slide set on them, unless something has moved them again since. */
function tidy(els: HTMLElement[]) {
  const mine = els.map((el) => {
    owner.set(el, ++turn);
    return turn;
  });
  setTimeout(() => {
    els.forEach((el, i) => {
      if (owner.get(el) !== mine[i]) return;
      el.style.transition = '';
      el.style.transform = '';
    });
  }, SETTLE_MS + 40);
}

/**
 * Reorders a row (`change`), each tab sliding from where it shows now to
 * its new place, the one being dragged from under the pointer. With reduced
 * motion they're simply there.
 */
export function settle(list: HTMLElement | undefined, change: () => void) {
  if (!list) return change();
  const before = new Map(tabEls(list).map((el) => [el, el.getBoundingClientRect().left]));
  // A tab moved in the page loses focus with it: a keyboard user keeps their place.
  const focused = document.activeElement instanceof HTMLElement && list.contains(document.activeElement) ? document.activeElement : null;
  flushSync(change);
  if (focused?.isConnected && document.activeElement !== focused) focused.focus({ preventScroll: true });
  const now = tabEls(list);
  for (const el of now) {
    el.style.transition = 'none';
    el.style.transform = '';
  }
  if (still()) return tidy(now);
  for (const el of now) {
    const from = before.get(el);
    const dx = from === undefined ? 0 : from - el.getBoundingClientRect().left;
    if (Math.abs(dx) > 0.5) el.style.transform = `translateX(${dx}px)`;
  }
  void list.offsetWidth;
  for (const el of now) {
    el.style.transition = SLIDE;
    el.style.transform = '';
  }
  tidy(now);
}

/** Ctrl+Shift+Page Up / Page Down: the main pane's open tab one place along (the side pane has one tab). */
export function moveActiveTab(dir: -1 | 1) {
  const i = tabs.list.findIndex((x) => x.id === tabs.activeId);
  const to = i + dir;
  if (tabDrag.id || i < 0 || to < 0 || to >= tabs.list.length) return;
  const id = tabs.activeId;
  settle(strips.main, () => tabs.move(id, to));
  tabs.announceMove(id);
}

interface Press {
  pane: Pane;
  id: string;
  /** The page it shows, which can go to the other pane. */
  pageId?: string;
  /** Puts the tab at place `to` along its row. */
  onmove?: (id: string, to: number) => void;
}

/** A tab pressed: a drag, if the pointer moves far enough before it's let go. */
export function pressTab(e: PointerEvent, press: Press) {
  swallow = false;
  if (e.button !== 0 || !e.isPrimary || tabDrag.id) return;
  if ((e.target as Element).closest('.tab-close')) return;
  const el = e.currentTarget as HTMLElement;
  const list = el.parentElement as HTMLElement;
  const start = { x: e.clientX, y: e.clientY };
  let session: Session | null = null;

  const move = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!session) {
      if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < THRESHOLD) return;
      session = new Session(el, list, press, start.x, e.pointerId);
    }
    session.move(ev.clientX, ev.clientY);
  };
  const finish = (drop: boolean) => {
    window.removeEventListener('pointermove', move, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', cancel, true);
    window.removeEventListener('blur', cancel);
    window.removeEventListener('keydown', key, true);
    el.removeEventListener('lostpointercapture', cancel);
    if (!session) return;
    // The click that follows letting go (or letting go after Esc) is the drag's, not a switch to the tab.
    swallow = true;
    const release = () => setTimeout(() => (swallow = false));
    if (drop) release();
    else window.addEventListener('pointerup', release, { once: true, capture: true });
    const s = session;
    session = null;
    if (drop) s.drop();
    else s.cancel();
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId === e.pointerId) finish(true);
  };
  const cancel = () => finish(false);
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape' || !session) return;
    ev.preventDefault();
    ev.stopPropagation();
    finish(false);
  };
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', cancel, true);
  window.addEventListener('blur', cancel);
  window.addEventListener('keydown', key, true);
  el.addEventListener('lostpointercapture', cancel);
}

class Session {
  /** The row's tabs as the drag began, their left edges and widths then, and which is this one. */
  readonly els: HTMLElement[];
  readonly lefts: number[];
  readonly widths: number[];
  readonly index: number;
  /** Where along the tab it was picked up. */
  readonly grab: number;
  /** How far its left edge can go: from the first tab's place to the last's. */
  readonly min: number;
  readonly max: number;
  /** Its row, the strip (over which it stays on it). */
  readonly row: DOMRect;
  /** The page it shows, if it can go to the other pane. */
  readonly page: PageMeta | undefined;
  /** Where it would land in its row. */
  to: number;
  /** Off its row: a pill follows the pointer. */
  off = false;
  chip: HTMLElement | null = null;
  /** A side tab over the main pane's row: the gap opened for it there. */
  gap: { els: HTMLElement[]; mids: number[]; width: number; index: number } | null = null;

  constructor(
    readonly el: HTMLElement,
    readonly list: HTMLElement,
    readonly press: Press,
    startX: number,
    readonly pointerId: number,
  ) {
    try {
      el.setPointerCapture(pointerId);
    } catch {
      // A pointer that's already gone: the drag still runs on the window's events.
    }
    this.els = tabEls(list);
    claim(this.els);
    const rects = this.els.map((x) => x.getBoundingClientRect());
    this.lefts = rects.map((r) => r.left);
    this.widths = rects.map((r) => r.width);
    this.index = Math.max(0, this.els.indexOf(el));
    this.to = this.index;
    this.grab = startX - this.lefts[this.index];
    this.min = this.lefts[0];
    this.max = rects[rects.length - 1].right - this.widths[this.index];
    this.row = (list.closest('.strip') ?? list).getBoundingClientRect();
    this.page = press.pageId ? store.byId.get(press.pageId) : undefined;
    const slide = still() ? OWN : SLIDE;
    for (const x of this.els) x.style.transition = x === el ? OWN : slide;
    Object.assign(tabDrag, { pane: press.pane, id: press.id, off: false, parting: press.pane });
  }

  move(x: number, y: number) {
    const r = this.row;
    // It comes off its row going up or down, or across toward the other pane
    // (right of the main one's row, left of the side's); not over the
    // sidebar, where nothing takes it. A tab that can go nowhere else (not a
    // page's) stays on its row.
    const across = this.press.pane === 'main' ? x > r.right : x < r.left;
    const stays = !this.page || (y >= r.top - STRAY && y <= r.bottom + STRAY && !across);
    if (stays) {
      if (this.off) this.reattach();
      const left = Math.min(this.max, Math.max(this.min, x - this.grab));
      const right = left + this.widths[this.index];
      this.el.style.transform = `translateX(${left - this.lefts[this.index]}px)`;
      // It has passed a tab once its leading edge is past that tab's middle.
      let to = this.index;
      this.els.forEach((_, j) => {
        const mid = this.lefts[j] + this.widths[j] / 2;
        if (j > this.index && right >= mid) to++;
        if (j < this.index && left <= mid) to--;
      });
      this.part(to);
      return;
    }
    if (!this.off) this.detach();
    if (this.chip) this.chip.style.transform = `translate(${x - 16}px, ${y - 16}px)`;
    // The side's tab over the main pane's row: a place opens among its tabs.
    const main = this.press.pane === 'side' ? strips.main : undefined;
    const m = main?.closest('.strip')?.getBoundingClientRect();
    if (main && m && y >= m.top - 4 && y <= m.bottom + 8 && x >= m.left && x <= m.right) {
      drag.at = null;
      this.openGap(main, x);
    } else {
      this.closeGap();
      drag.at = { x, y };
    }
  }

  /** The tabs between where it was and where it would land slide over by its width. */
  part(to: number) {
    if (to === this.to) return;
    this.to = to;
    const w = this.widths[this.index];
    this.els.forEach((x, j) => {
      if (j === this.index) return;
      const shift = this.index < j && j <= to ? -w : to <= j && j < this.index ? w : 0;
      x.style.transform = shift ? `translateX(${shift}px)` : '';
    });
  }

  /** Off its row: it goes back to its place, faded, and a pill with its page's name follows the pointer. */
  detach() {
    const page = this.page!;
    this.off = true;
    tabDrag.off = true;
    this.part(this.index);
    this.el.style.transition = still() ? OWN : SLIDE;
    this.el.style.transform = '';
    this.chip = pageChip(page);
    this.chip.classList.add('following');
    document.body.append(this.chip);
    drag.id = page.id;
    drag.from = this.press.pane;
  }

  /** Back over its row: it follows the pointer again. */
  reattach() {
    this.off = false;
    tabDrag.off = false;
    this.el.style.transition = OWN;
    this.chip?.remove();
    this.chip = null;
    this.closeGap();
    endDrag();
    split.preview = null;
  }

  openGap(list: HTMLElement, x: number) {
    if (!this.gap) {
      const els = tabEls(list);
      const rects = els.map((t) => t.getBoundingClientRect());
      // As wide as the tab it will be: a full tab, or as narrow as the row's are squeezed to.
      const width = Math.min(184, ...rects.map((r) => r.width));
      this.gap = { els, mids: rects.map((r) => r.left + r.width / 2), width, index: -1 };
      claim(els);
      const slide = still() ? OWN : SLIDE;
      for (const t of els) t.style.transition = slide;
      tabDrag.parting = 'main';
    }
    const gap = this.gap;
    const index = gap.mids.filter((m) => m < x).length;
    if (index === gap.index) return;
    gap.index = index;
    gap.els.forEach((t, j) => (t.style.transform = j >= index ? `translateX(${gap.width}px)` : ''));
  }

  closeGap() {
    if (!this.gap) return;
    for (const t of this.gap.els) t.style.transform = '';
    tidy(this.gap.els);
    this.gap = null;
    tabDrag.parting = this.press.pane;
  }

  drop() {
    const { pane, id, onmove } = this.press;
    if (!this.off) {
      if (this.to !== this.index && onmove) {
        const to = this.to;
        settle(this.list, () => onmove(id, to));
        this.end();
      } else this.cancel();
      return;
    }
    const gap = this.gap;
    const target = split.preview;
    if (gap && pane === 'side') {
      // Into the gap among the main pane's tabs: it's there at once, and the
      // tabs that made way stay put (the row, widened for it, stays as wide).
      tabDrag.parting = null;
      landing.now = true;
      try {
        flushSync(() => split.giveTab(gap.index));
      } finally {
        queueMicrotask(() => (landing.now = false));
      }
      for (const t of gap.els) {
        t.style.transition = 'none';
        t.style.transform = '';
      }
      tidy(gap.els);
      this.gap = null;
      const added = tabs.activeId;
      tabs.announceMove(added);
    } else if (target === 'side' && pane === 'main') split.takeTab(id);
    else if (target === 'main' && pane === 'side') split.swap();
    else return this.cancel();
    this.put();
    this.end();
  }

  /** Esc, or let go where it can't go: everything slides back. */
  cancel() {
    this.closeGap();
    this.put();
    this.end();
  }

  /** Every tab of its row back to its own place. */
  put() {
    const slide = still() ? OWN : SLIDE;
    for (const x of this.els) {
      x.style.transition = slide;
      x.style.transform = '';
    }
  }

  end() {
    this.chip?.remove();
    this.chip = null;
    if (this.off) {
      endDrag();
      split.preview = null;
    }
    try {
      if (this.el.hasPointerCapture(this.pointerId)) this.el.releasePointerCapture(this.pointerId);
    } catch {
      // Gone already.
    }
    Object.assign(tabDrag, { pane: null, id: null, off: false, parting: null });
    tidy(this.els);
  }
}
