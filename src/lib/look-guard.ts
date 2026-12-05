/**
 * A safety net for changing the look on Linux (issue #77). WebKitGTK can close
 * the whole app during a View Transition where it draws without the GPU; the
 * app turns them off where it can tell that ahead (looks.rs), and this catches
 * the rest. A mark is written just before each View Transition and cleared
 * once its change has painted. A mark still there when the app starts means
 * the last change took the app down, so this computer changes its look with
 * the plain animation from then on (look-transition.ts).
 *
 * Only on WebKitGTK, which looks.rs announces to the page: macOS and Windows
 * never write the mark or read it.
 */

/** What looks.rs tells the page on Linux, before the interface's code runs. */
export type LinuxLooks = { viewTransitions: boolean; why: string | null };

/** Set on Linux only: the app runs on WebKitGTK. */
export const linux: LinuxLooks | undefined = (window as { __TD_LINUX_LOOKS__?: LinuxLooks }).__TD_LINUX_LOOKS__;

/** A look change is under way (written just before it, gone once it has painted). */
export const MARK = 'thoughtdesk.lookChanging';
/** This computer changes its look without View Transitions. */
export const PLAIN = 'thoughtdesk.plainLooks';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type LookGuard = {
  /** Only on WebKitGTK: elsewhere the guard does nothing at all. */
  armed: boolean;
  /** View Transitions are off on this computer: a look change took the app down once. */
  plain: boolean;
  /** Just before a View Transition starts: writes the mark at once. Not in plain mode. */
  begin(): void;
  /** Once a change begun has painted: the mark goes when none is still under way. */
  end(): void;
  /** The page is going away of its own accord (closed, reloaded): not a crash, so no mark. */
  closing(): void;
};

/** The guard over `store`, checking it for a mark left by a change that took the app down. */
export function lookGuard(store: Store | null, armed: boolean): LookGuard {
  const get = (key: string) => {
    try {
      return store?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const set = (key: string, value: string | null) => {
    try {
      if (value === null) store?.removeItem(key);
      else store?.setItem(key, value);
    } catch {
      /* storage unavailable: the guard just can't remember */
    }
  };

  const crashed = armed && get(MARK) !== null;
  if (crashed) {
    set(PLAIN, '1');
    set(MARK, null);
    console.warn('Looks: the last change of look closed the app, so this computer changes its look without View Transitions from now on (issue #77)');
  }
  const plain = crashed || (armed && get(PLAIN) !== null);
  let open = 0;
  return {
    armed,
    plain,
    begin() {
      if (!armed || plain) return;
      open++;
      set(MARK, String(Date.now()));
    },
    end() {
      if (!armed || open === 0) return;
      if (--open === 0) set(MARK, null);
    },
    closing() {
      if (!armed || open === 0) return;
      open = 0;
      set(MARK, null);
    },
  };
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** This app's guard: checked once, as the app starts. */
export const guard = lookGuard(storage(), !!linux);
// A crash never gets here; closing the window mid-change does.
if (guard.armed) window.addEventListener('pagehide', () => guard.closing());
