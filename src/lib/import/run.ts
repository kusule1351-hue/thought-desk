/**
 * Bringing notes in from another app (an Obsidian vault, a Notion export, any
 * folder of Markdown): every note becomes a page under one new page named
 * after the folder, with its folders as the pages above it, its links as page
 * links, and the pictures and files it shows copied into the library. A
 * Notion database (its CSV) becomes a database, with its rows' pages as the
 * rows' own pages. Nothing that was here before is changed, so moving that
 * one page to the Trash takes the whole import back.
 *
 * What is left out, or comes in other than as it was, is listed with why
 * (`Skip`), for the sheet to show.
 */

import { getText, getTextSerializersFromSchema } from '@tiptap/core';
import { Fragment, type Node as PmNode } from '@tiptap/pm/model';
import { open } from '@tauri-apps/plugin-dialog';
import { api, fileUrl } from '../api';
import { fromMarkdown, type Reading } from '../assistant/from-markdown';
import { syncNow } from '../assistant/notes';
import { databases } from '../databases.svelte';
import { parse as parseCsv } from '../db/csv';
import { fileName } from '../export-workspace';
import { t } from '../i18n';
import { fileKind, library } from '../library.svelte';
import type { JNode } from '../markdown';
import { prefs } from '../prefs.svelte';
import { store } from '../store.svelte';
import { syncSchema } from '../sync/schema';
import { tags as tagStore } from '../tags.svelte';
import type { FileMeta } from '../types';
import { clean, detect, exportName, mapTarget, notionMarkdown, stripIds, withoutProperties, type Cleaned, type SourceKind } from './notion';
import { frontMatter, listOf, stemOf, tagsIn, Vault, type Listed, type Planned, type Properties } from './vault';

export type { SourceKind } from './notion';

/**
 * Why something didn't come in as it was:
 * - `app`: another app's board or drawing (a canvas), which a page can't show.
 * - `tooLarge`: a note over 2 MB, or a file over 250 MB.
 * - `unreadable`: it couldn't be read (damaged, locked, gone).
 * - `plain`: a note whose Markdown a page can't hold, kept as its text.
 * - `missing`: a note shows a picture or file that isn't in the folder (`detail` names it).
 * - `database`: a Notion database's CSV that couldn't become a database; its rows' pages came in as pages.
 * - `unsafe`: a name in a zip that leads out of the folder (or a link): left in the zip.
 * - `tooDeep`: inside more folders than an import goes into.
 */
export type SkipReason = 'app' | 'tooLarge' | 'unreadable' | 'plain' | 'missing' | 'database' | 'unsafe' | 'tooDeep';

export interface Skip {
  /** Where it is in the folder, as the person would know it (Notion's ids taken off). */
  path: string;
  reason: SkipReason;
  /** For `missing`: the picture or file the note shows. */
  detail?: string;
}

/** Where an import reads from: a folder (or an unpacked zip) on this computer, read by the Rust side. */
export interface Source {
  name: string;
  files: Listed[];
  /** A zip that was unpacked (only Notion hands out its notes so). */
  zip?: boolean;
  /** The folder has an Obsidian vault's own settings in it. */
  obsidian?: boolean;
  /** What a zip held that stayed in it. */
  skipped?: Skip[];
  /** The text of each file, or null for one that can't be read. */
  read(paths: string[]): Promise<(string | null)[]>;
  /** Copies a file into the library. */
  attach(path: string): Promise<FileMeta>;
}

/** What a chosen folder holds, before anything is brought in. */
export interface Found {
  source: Source;
  vault: Vault;
  kind: SourceKind;
  /** Files beside the notes; the ones a note shows come along. */
  others: number;
  /** Databases (Notion's CSVs) that will be made. */
  databases: number;
  /** What won't come in, known before anything starts. */
  skipped: Skip[];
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
  /** Databases made from CSVs. */
  databases: number;
  /** Pictures and files copied into the library. */
  files: number;
  /** Everything left out or changed, with why: what was known before, and what the import found. */
  skipped: Skip[];
  stopped: boolean;
}

/** As the Files view has it: big enough for a lecture recording. */
const MAX_FILE_BYTES = 250 * 1024 * 1024;
/** As import.rs reads a note: longer than this isn't one. */
const MAX_NOTE_BYTES = 2 << 20;
/** Text read from the folder at a time. */
const READ_BYTES = 2_000_000;
const READ_FILES = 200;

