/**
 * A Notion export ("Markdown & CSV"), made to read like any folder of notes.
 *
 * Notion puts each page's id after its name, in the file and in the folder
 * that holds its subpages: `Lecture Notes 1a2b…6d.md` and
 * `Lecture Notes 1a2b…6d/`. Its links and pictures use those names too,
 * written as addresses (`Lecture%20Notes%201a2b…6d/cell.png`). Here the ids
 * come off every name, and each original path is remembered, so a link or
 * picture written with the ids still finds what it meant after they're gone.
 *
 * Two pages can end up with one name (two "Notes" in one folder, or names
 * that differ only by case): the later one gets " (2)", its folder too, so
 * nothing is merged or written over.
 *
 * A database comes as `Tasks <id>.csv` (newer exports add `Tasks <id>_all.csv`,
 * with every row and property: that one is used) and a folder `Tasks <id>/`
 * with a page for each row. Nothing here reads a file.
 */

import type { Listed } from './vault';

/** Where an import comes from, as the sheet names it (and shows its mark). */
export type SourceKind = 'obsidian' | 'notion' | 'markdown';

/** Notion's id at the end of a name, and `_all` after it on a database's full CSV. */
const ID = /^(.*?)\s+([0-9a-f]{32})(_all)?$/i;
const HAS_ID = /\s[0-9a-f]{32}(?:_all)?(?:\.[^./]+)?$/i;

const lower = (s: string) => s.toLowerCase();
const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

/** A name split into what it is called and its extension (`.md`, or nothing for a folder). */
function split(name: string, dir: boolean): { base: string; ext: string } {
  if (dir) return { base: name, ext: '' };
  const dot = name.lastIndexOf('.');
  return dot > 0 ? { base: name.slice(0, dot), ext: name.slice(dot) } : { base: name, ext: '' };
}

/** A name without Notion's id: "Lecture Notes 1a2b…6d" is "Lecture Notes". A name that is only an id stays. */
export function stripId(base: string): string {
  const m = ID.exec(base);
  return m && m[1].trim() ? m[1].trim() : base;
}

/** A path with the id taken off every name in it (`A 1a…/B 2b….md` is `A/B.md`). */
export function stripIds(path: string): string {
  const parts = path.split('/');
  return parts
    .map((part, i) => {
      const { base, ext } = split(part, i < parts.length - 1);
      return stripId(base) + ext;
    })
    .join('/');
}

/**
 * What a chosen folder or zip most likely is. A zip is a Notion export (the
 * only app that hands out its notes as one); a folder with `.obsidian` in it
 * is a vault; a folder whose notes mostly carry Notion's ids is an export
 * someone unzipped; anything else is a folder of Markdown.
 */
export function detect(files: Listed[], hints: { zip?: boolean; obsidian?: boolean }): SourceKind {
  if (hints.zip) return 'notion';
  if (hints.obsidian) return 'obsidian';
  const named = files.filter((f) => /\.(md|markdown|csv)$/i.test(f.path));
  const withId = named.filter((f) => HAS_ID.test(f.path));
  return withId.length && withId.length * 2 >= named.length ? 'notion' : 'markdown';
}

/** A Notion export as plain paths, and the way back from each. */
export interface Cleaned {
  /** Every file, by its path without ids (the `_all` CSV under the plain CSV's name). */
  files: Listed[];
  /** A clean path's file as the export names it. */
  real: Map<string, string>;
  /** A path as the export names it (lowercase) to its clean path; both of a database's CSVs lead to one. */
  clean: Map<string, string>;
  /** Pages renamed to tell them apart: clean path → " (2)", and the name they had before. */
  suffixes: Map<string, { suffix: string; base: string }>;
  /** Databases: the folder of their row pages (clean, lowercase) → their CSV (clean). */
  databases: Map<string, string>;
}

interface Entry {
  name: string;
  dir: boolean;
  /** The listed file, for a file. */
  file?: Listed;
}

/** `a/./b/../c` as `a/c`; null when it leaves the folder. */
function tidy(path: string): string | null {
  const out: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join('/');
}

