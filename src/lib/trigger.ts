/**
 * Menus and popovers that a button opens close again when that button is
 * pressed a second time, like every menu button on macOS and Windows.
 *
 * The catch: a menu closes on a press (pointerdown) anywhere outside it, and the button's
 * own click comes after, so without this the click opened the menu again. Now
 * the outside-press handler asks `closesOnPress(trigger, e)`: a press on the
 * button that opened it still closes it, and the click that ends that same press
 * is swallowed before any handler sees it (a capturing listener on window). A
 * different button still closes the first menu and opens its own.
 */

/** The button a menu or popover belongs to, from what it was anchored to (no button, no toggling). */
export function triggerOf(anchor: Element | DOMRect | null | undefined): Element | null {
  if (!(anchor instanceof Element)) return null;
  return anchor.closest('button, [role="button"]');
}

/** The button whose press just closed its menu, until that press's click (or the next press or key). */
let held: Element | null = null;

/**
 * For an outside-press handler: whether this press is on `trigger`. If it is, the
 * caller closes as usual and the click that completes the press won't reach the
 * button, so it can't open the same thing again.
 */
export function closesOnPress(trigger: Element | null, e: Event): boolean {
  if (!trigger || !(e.target instanceof Node) || !trigger.contains(e.target)) return false;
  held = trigger;
  return true;
}

/** True during the press that just closed `trigger`'s menu (a right-click or a mousedown opener asks this). */
export const pressedToClose = (trigger: Element | null): boolean => !!trigger && held === trigger;

if (typeof window !== 'undefined') {
  // Registered when this module loads, so before any menu's own listeners: a new
  // press or key starts clean, then the menu's handler may hold its button again.
  const release = () => (held = null);
  window.addEventListener('pointerdown', release, true);
  window.addEventListener('keydown', release, true);
  window.addEventListener(
    'click',
    (e) => {
      const h = held;
      held = null;
      if (h && e.target instanceof Node && h.contains(e.target)) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    },
    true,
  );
}
