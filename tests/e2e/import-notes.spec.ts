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
  // Three places to come from, each with its mark in one colour; none of them "soon".
  for (const name of [/^Obsidian/, /^Notion/, /^Markdown Folder/]) await expect(sheet(page).getByRole('button', { name })).toBeEnabled();
  await expect(sheet(page).getByText('Soon')).toHaveCount(0);
  await expect(sheet(page).locator('img')).toHaveCount(0);
  for (const kind of ['obsidian', 'notion', 'markdown']) await expect(sheet(page).locator(`.mark.${kind} svg`)).toBeVisible();

  await sheet(page).getByRole('button', { name: /Obsidian/ }).click();
  await expect(sheet(page).getByText('Biology vault', { exact: true })).toBeVisible();
  await expect(sheet(page).getByText('Obsidian vault · 5 notes · 3 other files')).toBeVisible();
  await expect(sheet(page).locator('.from .mark.obsidian')).toBeVisible();
  // What won't come in is named, with why.
  const left = sheet(page).getByRole('region', { name: 'What is left out or changed' });
  await expect(left.getByText('1 item left out or changed')).toBeVisible();
  await expect(left.getByRole('listitem')).toHaveText(['Membrane.canvas Boards · A board or drawing from another app: a page can’t show it yet']);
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
    // Long enough to press Stop while the notes are still being read, even on a busy machine.
    (window as any).__importDelay = 4000;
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

// ------------------------------------------------------------------ Notion

/** The pages an import made under its root page (the newest one of that title), by title. */
async function imported(page: Page, root: string) {
  return page.evaluate(async (root) => {
    const { api } = await import('/src/lib/api.ts' as string);
    const metas = (await api.listPages()).filter((p: any) => !p.deletedAt);
    const top = metas.filter((p: any) => p.parentId === null && p.title === root).sort((a: any, b: any) => b.createdAt - a.createdAt)[0];
    if (!top) return null;
    const ids = new Set([top.id]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const p of metas)
        if (p.parentId && ids.has(p.parentId) && !ids.has(p.id)) {
          ids.add(p.id);
          grew = true;
        }
    }
    const inside = metas.filter((p: any) => ids.has(p.id));
    const bodies = new Map<string, string>((await api.pageContents(inside.map((p: any) => p.id))).map((p: any) => [p.id, p.content]));
    const out: Record<string, any> = {};
    for (const p of inside) out[p.title] = { ...p, doc: bodies.get(p.id)?.startsWith('{') ? JSON.parse(bodies.get(p.id)!) : null };
    return out;
  }, root);
}

const ID = /[0-9a-f]{32}/i;

