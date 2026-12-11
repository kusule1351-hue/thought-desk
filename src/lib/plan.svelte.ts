/**
 * Plan: boards of cards in columns (docs/plan.md, plan.rs).
 *
 * A card is the board's own, or stands for a Study Hub assignment. A linked
 * card shows the assignment (its title, course, due date, priority) and sits
 * in a column of the assignment's status: moving it to another kind of column
 * changes the status, and a status changed elsewhere moves it. Its own column
 * is kept as long as it is of that kind, so it stays where it was put.
 *
 * Every change shows at once and is saved in order. A change people make on
 * purpose (a move, a delete) is one step to undo, whatever it touched.
 */

import { api } from './api';
import { clock } from './clock.svelte';
import { addDays, diffDays } from './dates';
import { byKey, keyBetween, keysBetween } from './db/order';
import { t, type TextKey } from './i18n';
import { planner } from './planner.svelte';
import { store } from './store.svelte';
import { ui } from './ui.svelte';
import type { Assignment, AssignmentStatus, ChecklistItem, PlanBoard, PlanCard, PlanChanges, PlanColumn } from './types';

/** The first board and its columns: the same ids on every computer (plan.rs). */
export const DEFAULT_BOARD = 'plan-board-default';
const DEFAULT_COLUMNS: Record<string, TextKey> = {
  'plan-col-todo': 'plan.columns.todo',
  'plan-col-doing': 'plan.columns.doing',
  'plan-col-review': 'plan.columns.review',
  'plan-col-done': 'plan.columns.done',
};
/** Columns on one board, at most. */
export const MAX_COLUMNS = 8;
/** A Done column shows this many cards, then "Show N more". */
export const DONE_SHOWN = 6;
const KINDS: AssignmentStatus[] = ['todo', 'doing', 'done'];

/** A card as the board shows it: its own fields, or its assignment's. */
export interface PlanItem {
  card: PlanCard;
  assignment: Assignment | null;
  /** "TD-12". */
  key: string;
  title: string;
  courseId: string | null;
  dueDate: string | null;
  dueTime: string | null;
  priority: number;
  pageId: string | null;
  attachments: number;
  /** The column it shows in, and that column's kind. */
  columnId: string;
  status: AssignmentStatus;
}

export interface Lane {
  column: PlanColumn;
  name: string;
  /** Every card in the column that passes the filters, in order. */
  items: PlanItem[];
  /** All the column's cards, filters aside (the header's count). */
  total: number;
}

export interface PlanFilter {
  text: string;
  /** A course id, '' for cards without a course, null for any. */
  course: string | null;
  /** 1–3, or 0 for any. */
  priority: number;
  week: boolean;
}

/** Fields a save may carry for each kind of record (the rest are the computer's own). */
const BOARD_FIELDS = ['name', 'sortKey'] as const;
const COLUMN_FIELDS = ['boardId', 'name', 'kind', 'sortKey', 'collapsed'] as const;
const CARD_FIELDS = [
  'boardId', 'columnId', 'sortKey', 'number', 'assignmentId', 'title', 'notes', 'courseId', 'pageId', 'dueDate',
  'priority', 'points', 'estimateMin', 'checklist',
] as const;

type Kind = 'boards' | 'columns' | 'cards';
type Rec = PlanBoard | PlanColumn | PlanCard;
const FIELDS: Record<Kind, readonly string[]> = { boards: BOARD_FIELDS, columns: COLUMN_FIELDS, cards: CARD_FIELDS };

const clone = <T>(x: T): T => $state.snapshot(x) as T;
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** What changed from `a` to `b`, as a save: only the fields that differ. */
function diff(kind: Kind, a: Rec | null, b: Rec | null): Record<string, unknown> | null {
  const id = (b ?? a)!.id;
  if (!b) return { id, deleted: true };
  const out: Record<string, unknown> = { id };
  const src = b as unknown as Record<string, unknown>;
  const was = a as unknown as Record<string, unknown> | null;
  for (const f of FIELDS[kind]) if (!was || !same(was[f], src[f])) out[f] = src[f];
  if (!a) out.deleted = false;
  return Object.keys(out).length > 1 ? out : null;
}

