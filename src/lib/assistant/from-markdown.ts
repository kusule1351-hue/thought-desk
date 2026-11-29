/**
 * Markdown as editor blocks: what the assistant writes, and what an import
 * reads from another app's notes, becomes the same content typing would have
 * made. The reverse of ../markdown.ts: headings, lists (to-dos too), quotes,
 * code, tables, rules, formulas, links to pages (`[[Title]]`) and flashcards
 * (`front :: back`). An import adds what a folder of notes has and a model
 * doesn't write: pictures and files, links to other files, ==highlights== and
 * callouts (`Reading`).
 *
 * It builds plain JSON and knows nothing of the editor; the caller checks the
 * result against the editor's schema (notes.ts, import/run.ts).
 */

import { Lexer, Marked, type Token, type TokenizerExtension, type Tokens } from 'marked';
import { newCardId } from '../editor/flashcard';
import type { JNode } from '../markdown';

type Mark = NonNullable<JNode['marks']>[number];

/** The id of the page a `[[Title]]` means, or null when no one page has that title. */
export type Resolve = (title: string) => string | null;

/** What the Markdown's links and pictures lead to, for whoever knows (an import knows its folder). */
export interface Reading {
  resolve?: Resolve;
  /**
   * A picture or file shown in the text, `![[target]]` or `![words](address)`:
   * the block or inline node that shows it, or null to keep its words.
   */
  embed?: (target: string, words: string) => JNode | null;
  /** A link to something that isn't a web address, `[words](address)`: what stands in for it, or null to keep the words. */
  link?: (address: string, words: string) => JNode | null;
  /** Read what note apps write and a model doesn't: `==highlights==` and callouts (`> [!note]`, `> 💡 …`). */
  noteApp?: boolean;
}

interface Cx extends Reading {
  resolve: Resolve;
}

const cxOf = (reading: Resolve | Reading): Cx => (typeof reading === 'function' ? { resolve: reading } : { ...reading, resolve: reading.resolve ?? (() => null) });

const SAFE_LINK = /^(https?:|mailto:)/i;
/** `$x$` with nothing but the formula inside (no space just inside the dollars), and `[[Title]]` (`![[file]]` shows it). */
const SPECIAL = /\$([^\s$](?:[^$\n]*[^\s$])?)\$|(!?)\[\[([^\[\]\n]{1,300})\]\]/g;

/** Blocks a line of text can't hold (a picture, a file's card): they come out of it, in place. */
const BLOCKS = new Set(['image', 'fileBlock']);

function text(value: string, marks: Mark[]): JNode[] {
  if (!value) return [];
  return [marks.length ? { type: 'text', text: value, marks } : { type: 'text', text: value }];
}

/** Plain text, with the formulas and page links in it picked out. */
function plain(value: string, marks: Mark[], cx: Cx): JNode[] {
  // Inside code nothing is special.
  if (marks.some((m) => m.type === 'code')) return text(value, marks);
  const out: JNode[] = [];
  let at = 0;
  for (const match of value.matchAll(SPECIAL)) {
    const [, latex, bang, target] = match;
    let [whole] = match;
    let start = match.index ?? 0;
    let node: JNode | null = null;
    if (latex !== undefined) node = { type: 'inlineMath', attrs: { latex } };
    else if (bang && cx.embed) node = cx.embed(target.trim(), '');
    else {
      // Without anything to show, the "!" is only a character before a link.
      if (bang) {
        start += 1;
        whole = whole.slice(1);
      }
      const id = cx.resolve(target.trim());
      if (id) node = { type: 'mention', attrs: { id, kind: 'page' } };
    }
    if (!node) continue;
    out.push(...text(value.slice(at, start), marks), node);
    at = start + whole.length;
  }
  out.push(...text(value.slice(at), marks));
  return out;
}

