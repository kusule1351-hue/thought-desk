/**
 * A canvas's exports (PNG of all of it or of the selection, a JSON Canvas
 * file) and importing a JSON Canvas file into it, for the page menu. An open
 * board is read live (with what isn't saved yet and its selection); a closed
 * one from its stored body.
 */
import { api } from '../api';
import { fromMarkdown } from '../assistant/from-markdown';
import { titleOf as linkTitle } from '../editor/page-link';
import { t } from '../i18n';
import { pickFiles } from '../library.svelte';
import { blocksMarkdown, type JNode } from '../markdown';
import { store } from '../store.svelte';
import { textOf } from '../sync/text';
import { relativeWhen } from '../time';
import { ui } from '../ui.svelte';
import { renderPng } from './export-png';
import { fromJsonCanvas, toJsonCanvas, type Helpers } from './jsoncanvas';
import { parseBody, type Board, type Json } from './model';
import { boardOf } from './registry';
import { sanitize } from './richtext';

const savedMessage = (path: string) => t('pages.savedToDownloads', { file: path.split(/[\\/]/).pop()! });

/** The Markdown helpers JSON Canvas needs, with this app's page titles. */
export function helpers(): Helpers {
  return {
    toMarkdown: (blocks: Json[]) => blocksMarkdown(blocks as JNode[], linkTitle).join('\n\n').trim(),
    fromMarkdown: (markdown: string) => sanitize(fromMarkdown(markdown) as Json[]),
    titleOf: (id: string) => store.byId.get(id)?.title || t('common.untitled'),
  };
}

async function boardFor(id: string): Promise<Board> {
  const open = boardOf(id);
  if (open) {
    open.doc.flush();
    return open.doc.board;
  }
  await store.flush();
  return parseBody((await api.getPage(id)).content);
}

const nameOf = (id: string) => store.byId.get(id)?.title || t('common.untitled');

export async function exportPng(id: string, selection = false) {
  try {
    const board = await boardFor(id);
    const only = selection ? new Set(boardOf(id)?.selected() ?? []) : undefined;
    if (only && !only.size) return;
    const bytes = await renderPng(board, document.querySelector('.board') ?? document.documentElement, {
      titleOf: (p) => {
        const meta = store.byId.get(p);
        return meta && !meta.deletedAt ? meta.title || (meta.kind === 'database' ? t('common.untitledDatabase') : t('common.untitled')) : '';
      },
      excerptOf: async (p) => {
        const page = await api.getPage(p);
        let text = '';
        try {
          text = textOf(JSON.parse(page.content || '{}'));
        } catch {
          text = page.content.replace(/<[^>]+>/g, ' ');
        }
        return text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 12);
      },
      editedOf: (p) => {
        const meta = store.byId.get(p);
        if (!meta) return '';
        const when = relativeWhen(meta.updatedAt);
        if (when.kind === 'now') return t('shell.titleBar.edited.now');
        if (when.kind === 'relative') return t('shell.titleBar.edited.relative', { when: when.text });
        return t('shell.titleBar.edited.date', { date: when.text });
      },
      database: t('canvas.kinds.database'),
      missing: t('canvas.pageMissing'),
      embed: t('canvas.kinds.embed'),
    }, only);
    const path = await api.exportDocument(nameOf(id), 'png', bytes);
    ui.toast(savedMessage(path));
  } catch (e) {
    ui.error(e);
  }
}

export async function exportJsonCanvas(id: string) {
  try {
    const board = await boardFor(id);
    const json = JSON.stringify(toJsonCanvas(board, helpers()), null, '\t');
    const path = await api.exportDocument(nameOf(id), 'canvas', new TextEncoder().encode(json));
    ui.toast(savedMessage(path));
  } catch (e) {
    ui.error(e);
  }
}

/** Waits for a canvas's board to open (after opening its page). */
async function openBoard(id: string) {
  let open = boardOf(id);
  if (open) return open;
  store.open(id);
  for (let i = 0; i < 60 && !(open = boardOf(id)); i++) await new Promise((r) => setTimeout(r, 50));
  return open;
}

export async function importJsonCanvas(id: string) {
  const [file] = await pickFiles({ multiple: false, accept: '.canvas,application/json' });
  if (!file) return;
  let board: Board;
  try {
    board = fromJsonCanvas(JSON.parse(await file.text()), helpers());
  } catch {
    ui.toast(t('canvas.io.notCanvas', { name: file.name }));
    return;
  }
  if (!board.items.length) {
    ui.toast(t('canvas.io.nothing', { name: file.name }));
    return;
  }
  const open = await openBoard(id);
  if (!open) return;
  open.add(board);
  ui.toast(t('canvas.io.imported', { count: board.items.length }));
}
