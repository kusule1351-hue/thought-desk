/**
 * A folder of Markdown notes (an Obsidian vault, or a folder this app
 * exported), worked out from the list of its files alone: which files are
 * notes, the pages they become, and what a link or a picture in one of them
 * points to. Nothing here reads a file or touches the app.
 */

export interface Listed {
  /** From the folder, with `/` between names ("Biology/Cells.md"). */
  path: string;
  size: number;
}

/** A page to make: a note, or a folder that has no note of its own. */
export interface Planned {
  /** The note's file, or null for a folder that only holds other pages. */
  path: string | null;
  title: string;
  children: Planned[];
}

const NOTE = /\.(md|markdown)$/i;
/** Markdown files that are another tool's data, not a note. */
const NOT_A_NOTE = /\.excalidraw\.md$/i;
/** Files that are an app's own boards and drawings: nothing a page can show yet. */
const OTHER_APPS = /\.(canvas|excalidraw|base)$/i;

const lower = (s: string) => s.toLowerCase();
export const stemOf = (path: string) => path.slice(path.lastIndexOf('/') + 1).replace(NOTE, '');
export const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const baseOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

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

const decoded = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/** A link's target without what follows the file: `Note#Heading|shown name` is `Note`. */
function bare(target: string): string {
  return decoded(target.split('|')[0].split('#')[0]).trim();
}

/** Of several files a name could mean, the one beside the note, else the least deep, else the first by name. */
function nearest(paths: string[], from: string): string | null {
  if (!paths.length) return null;
  const beside = paths.filter((p) => folderOf(p) === folderOf(from));
  const depth = (p: string) => p.split('/').length;
  return [...(beside.length ? beside : paths)].sort((a, b) => depth(a) - depth(b) || byName(a, b))[0];
}

export class Vault {
  /** The folder's own name. */
  readonly name: string;
  /** Notes, in the order their pages are made. */
  readonly notes: string[] = [];
  /** Every other file, by lowercase path: what a note may show or link to. */
  readonly files = new Map<string, Listed>();
  /** Files left out because no page can show them (a canvas, a drawing). */
  readonly unsupported: string[] = [];
  /** The root page (named after the folder) and everything under it. */
  readonly root: Planned;

  #byPath = new Map<string, string>();
  #byStem = new Map<string, string[]>();
  #byBase = new Map<string, string[]>();
  #aliases = new Map<string, string[]>();

