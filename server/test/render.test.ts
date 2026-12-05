import assert from 'node:assert/strict';
import { test } from 'node:test';
import { esc, excerpt, renderPage, safeHref, type Render } from '../src/publish/render.ts';

/** A page whose pictures have no copy on the web and that points to nothing. */
const plain: Render = { image: () => null };

const doc = (...content: unknown[]) => ({ type: 'doc', content });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string, ...marks: unknown[]) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) });
const html = (...content: unknown[]) => renderPage(doc(...content), plain);

test('text is escaped, between tags and in attributes', () => {
  assert.equal(esc(`<b a="1" b='2'>&`), '&lt;b a=&quot;1&quot; b=&#39;2&#39;&gt;&amp;');
  assert.equal(html(p(t('<script>alert(1)</script> & "x"'))), '<p>&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;</p>');
});

test('the usual blocks', () => {
  assert.equal(html({ type: 'heading', attrs: { level: 1 }, content: [t('Title')] }), '<h2>Title</h2>');
  assert.equal(html({ type: 'heading', attrs: { level: 3 }, content: [t('Deep')] }), '<h4>Deep</h4>');
  assert.equal(html({ type: 'heading', attrs: { level: 99 }, content: [t('Odd')] }), '<h2>Odd</h2>');
  assert.equal(html({ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('one'))] }] }), '<ul><li><p>one</p></li></ul>');
  assert.equal(html({ type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p(t('three'))] }] }), '<ol start="3"><li><p>three</p></li></ol>');
  assert.equal(html({ type: 'blockquote', content: [p(t('said'))] }), '<blockquote><p>said</p></blockquote>');
  assert.equal(html({ type: 'horizontalRule' }), '<hr>');
  assert.equal(html(p(t('a'), { type: 'hardBreak' }, t('b'))), '<p>a<br>b</p>');
});

test('a to-do list shows what is done, and nothing can be ticked', () => {
  const list = {
    type: 'taskList',
    content: [
      { type: 'taskItem', attrs: { checked: true }, content: [p(t('done'))] },
      { type: 'taskItem', attrs: { checked: false }, content: [p(t('open'))] },
    ],
  };
  assert.equal(html(list), '<ul class="tasks"><li class="done"><input type="checkbox" disabled checked><p>done</p></li><li><input type="checkbox" disabled><p>open</p></li></ul>');
});

test('marks', () => {
  assert.equal(html(p(t('x', { type: 'bold' }, { type: 'italic' }))), '<p><em><strong>x</strong></em></p>');
  assert.equal(html(p(t('x', { type: 'code' }))), '<p><code>x</code></p>');
  assert.equal(html(p(t('x', { type: 'underline' }, { type: 'strike' }))), '<p><s><u>x</u></s></p>');
  assert.equal(html(p(t('x', { type: 'highlight' }))), '<p><mark>x</mark></p>');
  assert.equal(html(p(t('x', { type: 'highlight', attrs: { color: 'red' } }))), '<p><mark data-color="red">x</mark></p>');
  assert.equal(html(p(t('x', { type: 'textColor', attrs: { color: 'blue' } }))), '<p><span data-text-color="blue">x</span></p>');
});

test('a colour that is not in the palette is not written', () => {
  assert.equal(html(p(t('x', { type: 'textColor', attrs: { color: 'red" onmouseover="alert(1)' } }))), '<p>x</p>');
  assert.equal(html(p(t('x', { type: 'highlight', attrs: { color: 'url(evil)' } }))), '<p><mark>x</mark></p>');
});

test('links go to the web or an email address, and nowhere else', () => {
  assert.equal(safeHref('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(safeHref('mailto:someone@example.com'), 'mailto:someone@example.com');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', ' javascript:alert(1)', 'data:text/html,<script>1</script>', 'vbscript:x', 'file:///c:/x', 'tdfile://localhost/a.png', 'thoughtdesk://pro', '/relative', 'example.com', '', 42, null]) {
    assert.equal(safeHref(bad), null, String(bad));
  }
  assert.equal(html(p(t('go', { type: 'link', attrs: { href: 'https://example.com/?q="><script>' } }))), '<p><a href="https://example.com/?q=%22%3E%3Cscript%3E" rel="noopener noreferrer nofollow ugc">go</a></p>');
  assert.equal(html(p(t('go', { type: 'link', attrs: { href: 'javascript:alert(1)' } }))), '<p>go</p>');
});

