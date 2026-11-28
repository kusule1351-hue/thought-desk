/**
 * Bringing a folder of Markdown notes in (an Obsidian vault, or a folder this
 * app exported): every note becomes a page under one new page named after
 * the folder, with its folders as the pages above it, its links as page
 * links, and the pictures and files it shows copied into the library.
 * Nothing that was here before is changed, so moving that one page to the
 * Trash takes the whole import back.
 */

import { getText, getTextSerializersFromSchema } from '@tiptap/core';
import { Fragment, type Node as PmNode } from '@tiptap/pm/model';
import { open } from '@tauri-apps/plugin-dialog';
import { api, fileUrl } from '../api';
import { fromMarkdown, type Reading } from '../assistant/from-markdown';
import { syncNow } from '../assistant/notes';
import { fileName } from '../export-workspace';
import { t } from '../i18n';
import { fileKind, library } from '../library.svelte';
import type { JNode } from '../markdown';
import { prefs } from '../prefs.svelte';
import { store } from '../store.svelte';
import { syncSchema } from '../sync/schema';
import { tags as tagStore } from '../tags.svelte';
import type { FileMeta } from '../types';
import { frontMatter, listOf, stemOf, tagsIn, Vault, type Listed, type Planned, type Properties } from './vault';

/** Where an import reads from: a folder on this computer (read by the Rust side). */
export interface Source {
  name: string;
  files: Listed[];
  /** The text of each file, or null for one that can't be read. */
  read(paths: string[]): Promise<(string | null)[]>;
  /** Copies a file into the library. */
  attach(path: string): Promise<FileMeta>;
}

/** What a chosen folder holds, before anything is brought in. */
export interface Found {
  source: Source;
  vault: Vault;
  /** Files beside the notes; the ones a note shows come along. */
  others: number;
}

export interface Progress {
  step: 'reading' | 'pages' | 'files' | 'writing';
  done: number;
  total: number;
}

export interface Outcome {
  rootId: string;
  /** Notes that became pages. */
  notes: number;
  /** Pictures and files copied into the library. */
  files: number;
  /** Notes kept as plain text because their Markdown made something a page can't hold. */
  plain: number;
  /** Notes and files that couldn't be read. */
  missed: number;
  stopped: boolean;
}

/** As the Files view has it: big enough for a lecture recording. */
const MAX_FILE_BYTES = 250 * 1024 * 1024;
/** Text read from the folder at a time. */
const READ_BYTES = 2_000_000;
const READ_FILES = 200;

/** Asks for a folder and looks through it. Null when no folder was chosen. */
export async function chooseFolder(): Promise<Found | null> {
  const dir = await open({ directory: true, title: t('sheets.importNotes.chooseFolder') });
  if (typeof dir !== 'string' || !dir) return null;
  const folder = await api.importBegin(dir);
  const source: Source = { name: folder.name, files: folder.files, read: (paths) => api.importRead(paths), attach: (path) => api.importAttach(path) };
  return found(source);
}

export function found(source: Source): Found {
  const vault = new Vault(source.name || t('sheets.importNotes.folderFallback'), source.files);
  return { source, vault, others: vault.files.size };
}

/** Notes in batches small enough to read at once. */
function* batches(paths: string[], sizes: Map<string, number>): Generator<string[]> {
  let batch: string[] = [];
  let bytes = 0;
  for (const path of paths) {
    const size = sizes.get(path) ?? 0;
    if (batch.length && (batch.length >= READ_FILES || bytes + size > READ_BYTES)) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(path);
    bytes += size;
  }
  if (batch.length) yield batch;
}

/** What a note says about itself before its text: kept from the first reading for the second. */
interface About {
  icon: string;
  favorite: boolean;
  tags: string[];
  title: string;
}

/** Properties that become something of the page's own, or that only the other app reads. */
const TAKEN = new Set(['tags', 'tag', 'aliases', 'alias', 'icon', 'favorite', 'title', 'created', 'updated', 'cssclass', 'cssclasses', 'publish']);

const EMOJI = /^\p{Extended_Pictographic}/u;

function about(properties: Properties): About {
  const icon = [properties.get('icon')].flat()[0]?.trim() ?? '';
  const title = properties.get('title');
  return {
    // Only an emoji is an icon here; other apps' icon names mean nothing to this one.
    icon: EMOJI.test(icon) && [...icon].length <= 8 ? icon : '',
    favorite: String(properties.get('favorite') ?? '').toLowerCase() === 'true',
    tags: [...listOf(properties.get('tags'), /[,\s]+/), ...listOf(properties.get('tag'), /[,\s]+/)],
    title: typeof title === 'string' ? title.trim() : '',
  };
}

