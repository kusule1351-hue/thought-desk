/**
 * One open canvas: its items and connectors, its undo history, and saving.
 *
 * A finished gesture (a drop, a resize, typing done, a delete) is one commit:
 * an undo step, then the body is saved like a page's (store.update, debounced)
 * with the items' words as its search text. With sync on, the canvas is bound to
 * the page's Yjs document (sync/docs.ts), as the editor is: a commit is diffed
 * into it at once, and what other computers wrote rebuilds the board.
 */
import { store } from '../store.svelte';
import type { Board, Edge, Item } from './model';
import { boardText, serialize, toDoc, fromDoc } from './model';
import type { Doc as YDoc } from 'yjs';

const SAVE_DELAY = 300;
const HISTORY = 200;

/** What a synced canvas needs from sync (loaded only when sync is on). */
export interface SyncBinding {
  doc: YDoc;
  /** Makes the document say this board (an update that counts as an edit here). */
  write: (json: ReturnType<typeof toDoc>) => void;
  /** What the document says now. */
  read: () => ReturnType<typeof toDoc>;
  /** The origin of changes from other computers. */
  remote: unknown;
  release: () => Promise<void>;
}

export class CanvasDoc {
  readonly pageId: string;
  items = $state.raw<Item[]>([]);
  edges = $state.raw<Edge[]>([]);
  canUndo = $state(false);
  canRedo = $state(false);
  /** Bumped when another computer's change replaced the board (selection is checked again). */
  remoteVersion = $state(0);

  #past: Board[] = [];
  #future: Board[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;
  #saved: string;
  #dirty = false;
  #sync: SyncBinding | null = null;
  #offSync: (() => void) | null = null;

  constructor(pageId: string, board: Board, stored: string) {
    this.pageId = pageId;
    this.items = board.items;
    this.edges = board.edges;
    this.#saved = stored;
  }

  get board(): Board {
    return { items: this.items, edges: this.edges };
  }

  itemById(id: string): Item | undefined {
    return this.items.find((i) => i.id === id);
  }

  /** Shows a board without an undo step (during a gesture; `commit` ends it). */
  preview(next: Partial<Board>) {
    if (next.items) this.items = next.items;
    if (next.edges) this.edges = next.edges;
  }

  /** Ends a change that started at `before`: one undo step, and the board is saved. */
  commit(before: Board) {
    if (before.items === this.items && before.edges === this.edges) return;
    this.#past.push(before);
    if (this.#past.length > HISTORY) this.#past.shift();
    this.#future = [];
    this.#history();
    this.#changed();
  }

  /** A change that isn't an undo step (a text card's height catching up with its words): shown and saved. */
  adjust(next: Partial<Board>) {
    this.preview(next);
    this.#changed();
  }

  /** A change in one step. */
  change(fn: (b: Board) => Partial<Board>) {
    const before = this.board;
    this.preview(fn(before));
    this.commit(before);
  }

  undo(): boolean {
    const prev = this.#past.pop();
    if (!prev) return false;
    this.#future.push(this.board);
    this.preview(prev);
    this.#history();
    this.#changed();
    return true;
  }

  redo(): boolean {
    const next = this.#future.pop();
    if (!next) return false;
    this.#past.push(this.board);
    this.preview(next);
    this.#history();
    this.#changed();
    return true;
  }

  #history() {
    this.canUndo = this.#past.length > 0;
    this.canRedo = this.#future.length > 0;
  }

  #changed() {
    this.#dirty = true;
    if (this.#sync) this.#sync.write(toDoc(this.board));
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.flush(), SAVE_DELAY);
  }

  /** Saves now, if anything changed. */
  flush() {
    clearTimeout(this.#timer);
    if (!this.#dirty) return;
    this.#dirty = false;
    const content = serialize(this.board);
    if (content === this.#saved) return;
    this.#saved = content;
    store.update(this.pageId, { content, text: boardText(this.board) }, { immediate: true });
  }

  /** Binds the board to the page's synced document: the document is the truth from here on. */
  bind(sync: SyncBinding) {
    this.#sync = sync;
    this.#take(fromDoc(sync.read()));
    const onUpdate = (_update: Uint8Array, origin: unknown) => {
      if (origin !== sync.remote) return;
      this.#take(fromDoc(sync.read()));
    };
    sync.doc.on('update', onUpdate);
    this.#offSync = () => sync.doc.off('update', onUpdate);
  }

  /** What another computer wrote (or the document said on opening): history can't undo across it. */
  #take(board: Board) {
    const content = serialize(board);
    if (content === serialize(this.board)) return;
    this.items = board.items;
    this.edges = board.edges;
    this.#saved = content;
    this.#past = [];
    this.#future = [];
    this.#history();
    this.remoteVersion++;
  }

  /** Saves and lets go of the synced document. */
  async close() {
    this.flush();
    this.#offSync?.();
    this.#offSync = null;
    const sync = this.#sync;
    this.#sync = null;
    if (sync) await sync.release();
  }
}
