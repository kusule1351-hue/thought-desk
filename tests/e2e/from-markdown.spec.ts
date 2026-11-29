// Markdown as editor blocks (src/lib/assistant/from-markdown.ts): what the
// assistant writes and what an import reads become the same content typing
// would have made. These read the module in the page, as the app loads it;
// the note-app reading (pictures, callouts, highlights) is in import-notes.spec.ts.
import { test, expect, open } from './fixtures';

const t = (text: string, ...marks: string[]) => (marks.length ? { type: 'text', text, marks: marks.map((type) => ({ type })) } : { type: 'text', text });
const p = (...content: any[]) => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });
const pageLink = (id: string) => ({ type: 'mention', attrs: { id, kind: 'page' } });
const words = (node: any): string => node?.text ?? (node?.content ?? []).map(words).join('');

test('blocks: headings, lists, to-dos, code, rules, tables and formulas', async ({ page }) => {
  await open(page);
  const out = await page.evaluate(async () => {
    const { fromMarkdown } = await import('/src/lib/assistant/from-markdown.ts' as string);
    const read = (md: string) => fromMarkdown(md);
    return {
      empty: read(''),
      headings: read('# One\n## Two\n### Three\n#### Four'),
      bullets: read('- a\n- b'),
      nested: read('- a\n  - b'),
      ordered: read('3. x\n4. y'),
      tasks: read('- [ ] open\n- [x] done'),
      code: read('```js\nlet x = 1;\n```'),
      emptyCode: read('```\n```'),
      rule: read('a\n\n---\n\nb'),
      table: read('| a | b |\n| - | - |\n| 1 |  |'),
      mathBlock: read('$$\nx^2 + y^2\n$$'),
      inlineMath: read('Area is $\\pi r^2$, not $ r $.'),
      money: read('It costs $5 and $10.'),
      crlf: read('a\r\nb'),
      breaks: read('a  \nb'),
      html: read('<div>kept</div>\n\nan <b>inline</b> tag'),
      itemCode: read('- ```\n  code\n  ```'),
    };
  });
  expect(out.empty).toEqual([]);
  expect(out.headings.map((h: any) => [h.type, h.attrs.level, words(h)])).toEqual([
    ['heading', 1, 'One'],
    ['heading', 2, 'Two'],
    ['heading', 3, 'Three'],
    // The editor has three sizes of heading: deeper ones are the smallest.
    ['heading', 3, 'Four'],
  ]);
  expect(out.bullets).toEqual([{ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a'))] }, { type: 'listItem', content: [p(t('b'))] }] }]);
  expect(out.nested).toEqual([{ type: 'bulletList', content: [{ type: 'listItem', content: [p(t('a')), { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('b'))] }] }] }] }]);
  expect(out.ordered).toEqual([{ type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [p(t('x'))] }, { type: 'listItem', content: [p(t('y'))] }] }]);
  expect(out.tasks).toEqual([
    {
      type: 'taskList',
      content: [
        { type: 'taskItem', attrs: { checked: false }, content: [p(t('open'))] },
        { type: 'taskItem', attrs: { checked: true }, content: [p(t('done'))] },
      ],
    },
  ]);
  expect(out.code).toEqual([{ type: 'codeBlock', attrs: { language: 'js' }, content: [t('let x = 1;')] }]);
  expect(out.emptyCode).toEqual([{ type: 'codeBlock', attrs: { language: null } }]);
  expect(out.rule).toEqual([p(t('a')), { type: 'horizontalRule' }, p(t('b'))]);
  expect(out.table).toEqual([
    {
      type: 'table',
      content: [
        { type: 'tableRow', content: [{ type: 'tableHeader', content: [p(t('a'))] }, { type: 'tableHeader', content: [p(t('b'))] }] },
        // An empty cell still holds a line to type in.
        { type: 'tableRow', content: [{ type: 'tableCell', content: [p(t('1'))] }, { type: 'tableCell', content: [p()] }] },
      ],
    },
  ]);
  expect(out.mathBlock).toEqual([{ type: 'mathBlock', attrs: { latex: 'x^2 + y^2' } }]);
  expect(out.inlineMath).toEqual([p(t('Area is '), { type: 'inlineMath', attrs: { latex: '\\pi r^2' } }, t(', not $ r $.'))]);
  expect(out.money, 'two prices are not a formula').toEqual([p(t('It costs $5 and $10.'))]);
  // Windows line ends read as any others.
  expect(out.crlf).toEqual([p(t('a\nb'))]);
  expect(out.breaks).toEqual([p(t('a'), { type: 'hardBreak' }, t('b'))]);
  // HTML is kept as the text it is: nothing in it is run or drawn.
  expect(out.html).toEqual([p(t('<div>kept</div>')), p(t('an <b>inline</b> tag'))]);
  // A list item starts with a line of text in the editor.
  expect(out.itemCode).toEqual([{ type: 'bulletList', content: [{ type: 'listItem', content: [p(), { type: 'codeBlock', attrs: { language: null }, content: [t('code')] }] }] }]);
});

