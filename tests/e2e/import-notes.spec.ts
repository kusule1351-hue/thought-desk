// Bringing notes in from another app (Settings → Storage → Import…): a
// folder of Markdown notes becomes pages under one new page. The Rust side
// reads the folder (import.rs has its own tests); here the stand-in answers
// with a sample folder (src/dev-vault.ts), or with one a test sets.
import type { Page } from '@playwright/test';
import { test, expect, open, MOD } from './fixtures';

const tree = (page: Page) => page.locator('[role=tree][aria-label=Pages]');
const sheet = (page: Page) => page.getByRole('dialog', { name: 'Import Notes' });

async function openImport(page: Page) {
  const storage = page.getByRole('tab', { name: 'Storage' });
  // The shortcut is lost if the app isn't up yet: press until Settings is open (never while it is).
  await expect(async () => {
    if (!(await storage.isVisible())) await page.keyboard.press(`${MOD}+Comma`);
    await expect(storage).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await storage.click();
  await page.getByRole('button', { name: 'Import…' }).click();
  await expect(sheet(page)).toBeVisible();
}

/** Every live page by title, with its body, as the stand-in holds them. */
async function pages(page: Page) {
  return page.evaluate(async () => {
    const { api } = await import('/src/lib/api.ts' as string);
    const metas = (await api.listPages()).filter((p: any) => !p.deletedAt);
    const bodies = new Map<string, string>((await api.pageContents(metas.map((p: any) => p.id))).map((p: any) => [p.id, p.content]));
    const out: Record<string, any> = {};
    // The stand-in's own example pages are kept as HTML: only what an import wrote is read.
    const doc = (body: string | undefined) => (body?.startsWith('{') ? JSON.parse(body) : null);
    for (const p of metas) out[p.title] = { ...p, doc: doc(bodies.get(p.id)) };
    return out;
  });
}

/** Every node of a kind in a document, depth first. */
function nodes(doc: any, type: string, out: any[] = []): any[] {
  if (doc?.type === type) out.push(doc);
  for (const child of doc?.content ?? []) nodes(child, type, out);
  return out;
}
const words = (node: any): string => node?.text ?? (node?.content ?? []).map(words).join('');

test('a folder of notes arrives as pages, with its links, pictures, tags and folders', async ({ page }) => {
  await open(page);
  await openImport(page);
  await expect(sheet(page).getByText('Notion')).toBeVisible();
  await expect(sheet(page).getByText('Soon')).toBeVisible();

  await sheet(page).getByRole('button', { name: /Obsidian/ }).click();
  await expect(sheet(page).getByText('Biology vault', { exact: true })).toBeVisible();
  await expect(sheet(page).getByText('5 notes · 3 other files')).toBeVisible();
  await expect(sheet(page).getByText('1 file is a board or a drawing')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Import 5 Notes' }).click();

  await expect(sheet(page)).toBeHidden();
  await expect(page.locator('.toast', { hasText: 'Imported 5 notes from Biology vault' })).toBeVisible();
  // The folder's page is open, with the folders as pages under it.
  await expect(tree(page).locator('.row', { hasText: 'Biology vault' })).toBeVisible();
  for (const title of ['Home', 'Lectures', 'Exam prep']) await expect(tree(page).locator('.row', { hasText: title }).first()).toBeVisible();

  const all = await pages(page);
  const root = all['Biology vault'];
  expect(root.parentId).toBe(null);
  expect(all['Home'].parentId).toBe(root.id);
  expect(all['Lectures'].parentId, 'a folder without a note of its own is a page that holds the others').toBe(root.id);
  expect(all['Cell structure'].parentId).toBe(all['Lectures'].id);
  expect(all['Photosynthesis'].parentId).toBe(all['Lectures'].id);
  expect(all['Exam prep'].parentId, 'a note named like its folder is that folder').toBe(root.id);
  expect(all['Week 7 checklist'].parentId).toBe(all['Exam prep'].id);
  expect(Object.keys(all).filter((t) => t === 'Exam prep')).toHaveLength(1);

  // Properties: tags, an icon, a favourite; the ones without a place stay as the first lines.
  expect(all['Cell structure'].tags.sort()).toEqual(['biology', 'lecture', 'revise']);
  expect(all['Home'].tags.sort()).toEqual(['biology', 'semester-1']);
  expect(all['Exam prep'].icon).toBe('🎯');
  expect(all['Exam prep'].favorite).toBeGreaterThan(0);
  const cell = all['Cell structure'].doc;
  expect(words(cell.content[0])).toBe('lecturer: Dr. Okafor');
  expect(nodes(cell, 'heading'), 'the first heading was the title').toHaveLength(0);

  // What the note holds: a highlight, a picture from the library, a callout, a table, to-dos.
  expect(JSON.stringify(cell)).toContain('"highlight"');
  const [picture] = nodes(cell, 'image');
  expect(picture.attrs.src).toMatch(/^data:image\/svg\+xml/);
  const [callout] = nodes(cell, 'callout');
  expect(callout.attrs.icon).toBe('⚠️');
  expect(words(callout)).toBe('On the examKnow the difference between a prokaryote and a eukaryote.');
  expect(nodes(cell, 'table')).toHaveLength(1);
  expect(nodes(cell, 'taskItem').map((i) => i.attrs.checked)).toEqual([true, false]);

  // Links by name, by another name, by a shown name, and as a Markdown link, all lead to the page.
  const linked = (title: string) => nodes(all[title].doc, 'mention').map((m) => m.attrs.id);
  expect(linked('Cell structure')).toEqual([all['Photosynthesis'].id]);
  expect(linked('Photosynthesis')).toEqual([all['Cell structure'].id, all['Cell structure'].id]);
  expect(linked('Home')).toEqual([all['Cell structure'].id, all['Photosynthesis'].id, all['Exam prep'].id]);
  expect(linked('Week 7 checklist')).toEqual([all['Cell structure'].id, all['Exam prep'].id]);
  expect(words(all['Week 7 checklist'].doc), 'a link to a note that is not there stays as written').toContain('[[Meiosis]]');
  expect(nodes(all['Photosynthesis'].doc, 'mathBlock')).toHaveLength(1);
  expect(nodes(all['Photosynthesis'].doc, 'inlineMath')).toHaveLength(2);
  expect(nodes(all['Exam prep'].doc, 'flashcard')).toHaveLength(2);

  // The files the notes show came along, and only those.
  const files = await page.evaluate(async () => {
    const { api } = await import('/src/lib/api.ts' as string);
    return (await api.listFiles()).map((f: any) => ({ id: f.id, name: f.name }));
  });
  const names = files.map((f: any) => f.name);
  expect(names).toContain('cell.svg');
  expect(names).toContain('Reading list.txt');
  expect(names).not.toContain('unused.png');
  const [card] = nodes(all['Home'].doc, 'fileBlock');
  expect(card.attrs.id).toBe(files.find((f: any) => f.name === 'Reading list.txt').id);

  // The page it leads to shows where it is linked from.
  await page.evaluate(async (id) => (await import('/src/lib/store.svelte.ts' as string)).store.open(id), all['Cell structure'].id);
  await expect(tree(page).locator('.row', { hasText: 'Cell structure' })).toBeVisible();
  await expect(page.locator('.scroller .page .ProseMirror img')).toBeVisible();
  await expect(page.locator('.scroller .page .ProseMirror .callout')).toContainText('On the exam');
});

test('Undo takes the whole import back', async ({ page }) => {
  await open(page);
  await openImport(page);
  await sheet(page).getByRole('button', { name: /Obsidian/ }).click();
  await sheet(page).getByRole('button', { name: 'Import 5 Notes' }).click();
  const done = page.locator('.toast', { hasText: 'Imported 5 notes' });
  await done.getByRole('button', { name: 'Undo' }).click();
  await expect(tree(page).locator('.row', { hasText: 'Biology vault' })).toHaveCount(0);
  const all = await pages(page);
  for (const title of ['Biology vault', 'Home', 'Cell structure', 'Week 7 checklist']) expect(all[title], title).toBeUndefined();
});

test('a folder with no notes says so, and another can be chosen', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__pickFolder = 'C:\\Users\\you\\Pictures';
    (window as any).__importFolder = { name: 'Pictures', files: { 'a.png': 'data:image/png;base64,AAAA' } };
  });
  await open(page);
  await openImport(page);
  await sheet(page).getByRole('button', { name: /Obsidian/ }).click();
  await expect(sheet(page).getByText('No notes in “Pictures”')).toBeVisible();
  await expect(sheet(page).getByRole('button', { name: /^Import/ })).toBeDisabled();
  await page.evaluate(() => {
    (window as any).__importFolder = { name: 'Notes', files: { 'One.md': 'Just one.' } };
  });
  await sheet(page).getByRole('button', { name: 'Choose Another…' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Import 1 Note' })).toBeEnabled();
  await sheet(page).getByRole('button', { name: 'Import 1 Note' }).click();
  await expect(page.locator('.toast', { hasText: 'Imported 1 note from Notes' })).toBeVisible();
  const all = await pages(page);
  expect(all['One'].parentId).toBe(all['Notes'].id);
});

test('an import under way keeps its sheet, and Stop ends it', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__pickFolder = 'C:\\Users\\you\\Slow';
    (window as any).__importFolder = { name: 'Slow', files: { 'One.md': 'One.', 'Two.md': 'Two.' } };
    (window as any).__importDelay = 1500;
  });
  await open(page);
  await openImport(page);
  await sheet(page).getByRole('button', { name: /Obsidian/ }).click();
  await sheet(page).getByRole('button', { name: 'Import 2 Notes' }).click();
  await expect(sheet(page).getByRole('progressbar', { name: 'Import progress' })).toBeVisible();
  await expect(sheet(page).getByText('Reading notes… 0 of 2')).toBeVisible();
  // Neither Escape nor a close button puts it away while notes arrive.
  await expect(sheet(page).getByRole('button', { name: 'Close' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Stop' }).click();
  await expect(sheet(page).getByRole('button', { name: 'Stopping…' })).toBeDisabled();
  await expect(sheet(page)).toBeHidden();
  // Stopped before a page was made: nothing came in.
  await expect(page.locator('.toast', { hasText: 'Stopped: 0 notes came in from Slow' })).toBeVisible();
  const all = await pages(page);
  expect(all['Slow']).toBeUndefined();
  expect(all['One']).toBeUndefined();
});

test('a note whose Markdown a page cannot hold is kept as its text', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__pickFolder = 'C:\\Users\\you\\Odd';
    (window as any).__importFolder = { name: 'Odd', files: { 'Fine.md': 'All good.', 'Empty.md': '', 'Only props.md': '---\ntags: [x]\n---\n' } };
  });
  await open(page);
  await openImport(page);
  await sheet(page).getByRole('button', { name: /Obsidian/ }).click();
  await sheet(page).getByRole('button', { name: 'Import 3 Notes' }).click();
  await expect(page.locator('.toast', { hasText: 'Imported 3 notes from Odd' })).toBeVisible();
  const all = await pages(page);
  expect(words(all['Fine'].doc)).toBe('All good.');
  expect(all['Empty'].doc.content).toEqual([{ type: 'paragraph' }]);
  expect(all['Only props'].tags).toEqual(['x']);
});

