/**
 * Changing how the app looks, animated: a new light or dark theme spreads
 * out in a circle from where you clicked; smaller changes (accent, font)
 * cross-fade. Uses View Transitions where the engine has them; otherwise,
 * or with reduced motion, the change is simply made.
 *
 * On Linux a View Transition can close the whole app (issue #77). Where they
 * are off (looks.rs) or once one has done that (look-guard.ts), the same
 * changes animate without them (`plainChange`).
 */

import { flushSync } from 'svelte';
import { prefs } from './prefs.svelte';
import { guard, linux } from './look-guard';

type ViewTransition = { ready: Promise<void>; finished: Promise<void> };
type WithTransitions = Document & { startViewTransition?: (update: () => void) => ViewTransition };
type From = { x: number; y: number } | 'keyboard';

/** Where the last click or tap was: where a reveal starts from. */
let last: { x: number; y: number } | null = null;
window.addEventListener('pointerdown', (e) => (last = { x: e.clientX, y: e.clientY }), true);

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The reveal's timing, however it's drawn. */
const REVEAL = { duration: 620, easing: 'cubic-bezier(0.22, 0.8, 0.24, 1)' };

/** Where a reveal starts, and how far it has to reach (the farthest corner). */
function origin(from?: From) {
  const at = from === 'keyboard' || (!from && !last) ? { x: innerWidth / 2, y: 0 } : (from ?? last)!;
  return { at, r: Math.hypot(Math.max(at.x, innerWidth - at.x), Math.max(at.y, innerHeight - at.y)) };
}

/**
 * Applies `change` with an animation. A switch between light and dark
 * reveals in a circle from `from` (default: the last click; top centre for
 * keyboard shortcuts); anything else cross-fades.
 */
export function changeLook(change: () => void, from?: From) {
  const doc = document as WithTransitions;
  if (reduced()) return change();
  if (linux && (guard.plain || !doc.startViewTransition)) return plainChange(change, from);
  if (!doc.startViewTransition) return change();
  const before = prefs.resolvedTheme;
  const root = document.documentElement;
  let flipped = false;
  root.dataset.lookChange = 'fade';
  // On Linux, a mark that outlives the app if this change takes it down.
  guard.begin();
  let t: ViewTransition;
  try {
    t = doc.startViewTransition(() => {
      change();
      // Theme and font are applied by effects; they must land before the new snapshot.
      flushSync();
      flipped = prefs.resolvedTheme !== before;
      if (flipped) root.dataset.lookChange = 'reveal';
    });
  } catch (e) {
    guard.end();
    throw e;
  }
  t.ready
    .then(() => {
      if (!flipped) return;
      const { at, r } = origin(from);
      root.animate(
        { clipPath: [`circle(0px at ${at.x}px ${at.y}px)`, `circle(${r}px at ${at.x}px ${at.y}px)`] },
        { ...REVEAL, pseudoElement: '::view-transition-new(root)' },
      );
    })
    .catch(() => {});
  void t.finished.finally(() => {
    delete root.dataset.lookChange;
    // The mark goes once the new look has painted: two frames on.
    if (guard.armed) requestAnimationFrame(() => requestAnimationFrame(() => guard.end()));
  });
}

/** How long the plain cross-fade takes (app.css: data-look-change='blend'). */
const BLEND_MS = 280;
/** The cover of the switch still opening, if one is. */
let cover: Animation | null = null;
/** Counts plain changes: only the latest one's end clears the root's mark. */
let plainChanges = 0;
let accentRegistered = false;

/**
 * The same changes without View Transitions. Light to dark or back: the new
 * theme goes on under a cover painted in the old background, which opens in
 * a circle from where the reveal would start, with its timing. Anything else:
 * the accent blends into its new colour, and a new font, text size or palette
 * fades in. Nothing here takes clicks, and all of it is gone when it ends.
 */
function plainChange(change: () => void, from?: From) {
  const root = document.documentElement;
  const before = prefs.resolvedTheme;
  const shape = () => [root.dataset.palette, root.dataset.font, root.dataset.textSize].join();
  const shapeBefore = shape();
  registerAccent();
  // Also brings styles up to date, so the accent's change is a transition.
  const background = getComputedStyle(document.body).backgroundColor;
  change();
  flushSync();

  const token = ++plainChanges;
  const done = () => {
    if (token === plainChanges) delete root.dataset.lookChange;
  };
  if (prefs.resolvedTheme !== before) {
    root.dataset.lookChange = 'cover';
    openCover(background, from).then(done, done);
    return;
  }
  root.dataset.lookChange = 'blend';
  if (shape() !== shapeBefore) document.body.animate({ opacity: [0.5, 1] }, { duration: BLEND_MS, easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)' });
  setTimeout(done, BLEND_MS + 80);
}

/**
 * A cover over the whole window in `color`, with a hole that grows from the
 * reveal's start until nothing is left of it. It's a circle drawn as a ring:
 * the border reaches past every corner, and the inside of a round border is
 * a circle as wide as its content box, which is what grows.
 */
function openCover(color: string, from?: From): Promise<unknown> {
  cover?.cancel();
  const { at, r } = origin(from);
  const reach = Math.ceil(r) + 2;
  const el = document.createElement('div');
  el.className = 'look-cover';
  el.setAttribute('aria-hidden', 'true');
  el.style.borderColor = color;
  el.style.borderWidth = `${reach}px`;
  document.body.append(el);
  const hole = (h: number) => ({ left: `${at.x - reach - h}px`, top: `${at.y - reach - h}px`, width: `${2 * h}px`, height: `${2 * h}px` });
  const opening = el.animate([hole(0), hole(r)], { ...REVEAL, fill: 'forwards' });
  cover = opening;
  const gone = () => {
    el.remove();
    if (cover === opening) cover = null;
  };
  opening.finished.then(gone, gone);
  return opening.finished;
}

/**
 * Lets the accent colours transition (app.css: data-look-change='blend'): as
 * registered colours they blend, where plain custom properties would jump.
 * Only on this plain path; engines without registered properties just jump.
 */
function registerAccent() {
  if (accentRegistered) return;
  accentRegistered = true;
  for (const name of ['--accent', '--on-accent']) {
    try {
      CSS.registerProperty({ name, syntax: '<color>', inherits: true, initialValue: 'transparent' });
    } catch {
      /* already registered, or not supported: the accent changes at once */
    }
  }
}
