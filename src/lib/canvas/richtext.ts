/**
 * The words inside a text item, a sticky note or a shape. They are editor
 * blocks (the same JSON a page holds), drawn as HTML that's worked out once per
 * content (contents are never changed in place), and typed in with a small
 * TipTap editor that only the item being edited has.
 */
import { Editor, getHTMLFromFragment, getSchema, type AnyExtension, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Placeholder } from '@tiptap/extensions';
import { Node, type Schema } from '@tiptap/pm/model';
import type { Json } from './model';

/** Headings, lists, quotes, code and links, configured like the page editor's so the JSON is the same. */
function extensions(placeholder = ''): AnyExtension[] {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      dropcursor: false,
      gapcursor: false,
      link: {
        openOnClick: false,
        autolink: true,
        linkOnPaste: true,
        defaultProtocol: 'https',
        HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: null },
      },
    }),
    Placeholder.configure({ placeholder }),
  ];
}

let schema: Schema | null = null;
const textSchema = () => (schema ??= getSchema(extensions()));

const html = new WeakMap<Json[], string>();

/** The content as HTML (memoised per content array). */
export function contentHtml(content: Json[]): string {
  if (!content.length) return '';
  let out = html.get(content);
  if (out === undefined) {
    try {
      const doc = Node.fromJSON(textSchema(), { type: 'doc', content });
      out = getHTMLFromFragment(doc.content, textSchema());
    } catch {
      out = '';
    }
    html.set(content, out);
  }
  return out;
}

/** Blocks this small editor can hold: anything else (a block from a page, an import) becomes a paragraph of its words. */
export function sanitize(content: Json[]): Json[] {
  if (!content.length) return content;
  try {
    Node.fromJSON(textSchema(), { type: 'doc', content }).check();
    return content;
  } catch {
    const words = (n: Json): string => n.text ?? (n.content ?? []).map(words).join(n.type?.endsWith('List') ? '\n' : '');
    return content.flatMap((block) =>
      words(block)
        .split('\n')
        .map((line): Json => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' })),
    );
  }
}

/** Plain lines as paragraphs. */
export function paragraphs(text: string): Json[] {
  return text.split(/\r?\n/).map((line): Json => (line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' }));
}

/** A small editor for one item's words, in `element`. */
export function mountEditor(element: HTMLElement, content: Json[], opts: { placeholder: string; label: string; onUpdate: () => void }): Editor {
  return new Editor({
    element,
    extensions: extensions(opts.placeholder),
    content: content.length ? ({ type: 'doc', content: sanitize(content) } as JSONContent) : '',
    editorProps: { attributes: { class: 'canvas-prose', spellcheck: 'true', 'aria-label': opts.label } },
    onUpdate: opts.onUpdate,
  });
}

/** What an editor holds, as blocks; an editor with nothing typed gives none. */
export function editorContent(editor: Editor): Json[] {
  if (editor.isEmpty) return [];
  return (editor.getJSON().content ?? []) as Json[];
}