test('a Notion export in its zip arrives without the ids, its links, pictures, callouts and database intact', async ({ page }) => {
  await open(page);
  await openImport(page);
  await sheet(page).getByRole('button', { name: /^Notion/ }).click();
  // Told apart from a vault by what it is: the Notion mark and words.
  await expect(sheet(page).getByText('Notion', { exact: true })).toBeVisible();
  await expect(sheet(page).getByText('Notion export · 7 notes · 1 database · 1 other file')).toBeVisible();
  await expect(sheet(page).locator('.from .mark.notion')).toBeVisible();
  await expect(sheet(page).getByText(/databases become databases/)).toBeVisible();
  await expect(sheet(page).getByRole('region', { name: 'What is left out or changed' })).toHaveCount(0);
  await sheet(page).getByRole('button', { name: 'Import 7 Notes' }).click();
  await expect(sheet(page)).toBeHidden();
  await expect(page.locator('.toast', { hasText: 'Imported 7 notes from Notion' })).toBeVisible();
  // The export unpacked for it is gone with the sheet.
  await expect.poll(() => page.evaluate(() => (window as any).__importUnpacked)).toBe(false);

  const all = (await imported(page, 'Notion'))!;
  expect(Object.keys(all).filter((title) => ID.test(title)), 'no page keeps an id in its name').toEqual([]);
  expect(Object.keys(all).sort()).toEqual(['Biology 101', 'Campbell Biology', 'Lecture Notes', 'Notes', 'Notes (2)', 'Notion', 'Photosynthesis', 'Reading List', 'The Cell']);
  const root = all['Notion'];
  expect(all['Biology 101'].parentId).toBe(root.id);
  expect(all['Lecture Notes'].parentId, 'a page’s folder holds its subpages').toBe(all['Biology 101'].id);
  expect(all['Photosynthesis'].parentId).toBe(all['Biology 101'].id);
  // Two pages of one name in one place are both kept, told apart.
  expect(all['Notes'].parentId).toBe(root.id);
  expect(all['Notes (2)'].parentId).toBe(root.id);
  expect(words(all['Notes'].doc)).toBe('The first page called Notes.');
  expect(words(all['Notes (2)'].doc)).toBe('The second page called Notes.');

  // The database: made from the fuller CSV, with each row's page as the row's own.
  const db = all['Reading List'];
  expect(db.kind).toBe('database');
  expect(db.parentId).toBe(all['Biology 101'].id);
  expect(all['Campbell Biology'].parentId).toBe(db.id);
  expect(all['The Cell'].parentId).toBe(db.id);
  const columns = await page.evaluate(async (id) => (await import('/src/lib/databases.svelte.ts' as string)).databases.props(id).map((p: any) => p.name), db.id);
  expect(columns).toEqual(['Name', 'Author', 'Status', 'Pages']);
  const row = words(all['Campbell Biology'].doc);
  expect(row, 'a row’s page keeps its own text').toContain('Chapters 3 to 8 first.');
  expect(row, 'and not the lines that are its cells now').not.toContain('Author');
  expect(nodes(all['Campbell Biology'].doc, 'heading'), 'the first heading was the title').toHaveLength(0);

  // Links and pictures written with the ids still find what they meant.
  const linked = (title: string) => nodes(all[title].doc, 'mention').map((m) => m.attrs.id);
  expect(linked('Biology 101')).toEqual([all['Lecture Notes'].id, db.id]);
  expect(linked('Lecture Notes')).toEqual([all['Photosynthesis'].id]);
  expect(linked('Photosynthesis')).toEqual([all['Lecture Notes'].id]);
  const [picture] = nodes(all['Lecture Notes'].doc, 'image');
  expect(picture.attrs.src).toMatch(/^data:image\/svg\+xml/);
  // Notion's callout (<aside>) is a callout, with the lightbulb the editor has of its own.
  const [callout] = nodes(all['Biology 101'].doc, 'callout');
  expect(callout.attrs.icon).toBe(await page.evaluate(async () => (await import('/src/lib/sync/schema.ts' as string)).syncSchema().nodes.callout.create().attrs.icon));
  expect(words(callout)).toBe('Exams are in week 8 and week 15.');
  expect(JSON.stringify(all['Biology 101'].doc)).not.toContain('aside');
});

test('a Notion export split into zips inside its zip comes in whole, and a name that leads out of it is left behind', async ({ page }) => {
  await page.addInitScript(() => {
    const pic = 'data:image/png;base64,iVBORw0KGgo=';
    (window as any).__pickZip = 'C:\\Users\\you\\Downloads\\Export-1a2b3c4d-Part.zip';
    (window as any).__importZip = {
      name: 'Export-1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d',
      entries: {
        'Export-1a2b3c4d-Part-1.zip': {
          'Alpha 11111111111111111111111111111111.md': '# Alpha\n\nOn to [Beta](Beta%2022222222222222222222222222222222.md).',
        },
        'Export-1a2b3c4d-Part-2.zip': {
          'Beta 22222222222222222222222222222222.md': '# Beta\n\n![](Beta%2022222222222222222222222222222222/pic.png)\n\nBack to [Alpha](Alpha%2011111111111111111111111111111111.md).',
          'Beta 22222222222222222222222222222222/pic.png': pic,
          'Beta 22222222222222222222222222222222/Inner 33333333333333333333333333333333.zip': { 'Never 44444444444444444444444444444444.md': '# Never' },
        },
        '../Outside.md': '# Outside',
      },
    };
  });
  await open(page);
  await openImport(page);
  await sheet(page).getByRole('button', { name: /^Notion/ }).click();
  await expect(sheet(page).getByText('Notion export · 2 notes · 2 other files')).toBeVisible();
  const left = sheet(page).getByRole('region', { name: 'What is left out or changed' });
  await expect(left.getByRole('listitem')).toHaveText(['../Outside.md Left in the zip: its name leads outside the export']);
  await sheet(page).getByRole('button', { name: 'Import 2 Notes' }).click();
  await expect(page.locator('.toast', { hasText: 'Imported 2 notes from Notion' })).toBeVisible();
  const all = (await imported(page, 'Notion'))!;
  expect(Object.keys(all).sort()).toEqual(['Alpha', 'Beta', 'Notion']);
  expect(nodes(all['Alpha'].doc, 'mention').map((m) => m.attrs.id)).toEqual([all['Beta'].id]);
  expect(nodes(all['Beta'].doc, 'mention').map((m) => m.attrs.id)).toEqual([all['Alpha'].id]);
  expect(nodes(all['Beta'].doc, 'image')).toHaveLength(1);
  expect(Object.keys(all), 'a zip inside a part is only a file').not.toContain('Never');
});