test('the pages a folder becomes, and what its links mean', async ({ page }) => {
  await open(page);
  const out = await page.evaluate(async () => {
    const { Vault, frontMatter, tagsIn } = await import('/src/lib/import/vault.ts' as string);
    const list = (paths: string[]) => paths.map((path) => ({ path, size: 1 }));
    const vault = new Vault(
      'School',
      list([
        'School.md',
        'Bio/Bio.md',
        'Bio/Cells.md',
        'Bio/Unit 2/Cells.md',
        'Bio/img/cell.png',
        'History.md',
        'History/Rome.md',
        'Chem/10 Acids.md',
        'Chem/2 Bases.md',
        'Chem/pic.PNG',
        'assets/cell.png',
        'Draw/board.canvas',
        'Draw/sketch.excalidraw.md',
      ]),
    );
    const shape = (p: any): any => [p.path, p.title, p.children.map(shape)];
    vault.alias('Cell biology', 'Bio/Cells.md');
    return {
      shape: shape(vault.root),
      notes: vault.notes,
      unsupported: vault.unsupported,
      links: {
        sameFolder: vault.note('Cells', 'Bio/Unit 2/Notes.md'),
        shallowest: vault.note('Cells', 'History.md'),
        withHeading: vault.note('Cells#Membrane|the membrane', 'Bio/Bio.md'),
        byPath: vault.note('Bio/Unit 2/Cells', 'History.md'),
        byTail: vault.note('Unit 2/Cells', 'History.md'),
        relative: vault.note('../Chem/2%20Bases.md', 'Bio/Bio.md'),
        alias: vault.note('cell biology', 'History.md'),
        none: vault.note('Nothing', 'History.md'),
        outside: vault.note('../../etc/passwd', 'History.md'),
        heading: vault.note('#Just a heading', 'History.md'),
      },
      files: {
        beside: vault.file('img/cell.png', 'Bio/Cells.md')?.path,
        fromRoot: vault.file('assets/cell.png', 'Bio/Cells.md')?.path,
        byName: vault.file('cell.png', 'History.md')?.path,
        nearest: vault.file('cell.png', 'Bio/img/x.md')?.path,
        sized: vault.file('pic.png|300', 'Chem/2 Bases.md')?.path,
        encoded: vault.file('../Chem/pic.PNG', 'Bio/Bio.md')?.path,
        web: vault.file('https://example.com/cell.png', 'History.md'),
        note: vault.file('Cells.md', 'Bio/Bio.md'),
        outside: vault.file('../../secret.png', 'History.md'),
      },
      matter: [...frontMatter('---\ntitle: "A: B"\ntags: [one, "two, three"]\naliases:\n  - First\n  - \'Second\'\nempty:\n# a comment\nlong: start\n  and more\n---\nBody\n---\nnot matter').properties],
      body: frontMatter('---\na: 1\n---\nBody\n---\nrule').body,
      noMatter: frontMatter('No properties\n---\nhere').body,
      tags: tagsIn('#one and (#two/three) but not #1, a#b or [x](#heading); #über'),
    };
  });
  // The folder's own note is its page; a note beside a folder of its name holds that folder's pages; numbers sort as numbers.
  expect(out.shape).toEqual([
    'School.md',
    'School',
    [
      ['Bio/Bio.md', 'Bio', [['Bio/Cells.md', 'Cells', []], [null, 'Unit 2', [['Bio/Unit 2/Cells.md', 'Cells', []]]]]],
      [null, 'Chem', [['Chem/2 Bases.md', '2 Bases', []], ['Chem/10 Acids.md', '10 Acids', []]]],
      ['History.md', 'History', [['History/Rome.md', 'Rome', []]]],
    ],
  ]);
  expect(out.notes).toEqual(['School.md', 'Bio/Bio.md', 'Bio/Cells.md', 'Bio/Unit 2/Cells.md', 'Chem/2 Bases.md', 'Chem/10 Acids.md', 'History.md', 'History/Rome.md']);
  expect(out.unsupported.sort()).toEqual(['Draw/board.canvas', 'Draw/sketch.excalidraw.md']);
  expect(out.links).toEqual({
    sameFolder: 'Bio/Unit 2/Cells.md',
    shallowest: 'Bio/Cells.md',
    withHeading: 'Bio/Cells.md',
    byPath: 'Bio/Unit 2/Cells.md',
    byTail: 'Bio/Unit 2/Cells.md',
    relative: 'Chem/2 Bases.md',
    alias: 'Bio/Cells.md',
    none: null,
    outside: null,
    heading: null,
  });
  expect(out.files).toEqual({
    beside: 'Bio/img/cell.png',
    fromRoot: 'assets/cell.png',
    byName: 'assets/cell.png',
    nearest: 'Bio/img/cell.png',
    sized: 'Chem/pic.PNG',
    encoded: 'Chem/pic.PNG',
    web: null,
    note: null,
    outside: null,
  });
  expect(out.matter).toEqual([
    ['title', 'A: B'],
    ['tags', ['one', 'two, three']],
    ['aliases', ['First', 'Second']],
    ['empty', ''],
    ['long', 'start and more'],
  ]);
  expect(out.body).toBe('Body\n---\nrule');
  expect(out.noMatter).toBe('No properties\n---\nhere');
  expect(out.tags).toEqual(['one', 'two/three', 'über']);
});