test('a code block keeps its text and a plain language name', () => {
  assert.equal(html({ type: 'codeBlock', attrs: { language: 'ts' }, content: [t('a < b && c')] }), '<pre><code class="language-ts">a &lt; b &amp;&amp; c</code></pre>');
  assert.equal(html({ type: 'codeBlock', attrs: { language: 'x" onclick="y' }, content: [t('z')] }), '<pre><code>z</code></pre>');
});

test('a callout shows its emoji, or the line icon the server knows', () => {
  const callout = (icon?: string) => ({ type: 'callout', ...(icon ? { attrs: { icon } } : {}), content: [p(t('note'))] });
  assert.equal(html(callout('🔥')), '<div class="callout"><span class="callout-icon" aria-hidden="true">🔥</span><div class="callout-content"><p>note</p></div></div>');
  assert.equal(html(callout('<img src=x onerror=alert(1)>')), '<div class="callout"><span class="callout-icon" aria-hidden="true">&lt;img src=x o</span><div class="callout-content"><p>note</p></div></div>');
  // No table of icons: no icon, and the box stays.
  assert.equal(html(callout()), '<div class="callout"><div class="callout-content"><p>note</p></div></div>');
  const withIcons: Render = { image: () => null, icon: (name) => (name === 'lightbulb' ? '<path d="M1 1"/>' : null) };
  const drawn = renderPage(doc(callout('icon:lightbulb:yellow')), withIcons);
  assert.match(drawn, /<svg data-color="yellow" viewBox="0 0 24 24"[^>]*><path d="M1 1"\/><\/svg>/);
  assert.equal(renderPage(doc(callout('icon:unknown:yellow')), withIcons), '<div class="callout"><div class="callout-content"><p>note</p></div></div>');
  assert.doesNotMatch(renderPage(doc(callout('icon:lightbulb:"><script>')), withIcons), /script|data-color/);
});

test('a toggle', () => {
  const toggle = (open: boolean) => ({
    type: 'details',
    attrs: { open },
    content: [
      { type: 'detailsSummary', content: [t('More')] },
      { type: 'detailsContent', content: [p(t('inside'))] },
    ],
  });
  assert.equal(html(toggle(false)), '<details><summary>More</summary><p>inside</p></details>');
  assert.equal(html(toggle(true)), '<details open><summary>More</summary><p>inside</p></details>');
});

test('a table, with merged cells', () => {
  const tbl = {
    type: 'table',
    content: [
      { type: 'tableRow', content: [{ type: 'tableHeader', attrs: { colspan: 2, rowspan: 1 }, content: [p(t('Head'))] }] },
      {
        type: 'tableRow',
        content: [
          { type: 'tableCell', attrs: { colspan: 1, rowspan: 1, colwidth: [120] }, content: [p(t('a'))] },
          { type: 'tableCell', attrs: { colspan: '2" onclick="x' }, content: [p(t('b'))] },
        ],
      },
    ],
  };
  assert.equal(html(tbl), '<div class="table-wrap"><table><tbody><tr><th colspan="2"><p>Head</p></th></tr><tr><td><p>a</p></td><td><p>b</p></td></tr></tbody></table></div>');
  assert.equal(html({ type: 'table', content: [] }), '');
});

test('a picture with a copy on the page is shown; one on the web is linked to; any other is left out', () => {
  const cx: Render = { image: (src) => (src === 'tdfile://localhost/abc.png' ? '/f/abc.png' : null) };
  const img = (attrs: Record<string, unknown>) => renderPage(doc({ type: 'image', attrs }), cx);
  assert.equal(img({ src: 'tdfile://localhost/abc.png', alt: 'A "cat"', width: 320, height: 200 }), '<figure><img src="/f/abc.png" alt="A &quot;cat&quot;" loading="lazy" decoding="async" width="320" height="200"></figure>');
  assert.equal(img({ src: 'tdfile://localhost/abc.png', width: '100" onload="x' }), '<figure><img src="/f/abc.png" alt="" loading="lazy" decoding="async"></figure>');
  assert.equal(img({ src: 'https://example.com/cat.png', alt: 'Cat' }), '<p><a class="remote-image" href="https://example.com/cat.png" rel="noopener noreferrer nofollow ugc">Cat</a></p>');
  assert.equal(img({ src: 'https://example.com/cat.png' }), '<p><a class="remote-image" href="https://example.com/cat.png" rel="noopener noreferrer nofollow ugc">example.com</a></p>');
  assert.equal(img({ src: 'tdfile://localhost/missing.png' }), '');
  assert.equal(img({ src: 'javascript:alert(1)' }), '');
  assert.equal(img({ src: 'data:image/svg+xml,<svg onload=alert(1)>' }), '');
  assert.equal(img({}), '');
});