test('an unzipped Notion export is known by its names; a CSV that can’t be a database, and a missing picture, are listed after', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__pickFolder = 'C:\\Users\\you\\Downloads\\Workspace export';
    (window as any).__importFolder = {
      name: 'Workspace export',
      files: {
        'Projects 0123456789abcdef0123456789abcdef.md':
          '# Projects\n\n![](Projects%200123456789abcdef0123456789abcdef/gone.png)\n\n[Plan](Projects%200123456789abcdef0123456789abcdef/Plan%20fedcba9876543210fedcba9876543210.md)',
        'Projects 0123456789abcdef0123456789abcdef/Plan fedcba9876543210fedcba9876543210.md': '# Plan\n\nStep one.',
        'Projects 0123456789abcdef0123456789abcdef/Plan fedcba9876543210fedcba9876543210/Detail aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.md': '# Detail\n\nDeep.',
        'Notes bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.md': '# Notes\n\nUpper.',
        'notes cccccccccccccccccccccccccccccccc.md': '# notes\n\nLower.',
        'Ideas dddddddddddddddddddddddddddddddd.csv': '',
        'Ideas dddddddddddddddddddddddddddddddd/First idea eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.md': '# First idea\n\nKeep it.',
      },
    };
  });
  await open(page);
  await openImport(page);
  await sheet(page).getByRole('button', { name: 'Choose its folder' }).click();
  await expect(sheet(page).getByText('Workspace export', { exact: true })).toBeVisible();
  await expect(sheet(page).getByText('Notion export · 6 notes · 1 database')).toBeVisible();
  await expect(sheet(page).locator('.from .mark.notion')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Import 6 Notes' }).click();

  // What only the import could find: the sheet stays to say what, and why.
  await expect(sheet(page).getByText('Imported 6 notes from Workspace export')).toBeVisible();
  const left = sheet(page).getByRole('region', { name: 'What is left out or changed' });
  await expect(left.getByRole('listitem')).toHaveText(['Ideas.csv Couldn’t become a database: its rows came in as pages', 'Projects.md Shows “gone.png”, which isn’t in the folder']);
  await sheet(page).getByRole('button', { name: 'Done' }).click();
  await expect(sheet(page)).toBeHidden();

  const all = (await imported(page, 'Workspace export'))!;
  expect(Object.keys(all).sort()).toEqual(['Detail', 'First idea', 'Ideas', 'Notes', 'Plan', 'Projects', 'Workspace export', 'notes (2)']);
  expect(all['Plan'].parentId).toBe(all['Projects'].id);
  expect(all['Detail'].parentId).toBe(all['Plan'].id);
  expect(all['Ideas'].kind, 'not a database: a page that holds its rows').not.toBe('database');
  expect(all['First idea'].parentId).toBe(all['Ideas'].id);
  expect(words(all['notes (2)'].doc)).toBe('Lower.');
  expect(nodes(all['Projects'].doc, 'mention').map((m) => m.attrs.id)).toEqual([all['Plan'].id]);
});

test('a long list of what was left out is short until asked', async ({ page }) => {
  await page.addInitScript(() => {
    const files: Record<string, string> = { 'Note.md': 'One.' };
    for (let i = 1; i <= 8; i++) files[`Boards/Board ${i}.canvas`] = '{}';
    (window as any).__pickFolder = 'C:\\Users\\you\\Boards';
    (window as any).__importFolder = { name: 'Boards', files };
  });
  await open(page);
  await openImport(page);
  await sheet(page).getByRole('button', { name: /^Markdown Folder/ }).click();
  await expect(sheet(page).getByText('Folder of Markdown · 1 note')).toBeVisible();
  await expect(sheet(page).locator('.from .mark.markdown')).toBeVisible();
  const left = sheet(page).getByRole('region', { name: 'What is left out or changed' });
  await expect(left.getByText('8 items left out or changed')).toBeVisible();
  await expect(left.getByRole('listitem')).toHaveCount(5);
  await left.getByRole('button', { name: 'Show 3 More' }).click();
  await expect(left.getByRole('listitem')).toHaveCount(8);
});