function inline(tokens: Token[] | undefined, marks: Mark[], cx: Cx): JNode[] {
  const out: JNode[] = [];
  // Text arrives in pieces (an escaped "|" in a table splits a `[[page|name]]`): what is special is looked for in the whole run.
  let run = '';
  const flush = () => {
    if (run) out.push(...plain(run, marks, cx));
    run = '';
  };
  for (const token of tokens ?? []) {
    const t = token as Tokens.Generic;
    if (t.type !== 'text' && t.type !== 'escape' && t.type !== 'html') flush();
    switch (t.type) {
      case 'strong':
        out.push(...inline(t.tokens, [...marks, { type: 'bold' }], cx));
        break;
      case 'em':
        out.push(...inline(t.tokens, [...marks, { type: 'italic' }], cx));
        break;
      case 'del':
        out.push(...inline(t.tokens, [...marks, { type: 'strike' }], cx));
        break;
      case 'highlight':
        out.push(...inline(t.tokens, [...marks, { type: 'highlight' }], cx));
        break;
      case 'codespan':
        // Code takes no other formatting in the editor.
        out.push(...text(t.text, [{ type: 'code' }]));
        break;
      case 'link': {
        if (SAFE_LINK.test(t.href)) {
          out.push(...inline(t.tokens, [...marks, { type: 'link', attrs: { href: t.href } }], cx));
          break;
        }
        const node = cx.link?.(t.href, t.text ?? '') ?? null;
        if (node) out.push(node);
        else out.push(...inline(t.tokens, marks, cx));
        break;
      }
      case 'br':
        out.push({ type: 'hardBreak' });
        break;
      case 'image': {
        // A picture can't be made from an address alone: its words stay, unless the caller has the picture.
        const node = cx.embed?.(t.href, t.text ?? '') ?? null;
        if (node) out.push(node);
        else out.push(...text(t.text || t.href, marks));
        break;
      }
      case 'checkbox':
        break;
      case 'escape':
        // An escaped character is itself and nothing more ("\[\[" is no link, "\$" no formula); only "\|" joins the text around it.
        if (t.text === '|') run += '|';
        else {
          flush();
          out.push(...text(t.text ?? '', marks));
        }
        break;
      default:
        // Text, or HTML (kept as the text it is: nothing a model writes is run).
        if (t.tokens?.length) {
          flush();
          out.push(...inline(t.tokens, marks, cx));
        } else run += t.text ?? t.raw ?? '';
    }
  }
  flush();
  return out;
}

const paragraph = (content: JNode[]): JNode => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });

const blank = (n: JNode | undefined) => n?.type === 'hardBreak' || (n?.type === 'text' && !n.text?.trim());

/** Text that stood beside a picture, without the spaces and line breaks that set the picture apart. */
function trimmed(run: JNode[]): JNode[] {
  const out = [...run];
  while (out.length && blank(out[0])) out.shift();
  while (out.length && blank(out[out.length - 1])) out.pop();
  const last = out.length - 1;
  if (out[0]?.type === 'text') out[0] = { ...out[0], text: out[0].text!.trimStart() };
  if (out[last]?.type === 'text') out[last] = { ...out[last], text: out[last].text!.trimEnd() };
  return out;
}

/** A line of text as blocks: itself, or, with a picture in it, the text before, the picture, the text after. */
function lines(content: JNode[]): JNode[] {
  if (!content.some((n) => BLOCKS.has(n.type))) return [paragraph(content)];
  const out: JNode[] = [];
  let run: JNode[] = [];
  const flush = () => {
    const text = trimmed(run);
    if (text.length) out.push(paragraph(text));
    run = [];
  };
  for (const n of content) {
    if (BLOCKS.has(n.type)) {
      flush();
      out.push(n);
    } else run.push(n);
  }
  flush();
  return out;
}

/** One side of a flashcard, or any single line of text. */
export function inlineFromMarkdown(markdown: string, resolve: Resolve = () => null): JNode[] {
  return inline(Lexer.lexInline(markdown.replace(/\s*\n\s*/g, ' ').trim()), [], { resolve });
}

