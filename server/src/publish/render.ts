/**
 * A page as HTML, for publishing it to the web (Share to web).
 *
 * What comes in is the editor's JSON as an app sent it, so nothing in it is trusted. Every piece of
 * text is escaped, every attribute is checked against what it may be before it is written, and the
 * tags are this file's own: no markup from the page reaches the output. A block or a mark this file
 * doesn't know is left out (the text inside it stays), and so is what a published page can't show:
 * a database, and a link's address that isn't on the web.
 *
 * This file imports nothing, so it can be tested on its own (test/render.test.ts).
 */

/** What the page's surroundings tell the renderer. */
export interface Render {
  /** Where a picture is on the published page, or null when it has no copy there. A picture without
   *  one is linked to if it's on the web (loading it would tell that site who reads the page), and
   *  left out otherwise. */
  image(src: string): string | null;
  /** A formula as HTML that is safe to put in a page (see math.ts). Without it a formula shows as its LaTeX. */
  math?(latex: string, display: boolean): string;
  /** A line icon's drawing (the inside of its <svg>) from the server's own table, or null if it has none by that name. */
  icon?(name: string): string | null;
  /** The name of a page, file, assignment or event this page points to, as the app gave it. */
  title?(id: string, kind: string): string | null;
}

type Obj = Record<string, unknown>;

/** How deep blocks may sit inside each other. The editor makes a few levels; a page sent to
 *  break the server could make thousands. */
const MAX_DEPTH = 40;