  constructor(name: string, listing: Listed[]) {
    this.name = name;
    const notes: string[] = [];
    for (const f of listing) {
      if (NOT_A_NOTE.test(f.path) || OTHER_APPS.test(f.path)) this.unsupported.push(f.path);
      else if (NOTE.test(f.path)) notes.push(f.path);
      else {
        this.files.set(lower(f.path), f);
        push(this.#byBase, lower(baseOf(f.path)), f.path);
      }
    }
    for (const path of notes) {
      this.#byPath.set(lower(path.replace(NOTE, '')), path);
      push(this.#byStem, lower(stemOf(path)), path);
    }
    this.root = this.#plan('', name, notes);
    const walk = (p: Planned) => {
      if (p.path) this.notes.push(p.path);
      p.children.forEach(walk);
    };
    walk(this.root);
  }

  /**
   * The page a folder becomes. A note named like its folder (inside it, as
   * this app's export writes one, or beside it) is that page and the rest go
   * under it; a folder without one is an empty page holding the others.
   */
  #plan(folder: string, title: string, notes: string[]): Planned {
    const inside = notes.filter((p) => (folder ? p.startsWith(`${folder}/`) : true));
    const depth = folder ? folder.split('/').length : 0;
    const here = inside.filter((p) => p.split('/').length === depth + 1);
    const subfolders = [...new Set(inside.filter((p) => p.split('/').length > depth + 1).map((p) => p.split('/')[depth]))];

    const own = here.find((p) => lower(stemOf(p)) === lower(title)) ?? null;
    const children: Planned[] = [];
    const taken = new Set<string>();
    for (const path of here) {
      if (path === own) continue;
      // A note with a folder of its own name beside it holds that folder's pages.
      const sub = subfolders.find((s) => lower(s) === lower(stemOf(path)));
      if (sub) {
        taken.add(sub);
        const made = this.#plan(folder ? `${folder}/${sub}` : sub, sub, inside);
        // Unless that folder has its own note of the name: then the two are different pages.
        if (made.path) children.push({ path, title: stemOf(path), children: [] }, made);
        else children.push({ path, title: stemOf(path), children: made.children });
      } else children.push({ path, title: stemOf(path), children: [] });
    }
    for (const sub of subfolders) if (!taken.has(sub)) children.push(this.#plan(folder ? `${folder}/${sub}` : sub, sub, inside));
    children.sort((a, b) => byName(a.title, b.title));
    return { path: own, title: own ? stemOf(own) : title, children };
  }

  /** Other names a note goes by (its `aliases`), so `[[alias]]` finds it. */
  alias(name: string, path: string) {
    if (name.trim()) push(this.#aliases, lower(name.trim()), path);
  }

  /** The note a link in the note at `from` means, or null. */
  note(target: string, from: string): string | null {
    const name = bare(target).replace(NOTE, '');
    if (!name) return null;
    if (name.includes('/') || name.includes('\\')) {
      const fromRoot = tidy(name);
      const beside = tidy(`${folderOf(from)}/${name}`);
      for (const path of [fromRoot, beside]) {
        const found = path === null ? undefined : this.#byPath.get(lower(path));
        if (found) return found;
      }
      // A path's tail ("Unit 2/Cells") in a deeper folder.
      const tail = fromRoot === null ? null : `/${lower(fromRoot)}`;
      const ends = tail ? [...this.#byPath].filter(([key]) => `/${key}`.endsWith(tail)).map(([, path]) => path) : [];
      return nearest(ends, from);
    }
    return nearest(this.#byStem.get(lower(name)) ?? [], from) ?? nearest(this.#aliases.get(lower(name)) ?? [], from);
  }

  /** The picture or file an address in the note at `from` means, or null (a web address, a note, nothing). */
  file(target: string, from: string): Listed | null {
    const name = bare(target);
    if (!name || /^[a-z][a-z0-9+.-]*:/i.test(name) || name.startsWith('//')) return null;
    const beside = tidy(`${folderOf(from)}/${name}`);
    const fromRoot = tidy(name.replace(/^\/+/, ''));
    for (const path of [beside, fromRoot]) {
      const found = path === null ? undefined : this.files.get(lower(path));
      if (found) return found;
    }
    const path = nearest(this.#byBase.get(lower(baseOf(name.replace(/\\/g, '/')))) ?? [], from);
    return path ? (this.files.get(lower(path)) ?? null) : null;
  }
}

function push<K>(map: Map<K, string[]>, key: K, value: string) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

// ------------------------------------------------------------ front matter

export type Properties = Map<string, string | string[]>;

const unquote = (s: string) => {
  const v = s.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    try {
      return String(JSON.parse(v));
    } catch {
      return v.slice(1, -1);
    }
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
};

/** `[a, "b, c", d]` as its items. */
function inlineList(value: string): string[] {
  const out: string[] = [];
  let item = '';
  let quote = '';
  for (const ch of value.slice(1, -1)) {
    if (quote) {
      item += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      item += ch;
    } else if (ch === ',') {
      out.push(item);
      item = '';
    } else item += ch;
  }
  out.push(item);
  return out.map(unquote).filter(Boolean);
}

/**
 * The properties a note opens with (between `---` lines) and the text after
 * them. Reads the part of YAML notes use: `key: value`, `key: [a, b]`, and a
 * key followed by `- item` lines. Anything else stays a line of text.
 */
export function frontMatter(source: string): { properties: Properties; body: string } {
  const properties: Properties = new Map();
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  if (!match) return { properties, body: source };
  let key = '';
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item && key) {
      const list = properties.get(key);
      const value = unquote(item[1]);
      if (Array.isArray(list)) list.push(value);
      else properties.set(key, list ? [list, value] : [value]);
      continue;
    }
    const pair = /^("(?:[^"\\]|\\.)*"|[^:#\s][^:]*?)\s*:(?:\s+(.*)|\s*)$/.exec(line);
    if (pair && !/^\s/.test(line)) {
      key = unquote(pair[1]);
      const value = (pair[2] ?? '').trim();
      if (value.startsWith('[') && value.endsWith(']')) properties.set(key, inlineList(value));
      else if (value === '|' || value === '>' || value === '|-' || value === '>-') properties.set(key, '');
      else properties.set(key, unquote(value));
      continue;
    }
    // A line that continues the value above it (a long text folded over lines).
    const had = properties.get(key);
    if (key && typeof had === 'string') properties.set(key, [had, line.trim()].filter(Boolean).join(' '));
  }
  return { properties, body: source.slice(match[0].length) };
}

/** A property as a list of words: `[a, b]`, `a, b`, or `a b` for tags. */
export function listOf(value: string | string[] | undefined, split = /,/): string[] {
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : value.split(split)).map((v) => v.trim()).filter(Boolean);
}

/** `#tag` words in a line of text (not `#1`, not the `#` of a link's heading). */
export function tagsIn(text: string): string[] {
  return [...text.matchAll(/(?:^|[\s\[{>,;]|(?<!\])\()#([\p{L}_][\p{L}\p{N}_/-]*)/gu)].map((m) => m[1]);
}
