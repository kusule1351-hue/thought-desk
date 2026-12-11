/**
 * Sticky note colours: six muted ones, by name. A note stores the name, never
 * a hex, so it re-tints when the theme changes; app.css draws it
 * ([data-sticky] and the --st-* tokens). Only sticky notes have a colour in
 * v1 (connectors and shapes stay gray). This is the one place canvas colours
 * are decided; restyle here and in app.css.
 *
 * JSON Canvas (jsoncanvas.ts) has its own presets "1"–"6" (red, orange,
 * yellow, green, cyan, purple) or a hex; each name maps to the nearest preset,
 * and the exact name also travels in the file's `thoughtdesk` extra.
 */
import type { TextKey } from '../i18n';

export type StickyColor = 'sand' | 'sage' | 'sky' | 'lilac' | 'blush' | 'stone';

export const STICKY_COLORS: { key: StickyColor; label: TextKey; canvas: string }[] = [
  { key: 'sand', label: 'canvas.colors.sand', canvas: '3' },
  { key: 'sage', label: 'canvas.colors.sage', canvas: '4' },
  { key: 'sky', label: 'canvas.colors.sky', canvas: '5' },
  { key: 'lilac', label: 'canvas.colors.lilac', canvas: '6' },
  { key: 'blush', label: 'canvas.colors.blush', canvas: '1' },
  // JSON Canvas has no gray preset: a hex (the light fill).
  { key: 'stone', label: 'canvas.colors.stone', canvas: '#e1e3e6' },
];

export const DEFAULT_STICKY: StickyColor = 'sand';

/** A stored colour as a sticky colour (anything unknown is the default). */
export function stickyColor(color: string): StickyColor {
  return STICKY_COLORS.some((c) => c.key === color) ? (color as StickyColor) : DEFAULT_STICKY;
}

/** The light-theme fills, for picking the nearest name for a hex from another app. */
const FILLS: [StickyColor, number, number, number][] = [
  ['sand', 0xeb, 0xe3, 0xc9],
  ['sage', 0xd2, 0xea, 0xd7],
  ['sky', 0xcd, 0xe7, 0xf8],
  ['lilac', 0xe6, 0xde, 0xf8],
  ['blush', 0xfa, 0xda, 0xdc],
  ['stone', 0xe1, 0xe3, 0xe6],
];

/** The JSON Canvas colour for a sticky colour. */
export function toCanvasColor(color: string): string {
  return STICKY_COLORS.find((c) => c.key === stickyColor(color))!.canvas;
}

/** A JSON Canvas colour ("1"–"6" or "#rrggbb") as the nearest sticky colour. */
export function fromCanvasColor(color: unknown): StickyColor {
  if (typeof color !== 'string' || !color) return DEFAULT_STICKY;
  const preset = { '1': 'blush', '2': 'sand', '3': 'sand', '4': 'sage', '5': 'sky', '6': 'lilac' }[color] as StickyColor | undefined;
  if (preset) return preset;
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color.trim());
  if (!m) return DEFAULT_STICKY;
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => parseInt(h, 16));
  // Gray-ish colours are stone; otherwise the nearest hue.
  if (Math.max(r, g, b) - Math.min(r, g, b) < 24) return 'stone';
  let best: StickyColor = DEFAULT_STICKY;
  let bestHue = Infinity;
  const hue = hueOf(r, g, b);
  for (const [key, fr, fg, fb] of FILLS) {
    if (key === 'stone') continue;
    const d = Math.min(Math.abs(hue - hueOf(fr, fg, fb)), 360 - Math.abs(hue - hueOf(fr, fg, fb)));
    if (d < bestHue) {
      bestHue = d;
      best = key;
    }
  }
  return best;
}

function hueOf(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