/** A short code from a board's name: "Thought Desk" → "TD", "Biology" → "BI". */
export function boardPrefix(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  if (!words.length) return 'P';
  const code = words.length === 1 ? [...words[0]].slice(0, 2).join('') : words.slice(0, 3).map((w) => [...w][0]).join('');
  return code.toLocaleUpperCase();
}

const newId = () => crypto.randomUUID();

/**
 * One change people make, as it's made: what each record was before it is
 * kept (the first time it's touched), so the whole change saves at once and
 * undoes in one step.
 */
class Edit {
  before = { boards: new Map<string, Rec | null>(), columns: new Map<string, Rec | null>(), cards: new Map<string, Rec | null>() };
  statuses = new Map<string, AssignmentStatus>();
  constructor(private plan: Plan) {}

  #keep(kind: Kind, id: string) {
    if (this.before[kind].has(id)) return;
    const cur = (this.plan[kind] as Rec[]).find((x) => x.id === id);
    this.before[kind].set(id, cur ? clone(cur) : null);
  }

  /** A record to change in place. */
  touch<K extends Kind>(kind: K, id: string): Plan[K][number] | undefined {
    this.#keep(kind, id);
    return (this.plan[kind] as Rec[]).find((x) => x.id === id) as Plan[K][number] | undefined;
  }

  add<K extends Kind>(kind: K, rec: Plan[K][number]) {
    this.#keep(kind, rec.id);
    (this.plan[kind] as Rec[]).push(rec);
  }

  remove(kind: Kind, id: string) {
    this.#keep(kind, id);
    const list = this.plan[kind] as Rec[];
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0) list.splice(i, 1);
  }

  /** An assignment's status, saved with the rest and undone with it. */
  status(assignmentId: string, status: AssignmentStatus) {
    const a = planner.assignmentById.get(assignmentId);
    if (!a || a.status === status) return;
    if (!this.statuses.has(assignmentId)) this.statuses.set(assignmentId, a.status);
    planner.updateAssignment(assignmentId, { status }, { immediate: true });
  }
}

interface Step {
  before: Edit['before'];
  after: Edit['before'];
  statuses: Map<string, AssignmentStatus>;
}

class Plan {
  boards = $state<PlanBoard[]>([]);
  columns = $state<PlanColumn[]>([]);
  cards = $state<PlanCard[]>([]);
  loaded = $state(false);
  /** The card shown in the inspector (it stays open beside the board). */
  inspecting = $state<string | null>(null);
  /** The column whose quick-add field is open. */
  composing = $state<string | null>(null);
  filter = $state<PlanFilter>({ text: '', course: null, priority: 0, week: false });
  /** Done columns showing all their cards. */
  expanded = $state<Record<string, boolean>>({});
  /** A drag is under way (plan-drag.svelte.ts): reloads wait for it. */
  dragging = $state(false);

  #chain: Promise<unknown> = Promise.resolve();
  #reloadWaiting = false;
  /** Typing in the inspector: saved shortly after, per card. */
  #typing = new Map<string, Record<string, unknown>>();
  #typingTimer: ReturnType<typeof setTimeout> | null = null;

  // ------------------------------------------------------------ what shows

  /** Boards in order. */
  ordered = $derived([...this.boards].sort(byKey));
  /** The board showing: the one chosen, or the first. */
  board = $derived(this.ordered.find((b) => b.id === store.planBoard) ?? this.ordered[0] ?? null);
  /** The board's columns, in order. */
  boardColumns = $derived(this.board ? this.columns.filter((c) => c.boardId === this.board!.id).sort(byKey) : []);
  prefix = $derived(this.board ? boardPrefix(this.boardName(this.board)) : 'P');