export function flashcard(front: string, back: string, resolve: Resolve = () => null): JNode {
  const side = (type: string, value: string): JNode => {
    const content = inlineFromMarkdown(value, resolve);
    return content.length ? { type, content } : { type };
  };
  return { type: 'flashcard', attrs: { id: newCardId() }, content: [side('flashcardFront', front), side('flashcardBack', back)] };
}

/** `front :: back` on every line of a paragraph: the cards it is. */
function cards(raw: string, cx: Cx): JNode[] | null {
  const rows = raw
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (!rows.length) return null;
  const out: JNode[] = [];
  for (const line of rows) {
    const at = line.indexOf(' :: ');
    if (at < 1 || at + 4 >= line.length) return null;
    out.push(flashcard(line.slice(0, at), line.slice(at + 4), cx.resolve));
  }
  return out;
}

function listItems(list: Tokens.List, cx: Cx): JNode {
  const tasks = list.items.some((i) => i.task);
  const items = list.items.map((item): JNode => {
    const content = blocks(item.tokens, cx);
    const filled = content.length ? content : [paragraph([])];
    // An item starts with a line of text in the editor.
    if (filled[0].type !== 'paragraph') filled.unshift(paragraph([]));
    return tasks ? { type: 'taskItem', attrs: { checked: !!item.checked }, content: filled } : { type: 'listItem', content: filled };
  });
  if (tasks) return { type: 'taskList', content: items };
  if (list.ordered) return { type: 'orderedList', attrs: { start: Number(list.start) || 1 }, content: items };
  return { type: 'bulletList', content: items };
}

function table(t: Tokens.Table, cx: Cx): JNode {
  const cell = (type: string, c: Tokens.TableCell): JNode => ({ type, content: lines(inline(c.tokens, [], cx)) });
  return {
    type: 'table',
    content: [{ type: 'tableRow', content: t.header.map((c) => cell('tableHeader', c)) }, ...t.rows.map((row) => ({ type: 'tableRow', content: row.map((c) => cell('tableCell', c)) }))],
  };
}

/** The icon a callout of each kind gets; the kinds without one here keep the editor's own (a lightbulb). */
const CALLOUT_ICONS: Record<string, string> = {
  warning: '⚠️',
  caution: '⚠️',
  attention: '⚠️',
  danger: '⛔',
  error: '⛔',
  failure: '❌',
  fail: '❌',
  missing: '❌',
  bug: '🐛',
  question: '❓',
  help: '❓',
  faq: '❓',
  success: '✅',
  check: '✅',
  done: '✅',
  todo: '☑️',
  example: '📋',
  quote: '💬',
  cite: '💬',
};

const OBSIDIAN_CALLOUT = /^\[!([\w-]+)\][+-]?[ \t]*([^\n]*)(?:\n|$)/;
const EMOJI_CALLOUT = /^(\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*️?)[ \t]+/u;

/**
 * A quote that is a callout in the app it came from: Obsidian's
 * `> [!warning] Title`, or a quote that opens with an emoji (how this app's
 * own export writes its callouts). Null for a plain quote.
 */
function callout(content: JNode[]): JNode | null {
  const [first, ...rest] = content;
  const lead = first?.type === 'paragraph' ? first.content?.[0] : undefined;
  if (lead?.type !== 'text' || lead.marks?.length || !lead.text) return null;
  const others = first.content!.slice(1);
  const body = (leftover: string): JNode[] => {
    const inlineRest = [...text(leftover, []), ...others];
    return inlineRest.length ? [paragraph(inlineRest)] : [];
  };
  const obsidian = OBSIDIAN_CALLOUT.exec(lead.text);
  if (obsidian) {
    const [whole, kind, title] = obsidian;
    const icon = CALLOUT_ICONS[kind.toLowerCase()];
    const made = [...(title.trim() ? [paragraph(text(title.trim(), [{ type: 'bold' }]))] : []), ...body(lead.text.slice(whole.length)), ...rest];
    return { type: 'callout', ...(icon ? { attrs: { icon } } : {}), content: made.length ? made : [paragraph([])] };
  }
  const emoji = EMOJI_CALLOUT.exec(lead.text);
  if (emoji) {
    const made = [...body(lead.text.slice(emoji[0].length)), ...rest];
    // A lightbulb is what the export writes for a callout whose icon isn't an emoji: the editor's own icon comes back.
    return { type: 'callout', ...(emoji[1] === '💡' ? {} : { attrs: { icon: emoji[1] } }), content: made.length ? made : [paragraph([])] };
  }
  return null;
}

