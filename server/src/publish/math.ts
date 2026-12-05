/**
 * Formulas on a published page, typeset by KaTeX (with mhchem for chemistry, as in the app) into
 * MathML alone: browsers draw that themselves, so the page needs none of KaTeX's styles or fonts.
 * KaTeX escapes what it writes and, with `trust` off, makes no links, pictures or classes of the
 * formula's choosing, so its output is safe to put in the page as it is.
 */

import katex from 'katex';
import 'katex/contrib/mhchem';
import { esc } from './render';

/** `latex` as MathML, or as its own text when it doesn't typeset. */
export function mathHtml(latex: string, display: boolean): string {
  try {
    return katex.renderToString(latex, { displayMode: display, output: 'mathml', throwOnError: true, strict: 'ignore', trust: false, maxExpand: 500, maxSize: 20 });
  } catch {
    return `<code>${esc(latex)}</code>`;
  }
}