  /** Every card on the board, placed (linked ones whose assignment is gone aren't). */
  items = $derived.by(() => {
    const board = this.board;
    if (!board) return [] as PlanItem[];
    const cols = this.boardColumns;
    const byId = new Map(cols.map((c) => [c.id, c]));
    const firstOf = (kind: AssignmentStatus) => cols.find((c) => c.kind === kind) ?? cols[0];
    const seen = new Set<string>();
    const out: PlanItem[] = [];
    const cards = this.cards.filter((c) => c.boardId === board.id).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    for (const card of cards) {
      if (!cols.length) break;
      let a: Assignment | null = null;
      let column: PlanColumn | undefined;
      if (card.assignmentId) {
        a = planner.assignmentById.get(card.assignmentId) ?? null;
        // Trashed or gone, or on the board twice (two computers pulled it in): not shown.
        if (!a || a.deletedAt || seen.has(a.id)) continue;
        seen.add(a.id);
        const own = card.columnId ? byId.get(card.columnId) : undefined;
        column = own && own.kind === a.status ? own : firstOf(a.status);
      } else {
        column = (card.columnId ? byId.get(card.columnId) : undefined) ?? firstOf('todo');
      }
      if (!column) continue;
      out.push({
        card,
        assignment: a,
        key: `${this.prefix}-${card.number}`,
        title: a ? a.title : card.title,
        courseId: a ? a.courseId : card.courseId,
        dueDate: a ? a.dueDate : card.dueDate,
        dueTime: a ? a.dueTime : null,
        priority: a ? a.priority : card.priority,
        pageId: a ? a.pageId : card.pageId,
        attachments: a ? a.fileIds.length : 0,
        columnId: column.id,
        status: column.kind,
      });
    }
    return out.sort((x, y) => byKey(x.card, y.card));
  });

  itemById = $derived(new Map(this.items.map((i) => [i.card.id, i])));

  /** The columns with their cards, filtered. */
  lanes = $derived.by((): Lane[] => {
    const f = this.filter;
    const text = f.text.trim().toLocaleLowerCase();
    // "Due this week": the next seven days, as Study Hub counts them, and what's late and still open.
    const today = clock.today;
    const weekTo = addDays(today, 6);
    const passes = (i: PlanItem) =>
      (!text || i.title.toLocaleLowerCase().includes(text) || i.key.toLocaleLowerCase() === text) &&
      (f.course === null || (i.courseId ?? '') === f.course) &&
      (!f.priority || i.priority === f.priority) &&
      (!f.week || (i.dueDate !== null && i.dueDate <= weekTo && (i.dueDate >= today || i.status !== 'done')));
    return this.boardColumns.map((column) => {
      const all = this.items.filter((i) => i.columnId === column.id);
      return { column, name: this.columnName(column), items: all.filter(passes), total: all.length };
    });
  });

  /** Filters narrowing the board now. */
  filtering = $derived(!!this.filter.text.trim() || this.filter.course !== null || this.filter.priority > 0 || this.filter.week);

  /** Assignments that could be pulled onto this board: open, and not on it yet. */
  pullable = $derived.by(() => {
    const on = new Set(this.items.flatMap((i) => (i.assignment ? [i.assignment.id] : [])));
    return planner.live.filter((a) => a.status !== 'done' && !on.has(a.id));
  });

  boardName(b: PlanBoard): string {
    return b.name || (b.id === DEFAULT_BOARD ? t('plan.board.defaultName') : t('plan.board.untitled'));
  }

  columnName(c: PlanColumn): string {
    if (c.name) return c.name;
    const key = DEFAULT_COLUMNS[c.id];
    return key ? t(key) : t('plan.column.untitled');
  }

  // ---------------------------------------------------------------- loading

  async load() {
    if (this.dragging) {
      this.#reloadWaiting = true;
      return;
    }
    await this.#chain;
    await this.flushTyping();
    try {
      const data = await api.planLoad();
      this.boards = data.boards;
      this.columns = data.columns;
      this.cards = data.cards;
      this.loaded = true;
      if (this.inspecting && !this.itemById.has(this.inspecting)) this.inspecting = null;
    } catch (e) {
      ui.error(e);
    }
  }