/** The colours text, highlights and icons may have (src/lib/colors.ts in the app). */
const PALETTE = new Set(['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'gray']);

/** What sits in a line of text, not on a line of its own. */
const INLINE = new Set(['text', 'hardBreak', 'mention', 'inlineMath']);

const REL = 'noopener noreferrer nofollow ugc';

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const typeOf = (n: unknown): string => (isObj(n) ? str(n.type) : '');
const attrsOf = (n: unknown): Obj => (isObj(n) && isObj(n.attrs) ? n.attrs : {});
const kids = (n: unknown): unknown[] => (isObj(n) && Array.isArray(n.content) ? n.content : []);
const color = (v: unknown): string | null => (typeof v === 'string' && PALETTE.has(v) ? v : null);

/** A whole number from `min` to `max`, or null for anything else. */
function int(v: unknown, min: number, max: number): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Text as it is written in HTML, between tags or inside a quoted attribute. */
export function esc(s: string): string {
  return s.replace(/\0/g, '').replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

/** A link's address, if it is one a published page may link to: a web page or an email address.
 *  It is read the way a browser reads it, so "java\tscript:" is seen for what it is. */
export function safeHref(v: unknown): string | null {
  const s = str(v).trim();
  if (!s || s.length > 2048) return null;
  try {
    const url = new URL(s);
    return url.protocol === 'https:' || url.protocol === 'http:' || url.protocol === 'mailto:' ? url.href : null;
  } catch {
    return null;
  }
}

function link(href: string, inside: string, cls = ''): string {
  return `<a${cls ? ` class="${cls}"` : ''} href="${esc(href)}" rel="${REL}">${inside}</a>`;
}

function text(n: Obj): string {
  let out = esc(str(n.text));
  if (!out) return '';
  const marks = Array.isArray(n.marks) ? n.marks : [];
  const mark = (type: string) => marks.find((m) => typeOf(m) === type);
  if (mark('code')) out = `<code>${out}</code>`;
  if (mark('bold')) out = `<strong>${out}</strong>`;
  if (mark('italic')) out = `<em>${out}</em>`;
  if (mark('underline')) out = `<u>${out}</u>`;
  if (mark('strike')) out = `<s>${out}</s>`;
  const highlight = mark('highlight');
  if (highlight) {
    const c = color(attrsOf(highlight).color);
    out = c ? `<mark data-color="${c}">${out}</mark>` : `<mark>${out}</mark>`;
  }
  const c = color(attrsOf(mark('textColor')).color);
  if (c) out = `<span data-text-color="${c}">${out}</span>`;
  const href = safeHref(attrsOf(mark('link')).href);
  return href ? link(href, out) : out;
}

function math(n: unknown, cx: Render, display: boolean): string {
  const latex = str(attrsOf(n).latex).trim();
  if (!latex) return '';
  const tag = display ? 'div' : 'span';
  return `<${tag} class="math">${cx.math ? cx.math(latex, display) : `<code>${esc(latex)}</code>`}</${tag}>`;
}

function image(n: unknown, cx: Render): string {
  const a = attrsOf(n);
  const src = str(a.src);
  if (!src) return '';
  const alt = esc(str(a.alt));
  const at = cx.image(src);
  if (at) {
    const width = int(a.width, 1, 10000);
    const height = int(a.height, 1, 10000);
    return `<img src="${esc(at)}" alt="${alt}" loading="lazy" decoding="async"${width ? ` width="${width}"` : ''}${height ? ` height="${height}"` : ''}>`;
  }
  const href = safeHref(src);
  if (!href || href.startsWith('mailto:')) return '';
  return link(href, alt || esc(new URL(href).host), 'remote-image');
}

function inline(nodes: unknown[], cx: Render, depth: number): string {
  if (depth > MAX_DEPTH) return '';
  return nodes
    .map((n) => {
      switch (typeOf(n)) {
        case 'text':
          return text(n as Obj);
        case 'hardBreak':
          return '<br>';
        case 'mention': {
          const a = attrsOf(n);
          const title = cx.title?.(str(a.id), str(a.kind) || 'page');
          return title ? `<span class="mention">${esc(title)}</span>` : '';
        }
        case 'inlineMath':
          return math(n, cx, false);
        case 'image':
          return image(n, cx);
        default:
          return inline(kids(n), cx, depth + 1);
      }
    })
    .join('');
}

/**
 * An icon as the app keeps it, as HTML: the app's own drawing for a line icon ("icon:lightbulb:yellow",
 * found by `drawing`, coloured only from the palette), or an emoji as text. Empty for a line icon
 * there is no drawing of.
 */
export function iconHtml(value: string, drawing?: (name: string) => string | null): string {
  if (!value.startsWith('icon:')) {
    // An emoji is a few characters, joined ones included; anything longer isn't one.
    return esc([...value].slice(0, 12).join(''));
  }
  const [, name, tint] = value.split(':');
  const svg = drawing?.(name ?? '');
  const c = color(tint);
  return svg ? `<svg${c ? ` data-color="${c}"` : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${svg}</svg>` : '';
}

function calloutIcon(value: string, cx: Render): string {
  const inside = iconHtml(value, cx.icon);
  return inside ? `<span class="callout-icon" aria-hidden="true">${inside}</span>` : '';
}

function table(n: unknown, cx: Render, depth: number): string {
  const rows = kids(n)
    .filter((r) => typeOf(r) === 'tableRow')
    .map((r) => {
      const cells = kids(r).map((c) => {
        const type = typeOf(c);
        if (type !== 'tableHeader' && type !== 'tableCell') return '';
        const tag = type === 'tableHeader' ? 'th' : 'td';
        const a = attrsOf(c);
        const colspan = int(a.colspan, 2, 100);
        const rowspan = int(a.rowspan, 2, 100);
        return `<${tag}${colspan ? ` colspan="${colspan}"` : ''}${rowspan ? ` rowspan="${rowspan}"` : ''}>${blocks(kids(c), cx, depth + 2)}</${tag}>`;
      });
      return `<tr>${cells.join('')}</tr>`;
    });
  return rows.length ? `<div class="table-wrap"><table><tbody>${rows.join('')}</tbody></table></div>` : '';
}

function block(n: unknown, cx: Render, depth: number): string {
  if (depth > MAX_DEPTH) return '';
  const a = attrsOf(n);
  const type = typeOf(n);
  const inside = () => blocks(kids(n), cx, depth + 1);
  const line = (of: unknown = n) => inline(kids(of), cx, depth + 1);
  /** The items of a list: only what is one, each holding blocks. */
  const items = (itemType: string, open: (item: unknown) => string) =>
    kids(n)
      .filter((i) => typeOf(i) === itemType)
      .map((i) => `${open(i)}${blocks(kids(i), cx, depth + 2)}</li>`)
      .join('');

  switch (type) {
    case 'paragraph':
      // An empty line keeps its height, as it does in the editor.
      return `<p>${line() || '<br>'}</p>`;
    case 'heading': {
      // The page's title is the <h1>; the editor's three levels come under it.
      const level = (int(a.level, 1, 3) ?? 1) + 1;
      return `<h${level}>${line()}</h${level}>`;
    }
    case 'bulletList':
      return `<ul>${items('listItem', () => '<li>')}</ul>`;
    case 'orderedList': {
      const start = int(a.start, 0, 1_000_000);
      return `<ol${start !== null && start !== 1 ? ` start="${start}"` : ''}>${items('listItem', () => '<li>')}</ol>`;
    }
    case 'taskList':
      return `<ul class="tasks">${items('taskItem', (i) => {
        const done = attrsOf(i).checked === true;
        return `<li${done ? ' class="done"' : ''}><input type="checkbox" disabled${done ? ' checked' : ''}>`;
      })}</ul>`;
    case 'blockquote':
      return `<blockquote>${inside()}</blockquote>`;
    case 'callout':
      return `<div class="callout">${calloutIcon(str(a.icon) || 'icon:lightbulb:yellow', cx)}<div class="callout-content">${inside()}</div></div>`;
    case 'codeBlock': {
      const code = kids(n)
        .map((c) => (isObj(c) ? str(c.text) : ''))
        .join('');
      const language = /^[A-Za-z0-9+#._-]{1,32}$/.test(str(a.language)) ? ` class="language-${str(a.language)}"` : '';
      return `<pre><code${language}>${esc(code)}</code></pre>`;
    }
    case 'horizontalRule':
      return '<hr>';
    case 'details': {
      const summary = kids(n).find((c) => typeOf(c) === 'detailsSummary');
      const content = kids(n).find((c) => typeOf(c) === 'detailsContent');
      return `<details${a.open === true ? ' open' : ''}><summary>${line(summary)}</summary>${blocks(kids(content), cx, depth + 2)}</details>`;
    }
    case 'table':
      return table(n, cx, depth);
    case 'image': {
      const picture = image(n, cx);
      if (!picture) return '';
      return picture.startsWith('<img') ? `<figure>${picture}</figure>` : `<p>${picture}</p>`;
    }
    case 'mathBlock':
      return math(n, cx, true);
    case 'flashcard': {
      const front = kids(n).find((c) => typeOf(c) === 'flashcardFront');
      const back = kids(n).find((c) => typeOf(c) === 'flashcardBack');
      return `<div class="flashcard"><div class="fc-front">${line(front)}</div><div class="fc-back">${line(back)}</div></div>`;
    }
    case 'pageLink': {
      // Named, not linked: the page it points to is in the app, not on the web.
      const title = cx.title?.(str(a.id), str(a.kind) || 'page');
      return title ? `<p class="page-link">${esc(title)}</p>` : '';
    }
    case 'fileBlock': {
      const name = cx.title?.(str(a.id), 'file');
      return name ? `<p class="file">${esc(name)}</p>` : '';
    }
    case 'databaseBlock':
      return '';
    default:
      // A block from a newer app, or a line's own piece met where a block was expected: its text stays.
      return INLINE.has(type) ? inline([n], cx, depth) : inside();
  }
}

function blocks(nodes: unknown[], cx: Render, depth: number): string {
  return nodes.map((n) => block(n, cx, depth)).join('');
}

const isEmptyLine = (n: unknown) => typeOf(n) === 'paragraph' && kids(n).length === 0;

/** The page's body as HTML: everything under its title. `doc` is the editor's document, as stored. */
export function renderPage(doc: unknown, cx: Render): string {
  const top = [...kids(doc)];
  // The editor keeps an empty line at the end to type on.
  while (top.length && isEmptyLine(top[top.length - 1])) top.pop();
  return blocks(top, cx, 0);
}

/** The page's first words as plain text, for a link's preview: at most `max` characters, cut at a word. */
export function excerpt(doc: unknown, max = 160): string {
  const parts: string[] = [];
  let length = 0;
  const walk = (n: unknown, depth: number) => {
    if (depth > MAX_DEPTH || length > max) return;
    if (typeOf(n) === 'text') {
      const t = isObj(n) ? str(n.text) : '';
      parts.push(t);
      length += t.length;
      return;
    }
    for (const c of kids(n)) walk(c, depth + 1);
    // One block's words don't run into the next's.
    if (!INLINE.has(typeOf(n))) parts.push(' ');
  };
  walk(doc, 0);
  const all = parts.join('').replace(/\s+/g, ' ').trim();
  if (all.length <= max) return all;
  const cut = all.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