test('what Notion calls things, and the way back from them', async ({ page }) => {
  await open(page);
  const out = await page.evaluate(async () => {
    const n = await import('/src/lib/import/notion.ts' as string);
    const list = (paths: string[]) => paths.map((path) => ({ path, size: 1 }));
    const id = (c: string) => c.repeat(32);
    const cleaned = n.clean(
      list([
        `Course ${id('a')}.md`,
        `Course ${id('a')}/Week 1 ${id('b')}.md`,
        `Course ${id('a')}/Week 1 ${id('b')}/diagram.png`,
        `Course ${id('a')}/Week 1 ${id('c')}.md`,
        `Course ${id('a')}/Week 1 ${id('c')}/diagram.png`,
        `Course ${id('a')}/Tasks ${id('d')}.csv`,
        `Course ${id('a')}/Tasks ${id('d')}_all.csv`,
        `Course ${id('a')}/Tasks ${id('d')}/Read ${id('e')}.md`,
        `${id('f')}.md`,
        'Plain.md',
      ]),
    );
    return {
      strip: [n.stripId(`Lecture Notes ${id('1')}`), n.stripId('No id here'), n.stripId(id('2')), n.stripId(`Tasks ${id('3')}_all`)],
      strips: n.stripIds(`A ${id('a')}/B ${id('b')}.md`),
      files: cleaned.files.map((f: any) => f.path),
      real: cleaned.real.get('Course/Week 1 (2).md'),
      suffixes: [...cleaned.suffixes],
      databases: [...cleaned.databases],
      maps: [
        n.mapTarget(cleaned, `Week 1 ${id('c')}/diagram.png`, 'Course/Week 1 (2).md'),
        n.mapTarget(cleaned, `Course ${id('a')}/Tasks ${id('d')}.csv`, 'Course.md'),
        n.mapTarget(cleaned, `../Course ${id('a')}.md`, 'Course/Week 1.md'),
        n.mapTarget(cleaned, `Elsewhere ${id('9')}.md`, 'Course.md'),
      ],
      detect: [
        n.detect(list(['a.md']), { zip: true }),
        n.detect(list(['a.md']), { obsidian: true }),
        n.detect(list([`A ${id('a')}.md`, `B ${id('b')}.md`, 'c.md']), {}),
        n.detect(list([`A ${id('a')}.md`, 'b.md', 'c.md']), {}),
      ],
      aside: n.notionMarkdown('Before\n\n<aside>\n🔥 Hot\nsecond line\n</aside>\n\n<aside>\n<img src="x.png" alt="x" width="40px" /> Plain words\n</aside>'),
      row: n.withoutProperties('# Read\n\nStatus: Done\nDue: May 1\n\nStatus: in the text stays\n', new Set(['status', 'due'])),
      notRow: n.withoutProperties('# Read\n\nAuthor: someone\n', new Set(['status'])),
      names: [n.exportName('Export-5f3c9b2a-7d41-4e8a-9c0b-2d6e8f1a3b5c', 'Notion'), n.exportName(`My Wiki ${id('a')}`, 'Notion'), n.exportName('Export-abc123-Part-1', 'Notion'), n.exportName('School notes', 'Notion')],
    };
  });
  expect(out.strip).toEqual(['Lecture Notes', 'No id here', '2'.repeat(32), 'Tasks']);
  expect(out.strips).toBe('A/B.md');
  expect(out.files).toEqual([
    'Course.md',
    'Course/Tasks.csv',
    'Course/Tasks/Read.md',
    'Course/Week 1 (2).md',
    'Course/Week 1 (2)/diagram.png',
    'Course/Week 1.md',
    'Course/Week 1/diagram.png',
    'Plain.md',
    'f'.repeat(32) + '.md',
  ]);
  expect(out.real).toBe(`Course ${'a'.repeat(32)}/Week 1 ${'c'.repeat(32)}.md`);
  expect(out.suffixes).toEqual([['Course/Week 1 (2).md', { suffix: ' (2)', base: 'Week 1' }]]);
  expect(out.databases).toEqual([['course/tasks', 'Course/Tasks.csv']]);
  expect(out.maps).toEqual([
    { path: 'Course/Week 1 (2)/diagram.png', exact: true },
    { path: 'Course/Tasks.csv', exact: true },
    { path: 'Course.md', exact: true },
    { path: 'Elsewhere.md', exact: false },
  ]);
  expect(out.detect).toEqual(['notion', 'obsidian', 'notion', 'markdown']);
  expect(out.aside).toBe('Before\n\n> 🔥 Hot\n> second line\n\n> 💡 Plain words');
  expect(out.row).toBe('# Read\n\nStatus: in the text stays\n');
  expect(out.notRow).toBe('# Read\n\nAuthor: someone\n');
  expect(out.names).toEqual(['Notion', 'My Wiki', 'Notion', 'School notes']);
});