test('math shows as its LaTeX without a typesetter, and as the typesetter made it with one', () => {
  assert.equal(html(p(t('so '), { type: 'inlineMath', attrs: { latex: ' x<y ' } })), '<p>so <span class="math"><code>x&lt;y</code></span></p>');
  assert.equal(html({ type: 'mathBlock', attrs: { latex: '' } }), '');
  const cx: Render = { image: () => null, math: (latex, display) => `<math${display ? ' display="block"' : ''}>${latex.length}</math>` };
  assert.equal(renderPage(doc({ type: 'mathBlock', attrs: { latex: 'a+b' } }), cx), '<div class="math"><math display="block">3</math></div>');
});

test('what a page points to in the app is named, not linked, and a database is left out', () => {
  const cx: Render = { image: () => null, title: (id, kind) => (id === 'p1' ? `<${kind}>` : null) };
  const out = (...content: unknown[]) => renderPage(doc(...content), cx);
  assert.equal(out(p(t('see '), { type: 'mention', attrs: { id: 'p1', kind: 'event' } })), '<p>see <span class="mention">&lt;event&gt;</span></p>');
  assert.equal(out(p(t('see '), { type: 'mention', attrs: { id: 'gone' } })), '<p>see </p>');
  assert.equal(out({ type: 'pageLink', attrs: { id: 'p1' } }), '<p class="page-link">&lt;page&gt;</p>');
  assert.equal(out({ type: 'fileBlock', attrs: { id: 'p1' } }), '<p class="file">&lt;file&gt;</p>');
  assert.equal(out({ type: 'fileBlock', attrs: { id: 'gone' } }), '');
  assert.equal(out({ type: 'databaseBlock', attrs: { id: 'db', view: 'v' } }), '');
});

test('a flashcard shows both sides', () => {
  const card = { type: 'flashcard', attrs: { id: 'c1' }, content: [{ type: 'flashcardFront', content: [t('Q')] }, { type: 'flashcardBack', content: [t('A')] }] };
  assert.equal(html(card), '<div class="flashcard"><div class="fc-front">Q</div><div class="fc-back">A</div></div>');
});

test('empty lines keep their height, but not the one the editor leaves at the end', () => {
  assert.equal(html(p(t('a')), p(), p(t('b')), p(), p()), '<p>a</p><p><br></p><p>b</p>');
  assert.equal(html(), '');
});

test('a block this version does not know keeps its text and none of its own markup', () => {
  const unknown = { type: 'iframe', attrs: { src: 'https://evil.example', onload: 'alert(1)' }, content: [p(t('kept'))] };
  assert.equal(html(unknown), '<p>kept</p>');
  assert.equal(html({ type: 'bulletList', content: [{ type: 'script', content: [p(t('x'))] }] }), '<ul></ul>');
  assert.equal(html(p(t('x', { type: 'onclick', attrs: { value: 'alert(1)' } }))), '<p>x</p>');
});

test('anything that is not the shape of a page gives an empty or partial page, not an error', () => {
  for (const odd of [null, undefined, 42, 'text', [], {}, { content: 'no' }, { type: 'doc', content: [null, 7, 'x', [], { type: 5 }, { type: 'paragraph', content: 'no' }] }]) {
    assert.doesNotThrow(() => renderPage(odd, plain));
    assert.doesNotThrow(() => excerpt(odd));
  }
  assert.equal(renderPage({ type: 'doc', content: [{ type: 'paragraph', attrs: 'x', content: [{ type: 'text', text: 9, marks: 'bold' }] }] }, plain), '<p><br></p>');
});

test('blocks nested thousands deep stop at a limit and do not overflow', () => {
  let deep: unknown = p(t('bottom'));
  for (let i = 0; i < 20000; i++) deep = { type: 'blockquote', content: [deep] };
  const out = renderPage(doc(deep), plain);
  assert.ok(out.startsWith('<blockquote>'));
  assert.ok(!out.includes('bottom'));
  assert.equal(excerpt(doc(deep)), '');
});

test('the first words, for a link preview', () => {
  assert.equal(excerpt(doc({ type: 'heading', content: [t('Notes')] }, p(t('on  the'), { type: 'hardBreak' }, t(' French Revolution')))), 'Notes on the French Revolution');
  assert.equal(excerpt(doc(p(t('one two three four five six seven eight nine ten'))), 20), 'one two three four…');
  assert.equal(excerpt(doc(p(t('x'.repeat(50)))), 10), `${'x'.repeat(10)}…`);
  assert.equal(excerpt(doc()), '');
});