/**
 * Asks for a folder (an Obsidian vault, a folder of Markdown, an unzipped
 * Notion export) or a Notion export's zip, and looks through it. Null when
 * nothing was chosen.
 */
export async function choose(how: 'folder' | 'zip'): Promise<Found | null> {
  const picked =
    how === 'zip'
      ? await open({ multiple: false, directory: false, title: t('sheets.importNotes.chooseZip'), filters: [{ name: t('sheets.importNotes.zipFilter'), extensions: ['zip'] }] })
      : await open({ directory: true, title: t('sheets.importNotes.chooseFolder') });
  if (typeof picked !== 'string' || !picked) return null;
  const folder = how === 'zip' ? await api.importBeginZip(picked) : await api.importBegin(picked);
  return found({
    name: folder.name,
    files: folder.files,
    zip: how === 'zip',
    obsidian: folder.obsidian,
    skipped: (folder.skipped ?? []).map((s) => ({ path: s.path, reason: s.reason as SkipReason })),
    read: (paths) => api.importRead(paths),
    attach: (path) => api.importAttach(path),
  });
}

/** Ends what an import read from (an unpacked zip is removed). Safe to call whenever. */
export function finish() {
  return api.importEnd().catch(() => {});
}

export function found(source: Source): Found {
  const kind = detect(source.files, source);
  const fallback = t('sheets.importNotes.folderFallback');
  const known: Skip[] = (source.skipped ?? []).map((s) => ({ ...s, path: kind === 'notion' ? stripIds(s.path) : s.path }));
  let vault: Vault;
  let read = source;
  if (kind === 'notion') {
    const cleaned: Cleaned = clean(source.files);
    const real = (path: string) => cleaned.real.get(path) ?? path;
    vault = new Vault(exportName(source.name, t('sheets.importNotes.notionFallback')), cleaned.files, {
      rewrite: (target, from) => mapTarget(cleaned, target, from),
      suffixes: cleaned.suffixes,
      databases: cleaned.databases,
    });
    read = { ...source, files: cleaned.files, read: (paths) => source.read(paths.map(real)), attach: (path) => source.attach(real(path)) };
  } else vault = new Vault(source.name || fallback, source.files);
  for (const path of vault.unsupported) known.push({ path, reason: 'app' });
  const sizes = new Map(read.files.map((f) => [f.path, f.size]));
  for (const path of vault.notes) if ((sizes.get(path) ?? 0) > MAX_NOTE_BYTES) known.push({ path, reason: 'tooLarge' });
  const csvs = new Set(vault.databases.map((p) => p.toLowerCase()));
  return {
    source: read,
    vault,
    kind,
    others: [...vault.files.keys()].filter((p) => !csvs.has(p)).length,
    databases: vault.databases.length,
    skipped: sorted(known),
  };
}

const ORDER: SkipReason[] = ['unsafe', 'tooDeep', 'tooLarge', 'unreadable', 'database', 'missing', 'plain', 'app'];

