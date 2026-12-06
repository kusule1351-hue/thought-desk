/**
 * A canvas's body is editor JSON (docs/canvas.md): its children are these two
 * nodes. They're part of the editor's schema so the sync engine (which reads
 * every body through that schema) and the search text understand a canvas like
 * any page. They have no parse rules, so nothing pasted into a page ever
 * becomes one, and the text editor never shows a canvas (App.svelte routes it).
 *
 * Every attribute must be declared: an unknown one makes `Node.fromJSON` throw,
 * which sync treats as "a block this version does not know" and leaves alone.
 */
import { Node } from '@tiptap/core';

/** Declares attributes with defaults, none of them drawn into HTML. */
function attrs(defaults: Record<string, string | number>) {
  return Object.fromEntries(Object.entries(defaults).map(([k, v]) => [k, { default: v, rendered: false }]));
}

export const ITEM_DEFAULTS = {
  id: '',
  kind: 'text',
  x: 0,
  y: 0,
  width: 240,
  height: 80,
  z: 0,
  color: '',
  shape: '',
  src: '',
  page: '',
  url: '',
  title: '',
} as const;

export const EDGE_DEFAULTS = {
  id: '',
  fromNode: '',
  fromSide: '',
  fromEnd: 'none',
  toNode: '',
  toSide: '',
  toEnd: 'arrow',
  color: '',
  label: '',
} as const;

export const CanvasItemNode = Node.create({
  name: 'canvasItem',
  group: 'block',
  content: 'block*',
  defining: true,
  isolating: true,
  addAttributes() {
    return attrs(ITEM_DEFAULTS);
  },
  renderHTML() {
    return ['div', { 'data-canvas-item': '' }, 0];
  },
});

export const CanvasEdgeNode = Node.create({
  name: 'canvasEdge',
  group: 'block',
  atom: true,
  addAttributes() {
    return attrs(EDGE_DEFAULTS);
  },
  renderHTML() {
    return ['div', { 'data-canvas-edge': '' }];
  },
});