// ------------------------------------------------------ ways in: welcome, once, Settings

/** The one-time note: a card beside the app, not a dialog in front of it. */
const intro = (page: Page) => page.getByRole('complementary', { name: 'Bring your notes with you' });
/** Long enough for the one-time note to have come, had it been going to. */
const SETTLED = 1600;

/** Saved preferences as someone who used the app before import existed has them, set once (not again on reload). */
async function usedBefore(page: Page, saved: object = { theme: 'light', welcomed: true }) {
  await page.addInitScript((saved) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('thoughtdesk.prefs.v1', JSON.stringify(saved));
  }, saved);
}

async function throughWelcome(page: Page) {
  await page.goto('/?fresh&welcome&importIntro');
  await expect(page.locator('.welcome input')).toBeFocused();
  for (const heading of ['Make it yours', 'Three things', "You're all set."]) {
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: heading })).toBeVisible();
  }
}

test('the welcome screen offers notes from another app, and choosing one goes straight to it', async ({ page }) => {
  await throughWelcome(page);
  const choices = page.getByRole('group', { name: 'Coming from another app?' });
  await expect(choices.getByRole('button')).toHaveText(['Obsidian', 'Notion', 'Markdown']);
  await choices.getByRole('button', { name: 'Notion' }).click();
  // Done with the welcome, and straight to the export chosen.
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(sheet(page).getByText('Notion export · 7 notes · 1 database · 1 other file')).toBeVisible();
  expect(await page.evaluate(async () => (await import('/src/lib/prefs.svelte.ts' as string)).prefs.welcomed)).toBe(true);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await page.waitForTimeout(SETTLED);
  await expect(intro(page), 'someone new never gets the note for people who used the app before').toHaveCount(0);
});

test('finishing the welcome without importing goes on as before, and the one-time note never comes', async ({ page }) => {
  await throughWelcome(page);
  await page.keyboard.press('Enter');
  await expect(page.locator('.welcome')).toHaveCount(0);
  await expect(sheet(page)).toHaveCount(0);
  await page.waitForTimeout(SETTLED);
  await expect(intro(page)).toHaveCount(0);
  // Nor on the next start.
  await page.goto('/?importIntro');
  await page.locator('.sidebar').waitFor();
  await page.waitForTimeout(SETTLED);
  await expect(intro(page)).toHaveCount(0);
});

test('someone who used the app before is told once: its button opens the importer, and it never comes back', async ({ page }) => {
  await usedBefore(page);
  await open(page, '?importIntro');
  await expect(intro(page)).toBeVisible();
  await expect(intro(page).locator('.mark')).toHaveCount(3);
  await intro(page).getByRole('button', { name: 'Import Notes…' }).click();
  await expect(intro(page)).toHaveCount(0);
  await expect(sheet(page)).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await page.reload();
  await page.locator('.sidebar').waitFor();
  await page.waitForTimeout(SETTLED);
  await expect(intro(page)).toHaveCount(0);
});

