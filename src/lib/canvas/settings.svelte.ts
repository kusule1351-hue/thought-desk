/**
 * The zoom menu's two toggles (snap to objects, dots or plain), kept for every
 * canvas on this computer, and each canvas's last zoom and position. They are
 * this computer's view, not the canvas's content, so they live in
 * localStorage and never sync.
 */

const KEY = 'td.canvas.settings';
const VIEW_KEY = (pageId: string) => `td.canvas.view.${pageId}`;

export interface View {
  x: number;
  y: number;
  z: number;
}

function read(): { snap: boolean; dots: boolean } {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}') as { snap?: unknown; dots?: unknown };
    return { snap: raw.snap !== false, dots: raw.dots !== false };
  } catch {
    return { snap: true, dots: true };
  }
}

class CanvasSettings {
  #initial = read();
  /** Edges and centres pull a moving item into line. */
  snap = $state(this.#initial.snap);
  /** The dotted background (off: plain). */
  dots = $state(this.#initial.dots);

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ snap: this.snap, dots: this.dots }));
    } catch {
      /* private mode: the toggles last until the app closes */
    }
  }

  view(pageId: string): View | null {
    try {
      const v = JSON.parse(localStorage.getItem(VIEW_KEY(pageId)) || 'null') as View | null;
      return v && [v.x, v.y, v.z].every((n) => typeof n === 'number' && Number.isFinite(n)) ? v : null;
    } catch {
      return null;
    }
  }

  saveView(pageId: string, v: View) {
    try {
      localStorage.setItem(VIEW_KEY(pageId), JSON.stringify({ x: Math.round(v.x * 10) / 10, y: Math.round(v.y * 10) / 10, z: Math.round(v.z * 1000) / 1000 }));
    } catch {
      /* not kept */
    }
  }
}

export const canvasSettings = new CanvasSettings();