/** Grouped by why, then by where; each once. */
function sorted(skips: Skip[]): Skip[] {
  const seen = new Set<string>();
  return skips
    .filter((s) => {
      const key = `${s.reason}\n${s.path}\n${s.detail ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => ORDER.indexOf(a.reason) - ORDER.indexOf(b.reason) || a.path.localeCompare(b.path, undefined, { numeric: true }) || (a.detail ?? '').localeCompare(b.detail ?? ''));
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

/** An address that names a file by its extension (`cell.png`, `notes.pdf`), not a note or a page. */
const FILE_LIKE = /\.(?!md$|markdown$)[a-z0-9]{1,8}$/i;
const WEB = /^[a-z][a-z0-9+.-]*:|^\/\/|^#/i;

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

export async function runImport(found: Found, onProgress: (p: Progress) => void, stopped: () => boolean): Promise<Outcome> {
  const { source, vault, kind } = found;
  const breathe = breather();
  const sizes = new Map(source.files.map((f) => [f.path, f.size]));
  const skips: Skip[] = [...found.skipped];
  const skip = (path: string, reason: SkipReason, detail?: string) => skips.push({ path, reason, ...(detail ? { detail } : {}) });
  const outcome: Outcome = { rootId: '', notes: 0, databases: 0, files: 0, skipped: [], stopped: false };
  const abouts = new Map<string, About>();
  /** Each note's first heading, when it opens with one: a Notion row is matched by it (its file name may be cut short). */
  const headings = new Map<string, string>();
  const used = new Map<string, Listed>();
  const csvs = new Set(vault.databases);
  /** A note's Markdown as a note app writes it (Notion's callouts as quotes). */
  const markdown = (text: string) => (kind === 'notion' ? notionMarkdown(text) : text);
  const unread = (path: string) => skip(path, (sizes.get(path) ?? 0) > MAX_NOTE_BYTES ? 'tooLarge' : 'unreadable');

  // What each note links to and shows has to exist before its text is written:
  // a first reading finds the other names notes go by and the files they use.
  const collect = (from: string): Reading => {
    const take = (shown: boolean) => (target: string) => {
      const file = vault.file(target, from);
      if (file) {
        if (!csvs.has(file.path)) used.set(file.path, file);
      } else if (!WEB.test(target.trim()) && FILE_LIKE.test(target.split(/[|#]/)[0].trim()) && (shown || !vault.note(target, from))) {
        // A picture or file the note shows that isn't in the folder: its words stay, and the list says so.
        const name = (() => {
          try {
            return decodeURIComponent(target.split('|')[0]);
          } catch {
            return target.split('|')[0];
          }
        })();
        skip(from, 'missing', stripIds(name.trim()).split('/').pop());
      }
      return null;
    };
    return { noteApp: true, embed: take(true), link: take(false) };
  };
  let done = 0;
  for (const batch of batches(vault.notes, sizes)) {
    if (stopped()) break;
    const texts = await source.read(batch);
    for (const [i, path] of batch.entries()) {
      const text = texts[i];
      onProgress({ step: 'reading', done: ++done, total: vault.notes.length });
      if (text === null || text === undefined) {
        unread(path);
        continue;
      }
      const { properties, body } = frontMatter(text);
      for (const alias of [...listOf(properties.get('aliases')), ...listOf(properties.get('alias'))]) vault.alias(alias, path);
      abouts.set(path, about(properties));
      const heading = /^#[ \t]+(.+?)[ \t#]*$/.exec(body.trimStart().split('\n')[0] ?? '');
      if (heading) headings.set(path, heading[1].trim());
      try {
        fromMarkdown(markdown(body), collect(path));
      } catch (e) {
        console.warn('Import: could not read', path, e);
      }
      await breathe();
    }
  }

  // The pages, parents first, in the folder's order. A note that couldn't be
  // read is left out, unless other pages need it above them.
  const ids = new Map<string, string>();
  /** A database's CSV → its page. */
  const dbIds = new Map<string, string>();
  /** Notes that are a database row's page → the database's columns, which their first lines repeat. */
  const rowColumns = new Map<string, Set<string>>();
  const makes = (p: Planned): number => (p.path === null || abouts.has(p.path) ? 1 : 0) + p.children.reduce((n, c) => n + makes(c), 0);
  const total = makes(vault.root);
  let made = 0;

  /**
   * A Notion database: its CSV becomes a database, and each row's page (by
   * its title, in order) becomes that row's page. A CSV that can't be made
   * into one (empty, too long, damaged) is listed, and its rows' pages come
   * in as pages under a page of its name instead (the caller makes that).
   */
  const database = async (planned: Planned, parentId: string): Promise<string | null> => {
    const csv = planned.database!;
    const [text] = await source.read([csv]);
    const table = text ? parseCsv(text) : [];
    const meta = table.length ? await databases.importText(planned.title, text!, { parentId, open: false, quiet: true }) : null;
    if (!meta) {
      skip(csv, 'database');
      return null;
    }
    dbIds.set(csv, meta.id);
    outcome.databases++;
    onProgress({ step: 'pages', done: ++made, total });
    const columns = new Set(table[0].map((h) => h.trim().toLowerCase()).filter(Boolean));
    const rows = databases.rowsOf(meta.id).map((r) => ({ id: r.id, title: databases.title(r).trim().toLowerCase() }));
    const taken = new Set<string>();
    for (const child of planned.children) {
      if (stopped()) break;
      const names =
        child.path && abouts.has(child.path)
          ? [abouts.get(child.path)!.title, headings.get(child.path), vault.titleParts(child.path).base].filter((n): n is string => !!n).map((n) => n.trim().toLowerCase())
          : [];
      const row = names.map((name) => rows.find((r) => !taken.has(r.id) && r.title === name)).find(Boolean);
      if (row && child.path) {
        taken.add(row.id);
        ids.set(child.path, row.id);
        rowColumns.set(child.path, columns);
        onProgress({ step: 'pages', done: ++made, total });
        for (const below of child.children) await make(below, row.id);
      } else {
        // A page in the database's folder that no row names: beside the database, not lost.
        await make(child, parentId);
      }
    }
    return meta.id;
  };

  const make = async (planned: Planned, parentId: string | null): Promise<string | null> => {
    if (stopped() || !makes(planned)) return null;
    if (planned.database && parentId) {
      const id = await database(planned, parentId);
      if (id) return id;
    }
    const known = planned.path ? abouts.get(planned.path) : undefined;
    const meta = await api.createPage(parentId, null, known?.title || planned.title, known?.icon ?? '');
    if (planned.path && known) ids.set(planned.path, meta.id);
    onProgress({ step: 'pages', done: ++made, total });
    await breathe();
    for (const child of planned.children) await make(child, meta.id);
    return meta.id;
  };
  // A Notion database made on its own (no rows, nothing else) still makes a root above it.
  if (!stopped()) outcome.rootId = (await make(vault.root.database ? { ...vault.root, database: undefined } : vault.root, null)) ?? '';

  // The pictures and files the notes show.
  const files = new Map<string, FileMeta>();
  done = 0;
  for (const file of used.values()) {
    if (stopped()) break;
    try {
      if (file.size > MAX_FILE_BYTES) {
        skip(file.path, 'tooLarge');
        throw new Error('too large');
      }
      const meta = await source.attach(file.path);
      files.set(file.path, meta);
      library.files.push(meta);
      outcome.files++;
    } catch (e) {
      console.warn('Import: could not copy', file.path, e);
      if (file.size <= MAX_FILE_BYTES) skip(file.path, 'unreadable');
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
    const file = (target: string): FileMeta | JNode | null => {
      const listed = vault.file(target, from);
      if (!listed) return null;
      // A link to a database's CSV leads to the database made from it.
      const db = dbIds.get(listed.path);
      if (db) return { type: 'mention', attrs: { id: db, kind: 'page' } };
      return files.get(listed.path) ?? null;
    };
    const isMeta = (f: FileMeta | JNode): f is FileMeta => 'stored' in f;
    return {
      noteApp: true,
      resolve: (target) => page(target)?.attrs?.id ?? null,
      embed: (target, words) => {
        const found = file(target);
        if (found && isMeta(found)) return fileKind(found) === 'image' ? { type: 'image', attrs: { src: fileUrl(found.stored), alt: words } } : { type: 'fileBlock', attrs: { id: found.id } };
        if (found) return found;
        // A picture on the web is shown from there, as it was. A note shown inside another is linked.
        if (/^https:\/\//i.test(target)) return { type: 'image', attrs: { src: target, alt: words } };
        return page(target);
      },
      link: (address) => {
        const found = file(address);
        if (found) return isMeta(found) ? { type: 'mention', attrs: { id: found.id, kind: 'file' } } : found;
        return page(address);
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
        unread(path);
        continue;
      }
      const { properties, body: written } = frontMatter(text);
      const columns = rowColumns.get(path);
      // A database row's page: its properties are the row's cells now, not lines of text.
      const body = columns ? withoutProperties(written, columns) : written;
      const planned = vault.titles.get(path) ?? stemOf(path);
      const { base, suffix } = vault.titleParts(path);
      let title = known.title || planned;
      let doc: PmNode;
      let noted: string[] = [];
      try {
        const read = titled(base, known.title, fileCards(fromMarkdown(markdown(body), reading(path))));
        title = known.title ? read.title : read.title + suffix;
        noted = inlineTags(read.blocks);
        doc = docOf([...leftover(properties), ...read.blocks]);
      } catch (e) {
        // Nothing is lost: the note's own text, as it was written.
        console.warn('Import: kept as plain text', path, e);
        doc = docOf([{ type: 'codeBlock', attrs: { language: 'markdown' }, content: [{ type: 'text', text: text.replace(/\r\n?/g, '\n') }] }]);
        skip(path, 'plain');
      }
      const content = JSON.stringify(doc.toJSON());
      const searchable = getText(doc, { blockSeparator: '\n', textSerializers: getTextSerializersFromSchema(schema) });
      // A row keeps the title its database gave it.
      const retitle = !columns && title !== (known.title || planned);
      await api.updatePage(id, { content, text: searchable, ...(retitle ? { title } : {}), ...(known.favorite ? { favorite: true } : {}) });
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
  outcome.skipped = sorted(skips);
  await Promise.all([store.refresh(), tagStore.load()]);
  void library.refreshUsage();
  if (outcome.rootId) prefs.expanded[outcome.rootId] = true;
  return outcome;
}