  /** After a drag: a reload that came in meanwhile happens now. */
  dragEnded() {
    this.dragging = false;
    if (this.#reloadWaiting) {
      this.#reloadWaiting = false;
      void this.load();
    }
  }

  #save(changes: PlanChanges) {
    if (!changes.boards?.length && !changes.columns?.length && !changes.cards?.length) return;
    this.#chain = this.#chain
      .then(() => api.planSave(changes))
      .catch((e) => {
        ui.error(e);
        // What shows may no longer be what's saved: show what is.
        void this.load();
      });
  }

  /** Runs a change and saves it; with `undo`, says so with a way back. */
  #edit(run: (e: Edit) => void, undo?: string): Step | null {
    const e = new Edit(this);
    run(e);
    const after = { boards: new Map<string, Rec | null>(), columns: new Map<string, Rec | null>(), cards: new Map<string, Rec | null>() };
    const changes: Required<PlanChanges> = { boards: [], columns: [], cards: [] };
    for (const kind of ['boards', 'columns', 'cards'] as Kind[]) {
      for (const [id, was] of e.before[kind]) {
        const now = (this[kind] as Rec[]).find((x) => x.id === id) ?? null;
        after[kind].set(id, now ? clone(now) : null);
        const d = diff(kind, was, now);
        if (d) (changes[kind] as unknown[]).push(d);
      }
    }
    this.#save(changes);
    const step = { before: e.before, after, statuses: e.statuses };
    if (undo && (changes.boards.length || changes.columns.length || changes.cards.length || e.statuses.size)) {
      ui.toast(undo, { label: t('common.actions.undo'), run: () => this.#undo(step) });
    }
    return step;
  }

  #undo(step: Step) {
    const changes: Required<PlanChanges> = { boards: [], columns: [], cards: [] };
    for (const kind of ['boards', 'columns', 'cards'] as Kind[]) {
      const list = this[kind] as Rec[];
      for (const [id, was] of step.before[kind]) {
        const then = step.after[kind].get(id) ?? null;
        const i = list.findIndex((x) => x.id === id);
        if (!was) {
          if (i >= 0) list.splice(i, 1);
          if (then) changes[kind].push({ id, deleted: true } as never);
          continue;
        }
        if (i >= 0) Object.assign(list[i], clone(was));
        else list.push(clone(was) as never);
        const d = diff(kind, then, was);
        if (d) (changes[kind] as unknown[]).push(d);
        else if (!then) (changes[kind] as unknown[]).push({ id, deleted: false });
      }
    }
    this.#save(changes);
    for (const [id, status] of step.statuses) planner.updateAssignment(id, { status }, { immediate: true });
  }

  // ----------------------------------------------------------------- boards

  /** Shows another board. */
  switchBoard(id: string) {
    this.inspecting = null;
    this.composing = null;
    store.openPlan(id);
  }

  async newBoard() {
    const res = await ui.prompt({
      title: t('plan.board.newTitle'),
      placeholder: t('plan.board.namePlaceholder'),
      confirmLabel: t('plan.board.create'),
      icon: 'board',
    });
    if (!res) return;
    const last = this.ordered[this.ordered.length - 1];
    const id = newId();
    const now = Date.now();
    this.#edit((e) => {
      e.add('boards', { id, name: res.value, sortKey: keyBetween(last?.sortKey ?? null, null), createdAt: now, updatedAt: now, nextNumber: 1 });
      const keys = keysBetween(null, null, 4);
      const cols: [TextKey, AssignmentStatus][] = [
        ['plan.columns.todo', 'todo'],
        ['plan.columns.doing', 'doing'],
        ['plan.columns.review', 'doing'],
        ['plan.columns.done', 'done'],
      ];
      cols.forEach(([name, kind], i) =>
        e.add('columns', { id: newId(), boardId: id, name: t(name), kind, sortKey: keys[i], collapsed: false, createdAt: now, updatedAt: now }),
      );
    });
    this.switchBoard(id);
  }

  async renameBoard(id: string) {
    const b = this.boards.find((x) => x.id === id);
    if (!b) return;
    const res = await ui.prompt({ title: t('plan.board.renameTitle'), value: this.boardName(b), confirmLabel: t('common.actions.rename'), icon: 'board' });
    if (!res || res.value === this.boardName(b)) return;
    this.#edit((e) => {
      const x = e.touch('boards', id);
      if (x) x.name = res.value;
    });
  }

  /** Deletes a board (never the last one), with a way back. */
  deleteBoard(id: string) {
    const b = this.boards.find((x) => x.id === id);
    if (!b || this.boards.length <= 1) return;
    const name = this.boardName(b);
    const next = this.ordered.find((x) => x.id !== id);
    this.#edit((e) => e.remove('boards', id), t('plan.board.deleted', { name }));
    // Its columns and cards go with it here too (they're kept, hidden, for Undo).
    if (next && this.board?.id !== next.id) this.switchBoard(next.id);
  }

  // ---------------------------------------------------------------- columns

  #sorted(boardId: string) {
    return this.columns.filter((c) => c.boardId === boardId).sort(byKey);
  }

  async addColumn() {
    const board = this.board;
    if (!board || this.boardColumns.length >= MAX_COLUMNS) return;
    const res = await ui.prompt({ title: t('plan.column.newTitle'), placeholder: t('plan.column.namePlaceholder'), confirmLabel: t('plan.column.add'), icon: 'board' });
    if (!res) return;
    const cols = this.#sorted(board.id);
    // Before the first Done column: new steps usually come before the end.
    const done = cols.findIndex((c) => c.kind === 'done');
    const at = done >= 0 ? done : cols.length;
    const now = Date.now();
    this.#edit((e) =>
      e.add('columns', {
        id: newId(),
        boardId: board.id,
        name: res.value,
        kind: 'doing',
        sortKey: keyBetween(cols[at - 1]?.sortKey ?? null, cols[at]?.sortKey ?? null),
        collapsed: false,
        createdAt: now,
        updatedAt: now,
      }),
    );
  }

  async renameColumn(id: string) {
    const c = this.columns.find((x) => x.id === id);
    if (!c) return;
    const res = await ui.prompt({ title: t('plan.column.renameTitle'), value: this.columnName(c), confirmLabel: t('common.actions.rename'), icon: 'pencil' });
    if (!res || res.value === this.columnName(c)) return;
    this.#edit((e) => {
      const x = e.touch('columns', id);
      if (x) x.name = res.value;
    });
  }

  /** Moves a column to place `to` among the board's columns (as dropped). */
  moveColumn(id: string, to: number) {
    const c = this.columns.find((x) => x.id === id);
    if (!c) return;
    const all = this.#sorted(c.boardId);
    const from = all.findIndex((x) => x.id === id);
    const rest = all.filter((x) => x.id !== id);
    to = Math.max(0, Math.min(to, rest.length));
    if (to === from) return;
    this.#edit((e) => {
      const keys = this.#keyAt(e, 'columns', rest, to);
      const x = e.touch('columns', id);
      if (x) x.sortKey = keys;
    }, t('plan.toast.columnMoved', { name: this.columnName(c) }));
  }

  toggleCollapsed(id: string) {
    this.#edit((e) => {
      const x = e.touch('columns', id);
      if (x) x.collapsed = !x.collapsed;
    });
  }

  /** Whether a column may change kind or go: every board keeps one of each kind. */
  lastOfKind(c: PlanColumn): boolean {
    return !this.columns.some((x) => x.boardId === c.boardId && x.id !== c.id && x.kind === c.kind);
  }

  setKind(id: string, kind: AssignmentStatus) {
    const c = this.columns.find((x) => x.id === id);
    if (!c || c.kind === kind || this.lastOfKind(c)) return;
    this.#edit((e) => {
      const x = e.touch('columns', id);
      if (!x) return;
      x.kind = kind;
      // Its assignments follow: what's in a Done column is done.
      for (const i of this.items) if (i.columnId === id && i.assignment) e.status(i.assignment.id, kind);
    }, t('plan.toast.kindChanged', { name: this.columnName(c) }));
  }

  /** Deletes a column; its cards go to another column of its kind (or the first). */
  deleteColumn(id: string) {
    const c = this.columns.find((x) => x.id === id);
    if (!c || this.lastOfKind(c)) return;
    const rest = this.#sorted(c.boardId).filter((x) => x.id !== id);
    const target = rest.find((x) => x.kind === c.kind) ?? rest[0];
    if (!target) return;
    const moving = this.items.filter((i) => i.columnId === id);
    const there = this.items.filter((i) => i.columnId === target.id);
    const keys = keysBetween(there[there.length - 1]?.card.sortKey ?? null, null, moving.length);
    this.#edit((e) => {
      moving.forEach((i, n) => {
        const x = e.touch('cards', i.card.id);
        if (!x) return;
        x.columnId = target.id;
        x.sortKey = keys[n];
        if (i.assignment) e.status(i.assignment.id, target.kind);
      });
      e.remove('columns', id);
    }, t('plan.toast.columnDeleted', { name: this.columnName(c) }));
  }

  // ------------------------------------------------------------------ cards

  /**
   * A key for a record going in at place `to` of `list` (in order, without
   * it). Keys that don't sort (two computers gave the same one) are given
   * new ones first, as part of the same change.
   */
  #keyAt(e: Edit, kind: 'columns' | 'cards', list: { id: string; sortKey: string }[], to: number): string {
    const ordered = list.every((x, i) => i === 0 || list[i - 1].sortKey < x.sortKey);
    if (!ordered) {
      const keys = keysBetween(null, null, list.length);
      list.forEach((x, i) => {
        const rec = e.touch(kind, x.id);
        if (rec) rec.sortKey = keys[i];
      });
      list = list.map((x, i) => ({ id: x.id, sortKey: keys[i] }));
    }
    return keyBetween(list[to - 1]?.sortKey ?? null, list[to]?.sortKey ?? null);
  }

  /** Cards in a column in order (filters aside), as records with their keys. */
  #inColumn(columnId: string, without?: string) {
    return this.items.filter((i) => i.columnId === columnId && i.card.id !== without).map((i) => i.card);
  }

  /**
   * Moves a card into a column, before `beforeId` (null: at the end). A linked
   * card moved to another kind of column changes its assignment's status.
   */
  moveCard(cardId: string, columnId: string, beforeId: string | null, { toast = true } = {}) {
    const item = this.itemById.get(cardId);
    const column = this.columns.find((c) => c.id === columnId);
    if (!item || !column) return;
    const list = this.#inColumn(columnId, cardId);
    const to = beforeId ? list.findIndex((c) => c.id === beforeId) : list.length;
    const at = to < 0 ? list.length : to;
    // Dropped where it already was.
    if (item.columnId === columnId && this.#inColumn(columnId).findIndex((c) => c.id === cardId) === at) return;
    const name = this.columnName(column);
    this.#edit(
      (e) => {
        const key = this.#keyAt(e, 'cards', list, at);
        const x = e.touch('cards', cardId);
        if (!x) return;
        x.columnId = columnId;
        x.sortKey = key;
        if (item.assignment) e.status(item.assignment.id, column.kind);
      },
      toast ? (item.columnId === columnId ? t('plan.toast.reordered') : t('plan.toast.moved', { name })) : undefined,
    );
  }

  /** Alt+arrows: up and down within the column, left and right across columns. */
  nudge(cardId: string, dir: 'up' | 'down' | 'left' | 'right'): boolean {
    const item = this.itemById.get(cardId);
    if (!item) return false;
    const lanes = this.lanes;
    const li = lanes.findIndex((l) => l.column.id === item.columnId);
    const lane = lanes[li];
    if (!lane) return false;
    const pos = lane.items.findIndex((i) => i.card.id === cardId);
    if (dir === 'up' || dir === 'down') {
      const next = dir === 'up' ? pos - 1 : pos + 1;
      if (next < 0 || next >= lane.items.length) return false;
      const before = dir === 'up' ? lane.items[next].card.id : (lane.items[next + 1]?.card.id ?? null);
      this.moveCard(cardId, lane.column.id, before);
      return true;
    }
    const target = lanes[dir === 'left' ? li - 1 : li + 1];
    if (!target) return false;
    const before = target.items[Math.min(pos, target.items.length)]?.card.id ?? null;
    this.moveCard(cardId, target.column.id, before);
    return true;
  }

  /** The round check: done goes to the top of the first Done column; undone to the top of the first To do. */
  toggleDone(cardId: string) {
    const item = this.itemById.get(cardId);
    if (!item) return;
    const kind: AssignmentStatus = item.status === 'done' ? 'todo' : 'done';
    const column = this.boardColumns.find((c) => c.kind === kind);
    if (!column) {
      if (item.assignment) planner.updateAssignment(item.assignment.id, { status: kind }, { immediate: true });
      return;
    }
    const first = this.#inColumn(column.id, cardId)[0];
    this.moveCard(cardId, column.id, first?.id ?? null);
  }

  #newCard(columnId: string, fields: Partial<PlanCard>, sortKey: string): PlanCard | null {
    const board = this.board;
    if (!board) return null;
    const now = Date.now();
    const number = board.nextNumber;
    board.nextNumber += 1;
    return {
      id: newId(),
      boardId: board.id,
      columnId,
      sortKey,
      number,
      assignmentId: null,
      title: '',
      notes: '',
      courseId: null,
      pageId: null,
      dueDate: null,
      priority: 0,
      points: null,
      estimateMin: null,
      checklist: [],
      createdAt: now,
      updatedAt: now,
      ...fields,
    };
  }

  /** Quick add: a card at the end of the column. */
  addCard(columnId: string, title: string): PlanCard | null {
    title = title.trim();
    if (!title) return null;
    const list = this.#inColumn(columnId);
    const card = this.#newCard(columnId, { title }, keyBetween(list[list.length - 1]?.sortKey ?? null, null));
    if (!card) return null;
    this.#edit((e) => e.add('cards', card));
    return card;
  }

  /** "+ New card": an untitled card at the top of the first To do column, open in the inspector. */
  newCard() {
    const column = this.boardColumns.find((c) => c.kind === 'todo') ?? this.boardColumns[0];
    if (!column) return;
    const first = this.#inColumn(column.id)[0];
    const card = this.#newCard(column.id, { title: '' }, keyBetween(null, first?.sortKey ?? null));
    if (!card) return;
    this.#edit((e) => e.add('cards', card));
    this.inspecting = card.id;
  }

  /** Puts assignments on the board, each in the first column of its status. */
  pull(ids: string[]) {
    const board = this.board;
    if (!board || !ids.length) return;
    const cols = this.boardColumns;
    if (!cols.length) return;
    const list = ids.flatMap((id) => {
      const a = planner.assignmentById.get(id);
      return a && !a.deletedAt ? [a] : [];
    });
    if (!list.length) return;
    const ends = new Map<string, string | null>();
    this.#edit((e) => {
      for (const a of list) {
        const column = cols.find((c) => c.kind === a.status) ?? cols[0];
        if (!ends.has(column.id)) {
          const there = this.#inColumn(column.id);
          ends.set(column.id, there[there.length - 1]?.sortKey ?? null);
        }
        const key = keyBetween(ends.get(column.id)!, null);
        ends.set(column.id, key);
        const card = this.#newCard(column.id, { assignmentId: a.id }, key);
        if (card) e.add('cards', card);
      }
    }, t('plan.pull.added', { count: list.length }));
  }

  /** Edits a card's own fields. `typing`: saved shortly after (the title and notes). */
  updateCard(id: string, patch: Partial<Pick<PlanCard, 'title' | 'notes' | 'courseId' | 'pageId' | 'dueDate' | 'priority' | 'points' | 'estimateMin' | 'checklist'>>, { typing = false } = {}) {
    const card = this.cards.find((c) => c.id === id);
    if (!card) return;
    if (!typing) {
      this.#edit((e) => {
        const x = e.touch('cards', id);
        if (x) Object.assign(x, patch);
      });
      return;
    }
    Object.assign(card, patch);
    this.#typing.set(id, { ...(this.#typing.get(id) ?? {}), ...clone(patch) });
    if (this.#typingTimer) clearTimeout(this.#typingTimer);
    this.#typingTimer = setTimeout(() => void this.flushTyping(), 400);
  }

  /** Saves typing that's waiting (closing the inspector, leaving Plan). */
  flushTyping() {
    if (this.#typingTimer) clearTimeout(this.#typingTimer);
    this.#typingTimer = null;
    if (!this.#typing.size) return this.#chain;
    const cards = [...this.#typing].map(([id, patch]) => ({ id, ...patch }));
    this.#typing.clear();
    this.#save({ cards });
    return this.#chain;
  }

  setChecklist(id: string, checklist: ChecklistItem[]) {
    this.updateCard(id, { checklist });
  }

  /** Removes a card from the board (an assignment stays in the Study Hub), with a way back. */
  deleteCard(id: string) {
    const item = this.itemById.get(id);
    if (!item) return;
    if (this.inspecting === id) this.inspecting = null;
    this.#edit((e) => e.remove('cards', id), item.assignment ? t('plan.toast.removed', { title: item.title }) : t('plan.toast.deleted', { title: item.title || t('plan.card.untitled') }));
  }

  /** Example cards on the board, for a first look; undone in one step. */
  loadSample() {
    const cols = this.boardColumns;
    const of = (kind: AssignmentStatus, n = 0) => cols.filter((c) => c.kind === kind)[n] ?? cols.find((c) => c.kind === kind) ?? cols[0];
    if (!cols.length) return;
    const today = clock.today;
    const course = (n: number) => planner.courses[n]?.id ?? null;
    const sample: { column: PlanColumn; card: Partial<PlanCard> }[] = [
      {
        column: of('todo'),
        card: {
          title: t('plan.sample.essay'),
          courseId: course(1),
          dueDate: addDays(today, 2),
          priority: 3,
          points: 3,
          checklist: [
            { id: newId(), text: t('plan.sample.essaySources'), done: true },
            { id: newId(), text: t('plan.sample.essayOutline'), done: false },
            { id: newId(), text: t('plan.sample.essayDraft'), done: false },
          ],
        },
      },
      { column: of('todo'), card: { title: t('plan.sample.reading'), courseId: course(0), dueDate: addDays(today, 4), priority: 1, estimateMin: 45 } },
      { column: of('todo'), card: { title: t('plan.sample.flashcards'), courseId: course(0), estimateMin: 20 } },
      { column: of('doing'), card: { title: t('plan.sample.problemSet'), courseId: course(2), dueDate: today, priority: 2, points: 2 } },
      { column: of('doing', 1), card: { title: t('plan.sample.lab'), courseId: course(0), dueDate: addDays(today, -1), priority: 2 } },
      { column: of('done'), card: { title: t('plan.sample.quiz'), courseId: course(2) } },
    ];
    const ends = new Map<string, string | null>();
    this.#edit((e) => {
      for (const { column, card } of sample) {
        if (!ends.has(column.id)) {
          const list = this.#inColumn(column.id);
          ends.set(column.id, list[list.length - 1]?.sortKey ?? null);
        }
        const key = keyBetween(ends.get(column.id)!, null);
        ends.set(column.id, key);
        const made = this.#newCard(column.id, card, key);
        if (made) e.add('cards', made);
      }
    }, t('plan.toast.sampleLoaded'));
  }

  /** Days until a due date (negative: overdue), for the card's label. */
  daysUntil(date: string): number {
    return diffDays(clock.today, date);
  }

  readonly kinds = KINDS;
}

export const plan = new Plan();