/** The properties nothing here has a place for, as the note's first lines, so they aren't lost. */
function leftover(properties: Properties): JNode[] {
  const content: JNode[] = [];
  for (const [key, value] of properties) {
    const shown = Array.isArray(value) ? value.join(', ') : value;
    if (TAKEN.has(key.toLowerCase()) || !shown) continue;
    if (content.length) content.push({ type: 'hardBreak' });
    content.push({ type: 'text', text: `${key}: `, marks: [{ type: 'bold' }] }, { type: 'text', text: shown });
  }
  return content.length ? [{ type: 'paragraph', content }] : [];
}

const wordsOf = (nodes: JNode[] | undefined): string => (nodes ?? []).map((n) => n.text ?? wordsOf(n.content)).join('');

/**
 * A note's title and the blocks under it. A file's name is its title made
 * safe for a disk ("Why?" is saved as "Why"), so a first heading that says
 * the same is the real title, and isn't said twice.
 */
function titled(stem: string, asked: string, blocks: JNode[]): { title: string; blocks: JNode[] } {
  const first = blocks[0];
  const heading = first?.type === 'heading' && first.attrs?.level === 1 ? wordsOf(first.content).trim() : '';
  const same = (a: string, b: string) => fileName(a).toLowerCase() === fileName(b).toLowerCase();
  if (heading && (same(heading, stem) || same(heading, stem.replace(/ \(\d+\)$/, '')) || (asked && same(heading, asked)))) return { title: asked || heading, blocks: blocks.slice(1) };
  return { title: asked || stem, blocks };
}

/** A line that is only `📎 [name](file)`, as this app's export writes a file's card: the card again. */
function fileCards(blocks: JNode[]): JNode[] {
  return blocks.map((b) => {
    const [clip, file, ...more] = b.content ?? [];
    const card = b.type === 'paragraph' && !more.length && clip?.type === 'text' && clip.text?.trim() === '📎' && file?.type === 'mention' && file.attrs?.kind === 'file';
    return card ? { type: 'fileBlock', attrs: { id: file.attrs!.id } } : b;
  });
}

/** Every `#tag` in the text, outside code. */
function inlineTags(blocks: JNode[], out: string[] = []): string[] {
  for (const b of blocks) {
    if (b.type === 'codeBlock') continue;
    if (b.type === 'text' && b.text && !b.marks?.some((m) => m.type === 'code')) out.push(...tagsIn(b.text));
    if (b.content) inlineTags(b.content, out);
  }
  return out;
}

/**
 * Lets the window draw and take clicks now and then: thousands of notes are
 * read without a pause otherwise, and the bar wouldn't move nor Stop answer.
 */
function breather(every = 40) {
  let last = performance.now();
  return async () => {
    if (performance.now() - last < every) return;
    await new Promise((resolve) => setTimeout(resolve));
    last = performance.now();
  };
}

