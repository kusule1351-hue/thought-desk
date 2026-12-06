/** The canvases open now, so the page menu (export, import) can reach the one it's about. */
import type { CanvasDoc } from './doc.svelte';
import type { Board } from './model';

export interface BoardHandle {
  doc: CanvasDoc;
  /** Ids of the selected items. */
  selected(): string[];
  /** Adds a board's items beside what's there, as one undo step, and shows them. */
  add(board: Board): void;
  /** Where the board is looking (screen = world × z + (x, y)). */
  view(): { x: number; y: number; z: number };
}

const open = new Map<string, BoardHandle[]>();

export function register(pageId: string, handle: BoardHandle): () => void {
  open.set(pageId, [...(open.get(pageId) ?? []), handle]);
  return () => {
    const rest = (open.get(pageId) ?? []).filter((h) => h !== handle);
    if (rest.length) open.set(pageId, rest);
    else open.delete(pageId);
  };
}

/** The most recently opened board of a page. */
export function boardOf(pageId: string): BoardHandle | undefined {
  return open.get(pageId)?.at(-1);
}
