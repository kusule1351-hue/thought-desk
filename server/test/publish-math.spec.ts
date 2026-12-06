// Formulas on a published page (src/publish/math.ts), run inside the Workers runtime the relay
// runs in: KaTeX has to work there, not only on a developer's computer. Run with `npm test`.
import { describe, expect, it } from 'vitest';
import { mathHtml } from '../src/publish/math';
import { renderPage } from '../src/publish/render';

describe('formulas on a published page', () => {
  it('are typeset as MathML alone, inline or on a line of their own', () => {
    const inline = mathHtml('x^2', false);
    expect(inline).toContain('<math');
    expect(inline).toContain('<msup>');
    expect(inline).not.toContain('katex-html');
    expect(inline).not.toContain('display="block"');
    expect(mathHtml('\\frac{a}{b}', true)).toContain('display="block"');
  });

  it('typeset chemistry, as the app does', () => {
    const water = mathHtml('\\ce{H2O}', false);
    expect(water).toContain('<math');
    expect(water).toContain('<msub>');
  });

  it('show a formula that does not typeset as its own text', () => {
    expect(mathHtml('\\frac{a}{', true)).toBe('<code>\\frac{a}{</code>');
    expect(mathHtml('\\notacommand{<b>}', false)).toBe('<code>\\notacommand{&lt;b&gt;}</code>');
  });

  it('let no markup, link or script of the formula through', () => {
    for (const latex of ['\\text{<script>alert(1)</script>}', '\\href{javascript:alert(1)}{x}', '\\url{javascript:alert(1)}', '\\htmlClass{evil}{x}', '\\includegraphics{https://evil.example/x.png}', '<img src=x onerror=alert(1)>']) {
      const out = mathHtml(latex, false);
      expect(out, latex).not.toMatch(/<script|<img|<a\b|href=|javascript:[^<]*"|class="evil"/i);
    }
  });

  it('stop a formula that expands without end', () => {
    expect(mathHtml('\\def\\x{\\x\\x}\\x', false)).toMatch(/^<code>/);
  });

  it('go into the page where the formula was', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'so ' }, { type: 'inlineMath', attrs: { latex: 'E=mc^2' } }] }] };
    const out = renderPage(doc, { image: () => null, math: mathHtml });
    expect(out).toMatch(/^<p>so <span class="math"><span class="katex"><math[\s\S]*<\/math><\/span><\/span><\/p>$/);
  });
});