export async function runImport({ source, vault }: Found, onProgress: (p: Progress) => void, stopped: () => boolean): Promise<Outcome> {
  const breathe = breather();
  const sizes = new Map(source.files.map((f) => [f.path, f.size]));
  const outcome: Outcome = { rootId: '', notes: 0, files: 0, plain: 0, missed: 0, stopped: false };
  const abouts = new Map<string, About>();
  const used = new Map<string, Listed>();

  // What each note links to and shows has to exist before its text is written:
  // a first reading finds the other names notes go by and the files they use.
  const collect = (from: string): Reading => {
    const take = (target: string) => {
      const file = vault.file(target, from);
      if (file) used.set(file.path, file);
      return null;
    };
    return { noteApp: true, embed: take, link: take };
  };
  let done = 0;
  for (const batch of batches(vault.notes, sizes)) {
    if (stopped()) break;
    const texts = await source.read(batch);
    for (const [i, path] of batch.entries()) {
      const text = texts[i];
      onProgress({ step: 'reading', done: ++done, total: vault.notes.length });
      if (text === null || text === undefined) {
        outcome.missed++;
        continue;
      }
      const { properties, body } = frontMatter(text);
      for (const alias of [...listOf(properties.get('aliases')), ...listOf(properties.get('alias'))]) vault.alias(alias, path);
      abouts.set(path, about(properties));
      try {
        fromMarkdown(body, collect(path));
      } catch (e) {
        console.warn('Import: could not read', path, e);
      }
      await breathe();
    }
  }

  // The pages, parents first, in the folder's order. A note that couldn't be
  // read is left out, unless other pages need it above them.
  const ids = new Map<string, string>();
  const makes = (p: Planned): number => (p.path === null || abouts.has(p.path) ? 1 : 0) + p.children.reduce((n, c) => n + makes(c), 0);
  const total = makes(vault.root);
  let made = 0;
  const make = async (planned: Planned, parentId: string | null): Promise<string | null> => {
    if (stopped() || !makes(planned)) return null;
    const known = planned.path ? abouts.get(planned.path) : undefined;
    const meta = await api.createPage(parentId, null, known?.title || planned.title, known?.icon ?? '');
    if (planned.path && known) ids.set(planned.path, meta.id);
    onProgress({ step: 'pages', done: ++made, total });
    await breathe();
    for (const child of planned.children) await make(child, meta.id);
    return meta.id;
  };
  if (!stopped()) outcome.rootId = (await make(vault.root, null)) ?? '';

  // The pictures and files the notes show.
  const files = new Map<string, FileMeta>();
  done = 0;
  for (const file of used.values()) {
    if (stopped()) break;
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('too large');
      const meta = await source.attach(file.path);
      files.set(file.path, meta);
      library.files.push(meta);
      outcome.files++;
    } catch (e) {
      console.warn('Import: could not copy', file.path, e);
      outcome.missed++;
    }
    onProgress({ step: 'files', done: ++done, total: used.size });
    await breathe();
  }

  // The pages are known to the app before their text is written, so a link's
  // words (the title of the page it leads to) are found by search too.
  await store.refresh();

  const schema = syncSchema();
  const docOf = (blocks: JNode[]): PmNode => {
    const doc = schema.topNodeType.create(null, Fragment.fromArray((blocks.length ? blocks : [{ type: 'paragraph' }]).map((b) => schema.nodeFromJSON(b))));
    doc.check();
    return doc;
  };
  const reading = (from: string): Reading => {
    const page = (target: string): JNode | null => {
      const note = vault.note(target, from);
      const id = note ? ids.get(note) : undefined;
      return id ? { type: 'mention', attrs: { id, kind: 'page' } } : null;
    };
    const file = (target: string) => {
      const listed = vault.file(target, from);
      return listed ? (files.get(listed.path) ?? null) : null;
    };
    return {
      noteApp: true,
      resolve: (target) => page(target)?.attrs?.id ?? null,
      embed: (target, words) => {
        const meta = file(target);
        if (meta) return fileKind(meta) === 'image' ? { type: 'image', attrs: { src: fileUrl(meta.stored), alt: words } } : { type: 'fileBlock', attrs: { id: meta.id } };
        // A picture on the web is shown from there, as it was. A note shown inside another is linked.
        if (/^https:\/\//i.test(target)) return { type: 'image', attrs: { src: target, alt: words } };
        return page(target);
      },
      link: (address) => {
        const meta = file(address);
        return meta ? { type: 'mention', attrs: { id: meta.id, kind: 'file' } } : page(address);
      },
    };
  };

  const writing = vault.notes.filter((path) => ids.has(path));
  done = 0;
  for (const batch of batches(writing, sizes)) {
    if (stopped()) break;
    const texts = await source.read(batch);
    for (const [i, path] of batch.entries()) {
      if (stopped()) break;
      const id = ids.get(path)!;
      const text = texts[i];
      const known = abouts.get(path)!;
      if (text === null || text === undefined) {
        outcome.missed++;
        continue;
      }
      const { properties, body } = frontMatter(text);
      let title = known.title || stemOf(path);
      let doc: PmNode;
      let noted: string[] = [];
      try {
        const read = titled(stemOf(path), known.title, fileCards(fromMarkdown(body, reading(path))));
        title = read.title;
        noted = inlineTags(read.blocks);
        doc = docOf([...leftover(properties), ...read.blocks]);
      } catch (e) {
        // Nothing is lost: the note's own text, as it was written.
        console.warn('Import: kept as plain text', path, e);
        doc = docOf([{ type: 'codeBlock', attrs: { language: 'markdown' }, content: [{ type: 'text', text: text.replace(/\r\n?/g, '\n') }] }]);
        outcome.plain++;
      }
      const content = JSON.stringify(doc.toJSON());
      const searchable = getText(doc, { blockSeparator: '\n', textSerializers: getTextSerializersFromSchema(schema) });
      await api.updatePage(id, { content, text: searchable, ...(title !== (known.title || stemOf(path)) ? { title } : {}), ...(known.favorite ? { favorite: true } : {}) });
      const tagged = [...new Set([...known.tags, ...noted])];
      if (tagged.length) await api.setItemTags('pages', id, tagged);
      // Lists that follow a page's body (flashcards, to-dos) hear of it like any save.
      window.dispatchEvent(new CustomEvent('td:page-saved', { detail: { id, content } }));
      await syncNow(id);
      outcome.notes++;
      onProgress({ step: 'writing', done: ++done, total: writing.length });
      await breathe();
    }
  }

  outcome.stopped = stopped();
  await Promise.all([store.refresh(), tagStore.load()]);
  void library.refreshUsage();
  if (outcome.rootId) prefs.expanded[outcome.rootId] = true;
  return outcome;
}