test('the note holds nothing up: no scrim, focus stays put, and the app works around it', async ({ page }) => {
  await usedBefore(page);
  await open(page, '?importIntro');
  await expect(intro(page)).toBeVisible();
  await expect(page.locator('[aria-modal="true"]')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // It arrives without taking focus, and its marks sit in a 28 × 28 box.
  expect(await intro(page).evaluate((card) => card.contains(document.activeElement))).toBe(false);
  for (const box of await intro(page).locator('.mark').evaluateAll((marks) => marks.map((m) => m.getBoundingClientRect())))
    expect([box.width, box.height]).toEqual([28, 28]);
  // What is behind it still takes clicks and typing, and the note stays until answered.
  const capture = page.getByPlaceholder('Something to do…');
  await capture.click();
  await capture.fill('Read chapter 5');
  await expect(capture).toHaveValue('Read chapter 5');
  // Escape while typing keeps its own meaning: the note is not answered by it.
  await page.keyboard.press('Escape');
  await expect(intro(page)).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('thoughtdesk.prefs.v1') ?? '{}').importIntroduced ?? false)).toBe(false);
  // One click, and it is gone for good.
  await intro(page).getByRole('button', { name: 'Not Now' }).click();
  await expect(intro(page)).toHaveCount(0);
});

test('Not Now closes the note for good, and Settings still opens the importer', async ({ page }) => {
  await usedBefore(page);
  await open(page, '?importIntro');
  await expect(intro(page)).toBeVisible();
  await intro(page).getByRole('button', { name: 'Not Now' }).click();
  await expect(intro(page)).toHaveCount(0);
  await page.reload();
  await page.locator('.sidebar').waitFor();
  await page.waitForTimeout(SETTLED);
  await expect(intro(page)).toHaveCount(0);
  await openImport(page);
  await expect(sheet(page).getByRole('button', { name: /^Notion/ })).toBeVisible();
});

test('Escape closes the note for good too', async ({ page }) => {
  await usedBefore(page);
  await open(page, '?importIntro');
  await expect(intro(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(intro(page)).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('thoughtdesk.prefs.v1') ?? '{}').importIntroduced)).toBe(true);
});

test('the note never comes over the importer, and opening the importer first means it never comes', async ({ page }) => {
  await usedBefore(page);
  await page.goto('/?importIntro');
  // Before the note is due, the importer is opened another way (search, Settings).
  await page.evaluate(async () => ((await import('/src/lib/ui.svelte.ts' as string)).ui.importNotes = true));
  await expect(sheet(page)).toBeVisible();
  await page.waitForTimeout(SETTLED);
  await expect(intro(page)).toHaveCount(0);
  await sheet(page).getByRole('button', { name: 'Close' }).click();
  await page.waitForTimeout(SETTLED);
  await expect(intro(page)).toHaveCount(0);
});

test('Settings names where notes can come from, and its row opens the importer', async ({ page }) => {
  await open(page);
  const storage = page.getByRole('tab', { name: 'Storage' });
  await expect(async () => {
    if (!(await storage.isVisible())) await page.keyboard.press(`${MOD}+Comma`);
    await expect(storage).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await storage.click();
  await expect(page.getByText('From Obsidian, Notion, or a Markdown folder. They arrive under one new page.')).toBeVisible();
  await page.getByRole('button', { name: 'Import…' }).click();
  await expect(sheet(page)).toBeVisible();
});

test('who gets the one-time note, by what was saved before', async ({ page }) => {
  await open(page);
  const from = (saved: object | null) =>
    page.evaluate(async (saved) => {
      // The copy loaded last saves itself a moment after loading: let it, so it can't overwrite what this sets up.
      await new Promise((r) => setTimeout(r, 400));
      if (saved) localStorage.setItem('thoughtdesk.prefs.v1', JSON.stringify(saved));
      else localStorage.removeItem('thoughtdesk.prefs.v1');
      const t = Date.now() - Math.floor(Math.random() * 1e6);
      const { prefs } = await import(`/src/lib/prefs.svelte.ts?t=${t}` as string);
      return { welcomed: prefs.welcomed as boolean, introduced: prefs.importIntroduced as boolean };
    }, saved);
  // Saved before import existed: welcomed, and not yet told.
  expect(await from({ theme: 'light' })).toEqual({ welcomed: true, introduced: false });
  expect(await from({ theme: 'light', welcomed: true })).toEqual({ welcomed: true, introduced: false });
  // A new install: not welcomed yet (the welcome screen offers import, and marks the note handled).
  expect(await from(null)).toEqual({ welcomed: false, introduced: false });
  expect(await from({ welcomed: true, importIntroduced: true })).toEqual({ welcomed: true, introduced: true });
});