export function clean(listing: Listed[]): Cleaned {
  const out: Cleaned = { files: [], real: new Map(), clean: new Map(), suffixes: new Map(), databases: new Map() };
  // The folders, each with what is directly in it.
  const dirs = new Map<string, Map<string, Entry>>();
  const entriesOf = (dir: string) => {
    let entries = dirs.get(dir);
    if (!entries) dirs.set(dir, (entries = new Map()));
    return entries;
  };
  for (const f of listing) {
    const parts = f.path.split('/');
    for (let i = 0; i < parts.length; i++) {
      const dir = parts.slice(0, i).join('/');
      const last = i === parts.length - 1;
      entriesOf(dir).set(parts[i] + (last ? '' : '/'), { name: parts[i], dir: !last, ...(last ? { file: f } : {}) });
    }
  }

  const walk = (realDir: string, cleanDir: string) => {
    const entries = [...(dirs.get(realDir)?.values() ?? [])].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    // A page's file, its folder and its CSVs share the name they had with the id: they keep one clean name.
    const identities = new Map<string, Entry[]>();
    for (const e of entries) {
      const { base } = split(e.name, e.dir);
      const key = ID.test(base) ? base.replace(/_all$/i, '') : base;
      const list = identities.get(key);
      if (list) list.push(e);
      else identities.set(key, [e]);
    }
    const taken = new Map<string, number>();
    for (const [key, members] of identities) {
      const base = stripId(key);
      // Told apart by what they are called and what they are: a note and a picture may share a name.
      const kinds = new Set(members.map((m) => (m.dir ? '/' : lower(split(m.name, false).ext))));
      const clash = [...kinds].map((k) => `${lower(base)}${k === '.csv' || k === '/' || k === '.md' ? '' : k}`);
      let n = 1;
      for (const c of clash) n = Math.max(n, (taken.get(c) ?? 0) + 1);
      for (const c of clash) taken.set(c, n);
      const name = n > 1 ? `${base} (${n})` : base;
      const csvs = members.filter((m) => !m.dir && /\.csv$/i.test(m.name));
      const full = csvs.find((m) => /_all\.csv$/i.test(m.name)) ?? csvs[0];
      for (const m of members) {
        const at = (cleanDir ? `${cleanDir}/` : '') + name + (m.dir ? '' : split(m.name, false).ext);
        const real = (realDir ? `${realDir}/` : '') + m.name;
        if (m.dir) {
          walk(real, at);
          continue;
        }
        const csv = csvs.includes(m);
        // A database's two CSVs: the full one is the database, the other only leads to it.
        const path = csv ? (cleanDir ? `${cleanDir}/` : '') + name + '.csv' : at;
        out.clean.set(lower(real), path);
        if (csv && m !== full) continue;
        out.real.set(path, real);
        out.files.push({ path, size: m.file!.size });
        if (n > 1 && /\.(md|markdown)$/i.test(m.name)) out.suffixes.set(path, { suffix: ` (${n})`, base });
        if (csv && ID.test(split(m.name, false).base)) out.databases.set(lower((cleanDir ? `${cleanDir}/` : '') + name), path);
      }
    }
  };
  walk('', '');
  out.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}

/**
 * What a link or picture in the page at `from` (a clean path) means, written
 * as the export wrote it: the clean path of the file it names, when the
 * export has it (`exact`), or else its words without ids, for the usual
 * search by name.
 */
export function mapTarget(cleaned: Cleaned, target: string, from: string): { path: string; exact: boolean } {
  const realFrom = cleaned.real.get(from) ?? from;
  for (const candidate of [tidy(`${folderOf(realFrom)}/${target}`), tidy(target.replace(/^\/+/, ''))]) {
    const found = candidate === null ? undefined : cleaned.clean.get(lower(candidate));
    if (found) return { path: found, exact: true };
  }
  return { path: stripIds(target), exact: false };
}

/**
 * Notion's own ways of writing what Markdown has no word for, as the
 * Markdown a note app reads: a callout (`<aside>💡 …</aside>`) as a quote
 * that opens with its emoji.
 */
export function notionMarkdown(text: string): string {
  return text.replace(/<aside>\s*([\s\S]*?)\s*<\/aside>/gi, (_all, inner: string) => {
    // A callout with a picture for an icon: the picture goes, the words stay (a lightbulb then).
    const body = inner.replace(/^<img\b[^>]*>\s*/i, '').trim();
    const lines = body.split('\n');
    const first = /^\p{Extended_Pictographic}/u.test(lines[0]) ? lines[0] : `💡 ${lines[0]}`;
    return [first, ...lines.slice(1)].map((l) => (l.trim() ? `> ${l}` : '>')).join('\n');
  });
}

/**
 * A database row's page without the lines that repeat its properties (they
 * are the row's cells now): Notion writes them under the title, one
 * `Name: value` a line, for the columns the CSV has.
 */
export function withoutProperties(body: string, columns: Set<string>): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  let at = 0;
  while (at < lines.length && !lines[at].trim()) at++;
  if (/^#\s/.test(lines[at] ?? '')) at++;
  while (at < lines.length && !lines[at].trim()) at++;
  const start = at;
  while (at < lines.length) {
    const m = /^([^:\n]{1,100}):\s/.exec(lines[at]) ?? /^([^:\n]{1,100}):$/.exec(lines[at]);
    if (!m || !columns.has(m[1].trim().toLowerCase())) break;
    at++;
  }
  if (at === start) return body;
  while (at < lines.length && !lines[at].trim()) at++;
  return [...lines.slice(0, start), ...lines.slice(at)].join('\n');
}

/** A root page's name for an export: Notion calls its zips `Export-<uuid>`, which says nothing. */
export function exportName(name: string, fallback: string): string {
  const plain = stripId(name.replace(/\.zip$/i, '').trim());
  return !plain || /(^|[-_ ])export([-_ ][0-9a-f-]{6,})+([-_ ]part[-_ ]?\d+)?$/i.test(plain) || /^[0-9a-f-]{20,}$/i.test(plain) ? fallback : plain;
}