test('Markdown from a note app reads as blocks, and the assistant still reads its own as before', async ({ page }) => {
  await open(page);
  const out = await page.evaluate(async () => {
    const { fromMarkdown } = await import('/src/lib/assistant/from-markdown.ts' as string);
    const reading = {
      noteApp: true,
      resolve: (target: string) => (target.split('|')[0].trim() === 'Page' ? 'p1' : null),
      embed: (target: string, alt: string) => (target.startsWith('pic') ? { type: 'image', attrs: { src: 'S', alt } } : target === 'doc.pdf' ? { type: 'fileBlock', attrs: { id: 'f1' } } : null),
      link: (address: string) => (address === 'Other.md' ? { type: 'mention', attrs: { id: 'p2', kind: 'page' } } : null),
    };
    const read = (md: string) => fromMarkdown(md, reading);
    return {
      highlight: read('a ==very **bold** point== and 1 == 1 == 1'),
      escaped: read('\\[\\[Page\\]\\] costs \\$5-\\$10'),
      inTable: read('| a |\n| - |\n| [[Page\\|shown]] |'),
      picture: read('Before ![[pic.png|300]] after\n![a cell](pic%202.png)'),
      inList: read('- see ![[pic.png]]\n- ![[doc.pdf]]'),
      inHeading: read('## Title ![[pic.png]]'),
      missing: read('![[gone.png]] and ![words](gone.png) and [a link](Gone.md)'),
      link: read('[text](Other.md) and [web](https://example.com)'),
      callout: read('> [!note]- Title here\n> Body **text**\n>\n> More'),
      bare: read('> [!tip]\n> Only a body'),
      emoji: read('> 🔥 Hot take'),
      bulb: read('> 💡 An idea'),
      quote: read('> Just a quote'),
      code: read('`[[Page]] ==no==`\n\n```\n![[pic.png]]\n```'),
      // The assistant's reading: none of the above, and a link by title as before.
      assistant: fromMarkdown('> 💡 An idea\n\n==not marked== ![[Page]] ![alt](pic.png)', (title: string) => (title === 'Page' ? 'p1' : null)),
    };
  });
  const t = (text: string, ...marks: string[]) => (marks.length ? { type: 'text', text, marks: marks.map((type) => ({ type })) } : { type: 'text', text });
  const p = (...content: any[]) => (content.length ? { type: 'paragraph', content } : { type: 'paragraph' });
  const pageLink = (id: string) => ({ type: 'mention', attrs: { id, kind: 'page' } });
  const img = (alt = '') => ({ type: 'image', attrs: { src: 'S', alt } });

  expect(out.highlight).toEqual([p(t('a '), t('very ', 'highlight'), t('bold', 'highlight', 'bold'), t(' point', 'highlight'), t(' and 1 == 1 == 1'))]);
  expect(out.escaped.flatMap((b: any) => b.content).map((n: any) => n.type), 'an escaped link or dollar is only text').toEqual(expect.arrayContaining(['text']));
  expect(JSON.stringify(out.escaped)).not.toContain('mention');
  expect(JSON.stringify(out.escaped)).not.toContain('inlineMath');
  expect(out.escaped.map((b: any) => b.content.map((n: any) => n.text).join('')).join('')).toBe('[[Page]] costs $5-$10');
  expect(out.inTable[0].content[1].content[0].content).toEqual([p(pageLink('p1'))]);
  expect(out.picture).toEqual([p(t('Before')), img(), p(t('after')), img('a cell')]);
  expect(out.inList).toEqual([
    {
      type: 'bulletList',
      content: [
        { type: 'listItem', content: [p(t('see')), img()] },
        { type: 'listItem', content: [p(), { type: 'fileBlock', attrs: { id: 'f1' } }] },
      ],
    },
  ]);
  expect(out.inHeading).toEqual([{ type: 'heading', attrs: { level: 2 }, content: [t('Title')] }, img()]);
  expect(out.missing).toEqual([p(t('![[gone.png]] and '), t('words'), t(' and '), t('a link'))]);
  expect(out.link).toEqual([p(pageLink('p2'), t(' and '), { type: 'text', text: 'web', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] })]);
  expect(out.callout).toEqual([{ type: 'callout', content: [p(t('Title here', 'bold')), p(t('Body '), t('text', 'bold')), p(t('More'))] }]);
  expect(out.bare).toEqual([{ type: 'callout', content: [p(t('Only a body'))] }]);
  expect(out.emoji).toEqual([{ type: 'callout', attrs: { icon: '🔥' }, content: [p(t('Hot take'))] }]);
  expect(out.bulb).toEqual([{ type: 'callout', content: [p(t('An idea'))] }]);
  expect(out.quote).toEqual([{ type: 'blockquote', content: [p(t('Just a quote'))] }]);
  expect(out.code).toEqual([p(t('[[Page]] ==no==', 'code')), { type: 'codeBlock', attrs: { language: null }, content: [t('![[pic.png]]')] }]);
  expect(out.assistant).toEqual([{ type: 'blockquote', content: [p(t('💡 An idea'))] }, p(t('==not marked== !'), pageLink('p1'), t(' '), t('alt'))]);
});