function blocks(tokens: Token[] | undefined, cx: Cx): JNode[] {
  const out: JNode[] = [];
  for (const token of tokens ?? []) {
    const t = token as Tokens.Generic;
    switch (t.type) {
      case 'space':
      case 'checkbox':
      case 'def':
        break;
      case 'heading': {
        const content = inline(t.tokens, [], cx);
        const shown = content.filter((n) => BLOCKS.has(n.type));
        const words = shown.length ? trimmed(content.filter((n) => !BLOCKS.has(n.type))) : content;
        out.push({ type: 'heading', attrs: { level: Math.min(3, Math.max(1, t.depth)) }, content: words }, ...shown);
        break;
      }
      case 'paragraph': {
        const raw = String(t.text ?? '');
        const math = /^\$\$\s*([\s\S]+?)\s*\$\$$/.exec(raw.trim());
        if (math) {
          out.push({ type: 'mathBlock', attrs: { latex: math[1] } });
          break;
        }
        const made = cards(raw, cx);
        if (made) out.push(...made);
        else out.push(...lines(inline(t.tokens, [], cx)));
        break;
      }
      case 'text':
        // A line of a tight list.
        out.push(...lines(t.tokens?.length ? inline(t.tokens, [], cx) : plain(String(t.text ?? ''), [], cx)));
        break;
      case 'list':
        out.push(listItems(t as Tokens.List, cx));
        break;
      case 'blockquote': {
        const content = blocks(t.tokens, cx);
        out.push((cx.noteApp ? callout(content) : null) ?? { type: 'blockquote', content: content.length ? content : [paragraph([])] });
        break;
      }
      case 'code': {
        const code = String(t.text ?? '');
        out.push({ type: 'codeBlock', attrs: { language: t.lang || null }, ...(code ? { content: [{ type: 'text', text: code }] } : {}) });
        break;
      }
      case 'hr':
        out.push({ type: 'horizontalRule' });
        break;
      case 'table':
        out.push(table(t as Tokens.Table, cx));
        break;
      default: {
        // HTML and anything unknown: kept as the text it is.
        const raw = String(t.text ?? t.raw ?? '').trim();
        if (raw) out.push(paragraph(text(raw, [])));
      }
    }
  }
  return out;
}

/** `==words==`, as note apps mark a highlight (and as ../markdown.ts writes one). */
const highlight: TokenizerExtension = {
  name: 'highlight',
  level: 'inline',
  start: (src) => {
    const at = src.indexOf('==');
    return at < 0 ? undefined : at;
  },
  tokenizer(src) {
    const match = /^==([^\s=](?:[^\n]*?[^\s=])?)==(?!=)/.exec(src);
    if (!match) return undefined;
    return { type: 'highlight', raw: match[0], text: match[1], tokens: this.lexer.inlineTokens(match[1]) };
  },
};

let noteApps: Marked | null = null;

/** Markdown as the editor's blocks. `reading` is how `[[Title]]` finds its page, or everything an import knows. */
export function fromMarkdown(markdown: string, reading: Resolve | Reading = () => null): JNode[] {
  const cx = cxOf(reading);
  const source = markdown.replace(/\r\n?/g, '\n');
  if (!cx.noteApp) return blocks(new Lexer({ gfm: true }).lex(source), cx);
  noteApps ??= new Marked({ gfm: true, extensions: [highlight] });
  return blocks(noteApps.lexer(source), cx);
}