test('text: marks, links, page links, pictures and escapes', async ({ page }) => {
  await open(page);
  const out = await page.evaluate(async () => {
    const { fromMarkdown } = await import('/src/lib/assistant/from-markdown.ts' as string);
    const resolve = (title: string) => (title === 'Page' ? 'p1' : null);
    const read = (md: string) => fromMarkdown(md, resolve);
    return {
      marks: read('**b** *i* ~~s~~ `c`'),
      nested: read('**a _b_**'),
      codeMarks: read('**`code` stays plain code**'),
      web: read('[site](https://example.com) and [mail](mailto:a@b.c)'),
      unsafe: read('[bad](javascript:alert(1)) and [file](other.md)'),
      pages: read('[[Page]] and [[Missing]]'),
      bang: read('![[Page]]'),
      inHeading: read('## See [[Page]]'),
      inCode: read('`[[Page]]`'),
      picture: read('![a cell](cell.png) and ![](plain.png)'),
      escaped: read('\\*not em\\* and \\[\\[Page\\]\\]'),
      noteAppOff: read('> [!note] Title\n\n==not marked=='),
    };
  });
  expect(out.marks).toEqual([p(t('b', 'bold'), t(' '), t('i', 'italic'), t(' '), t('s', 'strike'), t(' '), t('c', 'code'))]);
  expect(out.nested).toEqual([p(t('a ', 'bold'), t('b', 'bold', 'italic'))]);
  // Code takes no other formatting in the editor.
  expect(out.codeMarks).toEqual([p(t('code', 'code'), t(' stays plain code', 'bold'))]);
  expect(out.web).toEqual([
    p({ type: 'text', text: 'site', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] }, t(' and '), { type: 'text', text: 'mail', marks: [{ type: 'link', attrs: { href: 'mailto:a@b.c' } }] }),
  ]);
  // Only web and mail addresses become links; anything else keeps its words (no script runs from a link).
  expect(out.unsafe).toEqual([p(t('bad'), t(' and '), t('file'))]);
  expect(out.pages).toEqual([p(pageLink('p1'), t(' and [[Missing]]'))]);
  expect(out.bang, 'with nothing to show, the ! is only a character').toEqual([p(t('!'), pageLink('p1'))]);
  expect(out.inHeading).toEqual([{ type: 'heading', attrs: { level: 2 }, content: [t('See '), pageLink('p1')] }]);
  expect(out.inCode).toEqual([p(t('[[Page]]', 'code'))]);
  // A picture can't be made from an address alone: its words stay (or the address, without words).
  expect(out.picture).toEqual([p(t('a cell'), t(' and '), t('plain.png'))]);
  expect(out.escaped.map(words).join('')).toBe('*not em* and [[Page]]');
  expect(JSON.stringify(out.escaped)).not.toContain('italic');
  expect(JSON.stringify(out.escaped)).not.toContain('mention');
  // Without the note-app reading, a callout is a quote and == is two characters.
  expect(out.noteAppOff).toEqual([{ type: 'blockquote', content: [p(t('[!note] Title'))] }, p(t('==not marked=='))]);
});

test('flashcards: every line of a paragraph as front :: back, and the sides on their own', async ({ page }) => {
  await open(page);
  const out = await page.evaluate(async () => {
    const { fromMarkdown, flashcard, inlineFromMarkdown } = await import('/src/lib/assistant/from-markdown.ts' as string);
    const resolve = (title: string) => (title === 'Page' ? 'p1' : null);
    return {
      cards: fromMarkdown('What keeps the DNA? :: The **nucleus**\nSee :: [[Page]]', resolve),
      mixed: fromMarkdown('Q :: A\nnot a card'),
      noBack: fromMarkdown('Q :: '),
      one: flashcard('**F**', 'B [[Page]]', resolve),
      blankFront: flashcard('', 'x'),
      line: inlineFromMarkdown('one\n   two **b**'),
    };
  });
  const side = (card: any) => card.content.map((s: any) => [s.type, s.content ?? null]);
  expect(out.cards.map((c: any) => c.type)).toEqual(['flashcard', 'flashcard']);
  expect(out.cards.every((c: any) => typeof c.attrs.id === 'string' && c.attrs.id.length > 0)).toBe(true);
  expect(new Set(out.cards.map((c: any) => c.attrs.id)).size, 'each card has its own id').toBe(2);
  expect(side(out.cards[0])).toEqual([
    ['flashcardFront', [t('What keeps the DNA?')]],
    ['flashcardBack', [t('The '), t('nucleus', 'bold')]],
  ]);
  expect(side(out.cards[1])).toEqual([
    ['flashcardFront', [t('See')]],
    ['flashcardBack', [pageLink('p1')]],
  ]);
  // Every line has to be a card for the paragraph to be cards.
  expect(out.mixed.map((b: any) => b.type)).toEqual(['paragraph']);
  expect(words(out.mixed[0])).toBe('Q :: A\nnot a card');
  expect(out.noBack.map((b: any) => b.type)).toEqual(['paragraph']);
  expect(side(out.one)).toEqual([
    ['flashcardFront', [t('F', 'bold')]],
    ['flashcardBack', [t('B '), pageLink('p1')]],
  ]);
  expect(side(out.blankFront)).toEqual([
    ['flashcardFront', null],
    ['flashcardBack', [t('x')]],
  ]);
  // One line: line breaks and the spaces around them are one space.
  expect(out.line).toEqual([t('one two '), t('b', 'bold')]);
});
