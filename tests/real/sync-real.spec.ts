// Two computers syncing one account, for real, on one computer: two debug
// builds of the app (real Rust side: SQLite, encryption, the vault key kept
// with DPAPI, files on disk), each with its own notes folder and app folder,
// through the local test relay (Worker + Durable Object + local R2) with a
// small storage limit. Playwright drives both windows over WebView2's remote
// debugging (ports 9301 and 9302). Only the sign-in is a stand-in: the fake
// cloud's `test.<uuid>` tokens, which the relay takes in test mode, from this
// computer only.
//
// Started by scripts/sync-real.ps1, which sets TD_REAL_ROOT (the scratch
// folder) and TD_REAL_SHOTS (where the screenshots go).
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { EMAIL_CODE, FakeCloud } from '../e2e/fake-cloud';

const ROOT = process.env.TD_REAL_ROOT ?? '';
const SHOTS = process.env.TD_REAL_SHOTS ?? '';
const RELAY = 'http://localhost:8788';
const LONG = { timeout: 60_000 };

test.skip(!ROOT, 'run through scripts/sync-real.ps1');
test.describe.configure({ mode: 'serial' });

interface Win {
  name: 'A' | 'B';
  browser: Browser;
  ctx: BrowserContext;
  page: Page;
  notes: string;
  app: string;
  /** Console errors and uncaught exceptions. */
  errors: string[];
  /** Every answer the relay gave this window: method, path, status. */
  calls: string[];
}

const cloud = new FakeCloud();
const user = cloud.addUser({ email: 'ana@example.com', name: 'Ana Lima', username: 'ana' });
const token = `test.${user.id}`;
let a: Win;
let b: Win;
let key = '';

/** What this run made on A, checked on B. */
const made = {
  before: '',
  shared: '',
  typed: '',
  child: '',
  course: '',
  db: '',
  rows: [] as string[],
  file: { id: '', stored: '', sha: '', size: 0 },
  big: { id: '', stored: '', sha: '', size: 0 },
};

// ------------------------------------------------------------------- windows

async function connect(name: 'A' | 'B', port: number): Promise<Win> {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const ctx = browser.contexts()[0];
  const page = ctx.pages().find((p) => p.url().startsWith('http://localhost:1420')) ?? ctx.pages()[0];
  const win: Win = { name, browser, ctx, page, notes: join(ROOT, name, 'notes'), app: join(ROOT, name, 'app'), errors: [], calls: [] };
  await cloud.attach(ctx);
  cloud.signIn(ctx, user);
  await ctx.addInitScript((relay) => {
    const w = window as unknown as Record<string, unknown>;
    w.__syncBeta = true;
    w.__syncUrl = relay;
    // A first start: past the welcome screen and the storage pop-up, in the light theme.
    // The app may have saved its prefs already, on the start before this script was there.
    const KEY = 'thoughtdesk.prefs.v1';
    let prefs: Record<string, unknown> = {};
    try {
      prefs = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    } catch {}
    if (!prefs.welcomed) {
      prefs = { ...prefs, welcomed: true, syncWelcomed: { guest: true }, theme: 'light' };
      localStorage.setItem(KEY, JSON.stringify(prefs));
    }
  }, RELAY);
  // Both windows act as if focused (only one can have the system's focus), so typing reaches the editor.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  page.on('pageerror', (e) => win.errors.push(`uncaught: ${e.stack ?? e}`));
  page.on('console', (m) => m.type() === 'error' && win.errors.push(`console: ${m.text()}`));
  page.on('response', (res) => {
    if (res.url().startsWith(RELAY + '/sync')) win.calls.push(`${res.request().method()} ${res.url().slice(RELAY.length)} ${res.status()}`);
  });
  await reload(win);
  return win;
}

async function reload(win: Win) {
  await win.page.reload();
  await win.page.locator('.sidebar').waitFor({ timeout: 30_000 });
  await win.page.waitForTimeout(500);
  // The storage pop-up, if it came anyway (it's per account).
  const gotIt = win.page.getByRole('button', { name: 'Got It' });
  if (await gotIt.isVisible().catch(() => false)) await gotIt.click();
}

const invoke = <T>(p: Page, cmd: string, args: object = {}) =>
  p.evaluate(([cmd, args]) => (window as any).__TAURI_INTERNALS__.invoke(cmd, args) as Promise<T>, [cmd, args] as const);

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Saves bytes as a file through the app's own `save_file` (the real Rust command). */
async function saveFile(win: Win, bytes: Buffer, name: string) {
  return win.page.evaluate(
    async ([b64, name]) => {
      const { api } = await import('/src/lib/api.ts');
      const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      return api.saveFile(new Blob([bin]), name);
    },
    [bytes.toString('base64'), name] as const,
  );
}

/** Sync Now, until a cycle that started after the ask has finished (twice). */
async function round(win: Win) {
  await win.page.evaluate(async () => {
    const { loadEngine } = await import('/src/lib/sync/entry.svelte.ts');
    const { syncState } = await import('/src/lib/sync/state.svelte.ts');
    const { engine } = await loadEngine();
    for (let i = 0; i < 2; i++) {
      const before = syncState.lastSynced;
      const started = Date.now();
      engine.syncNow();
      while (syncState.lastSynced === before) {
        if (Date.now() - started > 45_000) throw new Error(`sync did not finish (status: ${syncState.status})`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  });
}

async function settle(times = 1) {
  for (let i = 0; i < times; i++) {
    await round(a);
    await round(b);
    await round(a);
  }
}

const status = (win: Win) => win.page.evaluate(async () => (await import('/src/lib/sync/state.svelte.ts')).syncState.status as string);

async function syncNowNoWait(win: Win) {
  await win.page.evaluate(async () => {
    const { loadEngine } = await import('/src/lib/sync/entry.svelte.ts');
    (await loadEngine()).engine.syncNow();
  });
}

async function mailbox(auth = token) {
  const res = await fetch(`${RELAY}/sync/info`, { headers: { Authorization: `Bearer ${auth}` } });
  expect(res.status).toBe(200);
  return (await res.json()) as { seq: number; used: number; limit: number; wrappedKey: string | null; empty: boolean };
}

const settings = (p: Page) => p.locator('.modal');
const editor = (p: Page) => p.locator('.scroller .ProseMirror');

/** Settings → Account, as the sidebar's sync sign opens it (a shortcut needs the window to have the system's focus). */
async function openAccount(p: Page) {
  if (!(await settings(p).isVisible().catch(() => false))) {
    await p.evaluate(async () => {
      const { ui } = await import('/src/lib/ui.svelte.ts');
      ui.settingsSection = 'account';
      ui.settingsOpen = true;
    });
  }
  await p.getByRole('tablist', { name: 'Settings' }).getByRole('tab').first().click();
}

async function closeSettings(p: Page) {
  if (await settings(p).isVisible().catch(() => false)) await settings(p).getByRole('button', { name: 'Close' }).click();
  await expect(settings(p)).toHaveCount(0);
}

interface Stored {
  id: string;
  title: string;
  content: string;
  text: string;
  parentId: string | null;
  deletedAt: number | null;
}
const stored = (win: Win, id: string) => invoke<Stored>(win.page, 'get_page', { id });
const textOf = (n: any): string => (n.type === 'text' ? n.text : (n.content ?? []).map(textOf).join(''));
const blocksOf = (content: string): string[] => (content ? (JSON.parse(content).content ?? []).map(textOf).filter(Boolean) : []);
const storedBlocks = async (win: Win, id: string) => blocksOf((await stored(win, id)).content);
const shown = (win: Win) =>
  win.page.evaluate(() => {
    const textOf = (n: any): string => (n.type === 'text' ? n.text : (n.content ?? []).map(textOf).join(''));
    return ((window as any).__editor.getJSON().content ?? []).map(textOf).filter(Boolean) as string[];
  });

const doc = (paras: string[]) => JSON.stringify({ type: 'doc', content: paras.map((text) => ({ type: 'paragraph', content: [{ type: 'text', text }] })) });

/** A page made through the real commands, with a body. */
async function makePage(win: Win, title: string, paras: string[], parentId: string | null = null) {
  const meta = await invoke<{ id: string }>(win.page, 'create_page', { parentId, index: null, title, icon: '' });
  await invoke(win.page, 'update_page', { id: meta.id, patch: { content: doc(paras), text: paras.join('\n') } });
  return meta.id;
}

async function openPage(win: Win, title: string) {
  const p = win.page;
  await p.locator('.sidebar').getByText(title, { exact: true }).first().click();
  await expect(editor(p)).toBeVisible();
  await expect
    .poll(() => p.evaluate(() => (window as any).__editor?.extensionManager.extensions.some((e: { name: string }) => e.name === 'collaboration')), LONG)
    .toBe(true);
}

async function typeAfter(p: Page, text: string, typed: string) {
  await editor(p).locator('p', { hasText: text }).first().click();
  await p.keyboard.press('End');
  await p.keyboard.type(typed, { delay: 15 });
}

async function setTheme(win: Win, theme: 'light' | 'dark') {
  await win.page.evaluate(async (theme) => {
    const { prefs } = await import('/src/lib/prefs.svelte.ts');
    prefs.theme = theme;
  }, theme);
  await expect.poll(() => win.page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
  await win.page.waitForTimeout(400);
}

async function shoot(win: Win, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  const glyph = win.page.locator('[data-sync-glyph]');
  await expect(glyph).toBeVisible();
  await win.page.mouse.move(700, 500); // no hover on the glyph
  await win.page.waitForTimeout(300);
  const g = (await glyph.boundingBox())!;
  const pad = 12;
  await win.page.screenshot({ path: join(SHOTS, `glyph-${name}.png`), clip: { x: g.x - pad, y: g.y - pad, width: g.width + 2 * pad, height: g.height + 2 * pad } });
  // The status lives in the main pane's nav row, under the tabs.
  const pane = (await win.page.locator('.main-pane').boundingBox())!;
  await win.page.screenshot({ path: join(SHOTS, `nav-row-${name}.png`), clip: { x: pane.x, y: pane.y, width: Math.min(560, pane.width), height: 96 } });
}

const fileOnDisk = (win: Win, stored: string) => join(win.notes, 'files', stored);
const diskSha = (win: Win, stored: string) => (existsSync(fileOnDisk(win, stored)) ? sha256(readFileSync(fileOnDisk(win, stored))) : null);

// =================================================================== the run

test.beforeAll(async () => {
  a = await connect('A', 9301);
  b = await connect('B', 9302);
});

test.afterAll(async () => {
  for (const win of [a, b]) {
    if (!win) continue;
    // Network failures are expected where a test goes offline or fills the storage.
    // And the Quick Capture shortcut is the system's, so only one of two copies on one computer gets it.
    const left = win.errors.filter((e) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED|That shortcut is already used by another app/.test(e));
    console.log(`${win.name}: relay calls ${win.calls.length}; console errors (not network): ${JSON.stringify(left)}`);
    await win.browser.close(); // disconnects; the app keeps running until the script stops it
  }
});

test('1. A turns sync on, makes notes, a course, a database and a file, and pushes them', async () => {
  // Two computers, apart: their own install ids and folders.
  const idA = readFileSync(join(a.app, 'install-id'), 'utf8').trim();
  const idB = readFileSync(join(b.app, 'install-id'), 'utf8').trim();
  expect(idA).not.toBe(idB);

  made.before = await makePage(a, 'Real Sync Before', ['Written before sync was turned on.']);
  await reload(a);

  await openAccount(a.page);
  await a.page.getByRole('button', { name: 'Turn On Sync' }).click();
  key = (await a.page.getByLabel('Recovery key', { exact: true }).innerText()).trim();
  expect(key).toMatch(/^[A-Z0-9]{5}(-[A-Z0-9]{5}){5}$/);
  await a.page.getByRole('checkbox', { name: 'I saved my recovery key' }).check();
  await a.page.getByRole('button', { name: 'Continue' }).click();
  await expect(a.page.getByText('Up to date')).toBeVisible(LONG);
  await closeSettings(a.page);

  made.shared = await makePage(a, 'Real Sync Shared', ['Shared line one.', 'Shared line two.']);
  made.child = await makePage(a, 'Real Sync Child', ['A page inside another.'], made.shared);
  made.typed = await makePage(a, 'Real Sync Typed', ['Start.']);
  const course = await a.page.evaluate(async () => (await import('/src/lib/api.ts')).api.createCourse('Real Sync 101', 'blue'));
  made.course = course.id;
  const db = await a.page.evaluate(async () => {
    const { api } = await import('/src/lib/api.ts');
    const { TEMPLATES } = await import('/src/lib/db/templates.ts');
    const { keysBetween } = await import('/src/lib/db/order.ts');
    const tpl = TEMPLATES[0];
    const [k1, k2] = keysBetween(null, null, 2);
    return api.createDatabase(null, 'Real Sync Reading', tpl.icon, {
      properties: tpl.properties,
      views: tpl.views,
      rows: [
        { title: 'First row', sortKey: k1, cells: { notes: 'Row one notes' } },
        { title: 'Second row', sortKey: k2, cells: { notes: 'Row two notes' } },
      ],
    });
  });
  made.db = db.page.id;
  made.rows = db.rows.map((r: { page: { id: string } }) => r.page.id);
  expect(made.rows).toHaveLength(2);

  const bytes = randomBytes(300 * 1024);
  const file = await saveFile(a, bytes, 'real-sync-sample.bin');
  made.file = { id: file.id, stored: file.stored, sha: sha256(bytes), size: bytes.length };
  expect(diskSha(a, file.stored), 'the bytes on A\'s disk').toBe(made.file.sha);

  // Typed in the real editor, in a page made above.
  await reload(a);
  await openPage(a, 'Real Sync Typed');
  await typeAfter(a.page, 'Start.', ' Typed in the real editor.');
  await expect.poll(() => storedBlocks(a, made.typed), LONG).toEqual(['Start. Typed in the real editor.']);

  await round(a);
  await round(a);
  const box = await mailbox();
  console.log(`after A's push: seq ${box.seq}, used ${box.used} bytes of ${box.limit}`);
  expect(box.wrappedKey).not.toBeNull();
  expect(box.used, 'the file went up (as encrypted blobs, in R2)').toBeGreaterThan(300 * 1024);
  expect(a.calls.some((c) => /^PUT \/sync\/blob\/[0-9a-f]{32} 20\d$/.test(c)), 'a blob was uploaded').toBe(true);
  expect(await status(a)).toBe('idle');
});

test('2. B joins with the recovery key and gets the notes, records and file bytes', async () => {
  await openAccount(b.page);
  await b.page.getByRole('button', { name: 'Turn On Sync' }).click();
  await expect(b.page.getByText('Sync is already set up for this account. Enter the recovery key you saved then.')).toBeVisible(LONG);
  // A wrong key first: refused, nothing turned on.
  await b.page.getByRole('textbox', { name: 'Recovery key' }).fill('AAAAA-AAAAA-AAAAA-AAAAA-AAAAA-AAAAA');
  await b.page.getByRole('button', { name: 'Continue' }).click();
  await expect(b.page.getByRole('alert')).toHaveText("That recovery key doesn't open your synced notes. Check it and try again.");
  await b.page.getByRole('textbox', { name: 'Recovery key' }).fill(key.toLowerCase().replaceAll('-', ' '));
  await b.page.getByRole('button', { name: 'Continue' }).click();
  await expect(b.page.getByText('Up to date')).toBeVisible(LONG);
  await closeSettings(b.page);

  // Files come in the files step; a few rounds.
  await expect
    .poll(
      async () => {
        await round(b);
        return diskSha(b, made.file.stored);
      },
      { timeout: 120_000, intervals: [500] },
    )
    .toBe(made.file.sha);

  for (const id of [made.before, made.shared, made.child, made.typed]) {
    const [pa, pb] = [await stored(a, id), await stored(b, id)];
    expect(pb.title).toBe(pa.title);
    expect(blocksOf(pb.content)).toEqual(blocksOf(pa.content));
    expect(pb.parentId).toBe(pa.parentId);
  }
  expect(await storedBlocks(b, made.typed)).toEqual(['Start. Typed in the real editor.']);
  expect((await stored(b, made.child)).parentId).toBe(made.shared);

  const courses = await invoke<{ id: string; name: string; color: string }[]>(b.page, 'list_courses');
  expect(courses.find((c) => c.id === made.course)).toMatchObject({ name: 'Real Sync 101', color: 'blue' });
  const dbs = await invoke<{ id: string; properties: unknown[] }[]>(b.page, 'list_databases');
  expect(dbs.map((d) => d.id)).toContain(made.db);
  const rows = await invoke<{ id: string; cells: Record<string, unknown> }[]>(b.page, 'list_rows', { dbIds: [made.db] });
  expect(rows.map((r) => r.id).sort()).toEqual([...made.rows].sort());
  expect(rows.map((r) => r.cells.notes).sort()).toEqual(['Row one notes', 'Row two notes']);
  const files = await invoke<{ id: string; stored: string; size: number; name: string }[]>(b.page, 'list_files');
  expect(files.find((f) => f.id === made.file.id)).toMatchObject({ stored: made.file.stored, size: made.file.size, name: 'real-sync-sample.bin' });

  // B keeps its own vault key, encrypted for this Windows account (DPAPI), in its own app folder.
  const secretsA = readdirSync(join(a.app, 'secrets'));
  const secretsB = readdirSync(join(b.app, 'secrets'));
  console.log(`secrets: A ${JSON.stringify(secretsA)}, B ${JSON.stringify(secretsB)}`);
  const vaultFile = secretsB.find((f) => f.endsWith('.bin'));
  expect(vaultFile, 'B has a vault key file').toBeTruthy();
  expect(secretsA).toContain(vaultFile);
  const [sealedA, sealedB] = [readFileSync(join(a.app, 'secrets', vaultFile!)), readFileSync(join(b.app, 'secrets', vaultFile!))];
  expect(sealedB.equals(sealedA), 'each computer sealed its own copy').toBe(false);
  console.log(
    `file ${made.file.size} bytes, sha256 made ${made.file.sha}, A disk ${diskSha(a, made.file.stored)}, B disk ${diskSha(b, made.file.stored)}\n` +
      `on B: 4 pages match A, course ${JSON.stringify(courses.find((c) => c.id === made.course)?.name)}, database rows ${rows.length} ${JSON.stringify(rows.map((r) => r.cells.notes))}\n` +
      `sealed vault key: A ${sealedA.length} bytes sha256 ${sha256(sealedA).slice(0, 16)}…, B ${sealedB.length} bytes sha256 ${sha256(sealedB).slice(0, 16)}…`,
  );
  const keyHex = (await invoke<string>(b.page, 'sync_vault_proof')) ?? '';
  expect(keyHex.length).toBeGreaterThan(0);
  expect(await invoke<string>(a.page, 'sync_vault_proof')).toBe(keyHex);
  expect(await status(b)).toBe('idle');
});

test('3. both edit the same note offline, and after reconnecting both have both edits', async () => {
  await reload(a);
  await reload(b);
  await openPage(a, 'Real Sync Shared');
  await openPage(b, 'Real Sync Shared');

  await a.ctx.setOffline(true);
  await b.ctx.setOffline(true);
  await typeAfter(a.page, 'Shared line one.', ' A was here offline.');
  await typeAfter(b.page, 'Shared line one.', ' B was here offline.');
  await expect.poll(() => storedBlocks(a, made.shared), LONG).toEqual(['Shared line one. A was here offline.', 'Shared line two.']);
  await expect.poll(() => storedBlocks(b, made.shared), LONG).toEqual(['Shared line one. B was here offline.', 'Shared line two.']);
  await syncNowNoWait(a);
  await expect.poll(() => status(a), LONG).toBe('offline');
  await expect(a.page.locator('[data-sync-glyph="clock"]')).toBeVisible();
  await shoot(a, 'offline-light');

  await a.ctx.setOffline(false);
  await b.ctx.setOffline(false);
  await expect
    .poll(
      async () => {
        await settle();
        const [sa, sb] = [await storedBlocks(a, made.shared), await storedBlocks(b, made.shared)];
        return JSON.stringify(sa) === JSON.stringify(sb) ? sa : ['differ', ...sa, '|', ...sb];
      },
      { timeout: 120_000, intervals: [500] },
    )
    .toHaveLength(2);
  const final = await storedBlocks(a, made.shared);
  console.log(`converged: ${JSON.stringify(final)}`);
  expect(final[0]).toContain('A was here offline.');
  expect(final[0]).toContain('B was here offline.');
  expect(final[1]).toBe('Shared line two.');
  expect(await storedBlocks(b, made.shared)).toEqual(final);
  await expect.poll(() => shown(a), LONG).toEqual(final);
  await expect.poll(() => shown(b), LONG).toEqual(final);
  expect(await status(a)).toBe('idle');
  expect(await status(b)).toBe('idle');
});

test('4. a full account: status says so and nothing is lost; then Start Over deletes the synced copy', async () => {
  // ----- full: a file bigger than what is left of the 8 MB limit.
  const before = await mailbox();
  const bytes = randomBytes(9 * 1024 * 1024);
  const big = await saveFile(a, bytes, 'real-sync-too-big.bin');
  made.big = { id: big.id, stored: big.stored, sha: sha256(bytes), size: bytes.length };
  await syncNowNoWait(a);
  await expect.poll(() => status(a), { timeout: 90_000 }).toBe('full');
  console.log(`full: relay answers ${JSON.stringify(a.calls.filter((c) => / 413$/.test(c)))}`);
  expect(a.calls.some((c) => / 413$/.test(c)), 'the relay said 413').toBe(true);
  const box = await mailbox();
  expect(box.used).toBeLessThanOrEqual(box.limit);
  // The file's record (its name and size, a few hundred bytes) goes; none of its 9 MB does.
  console.log(`used before the big file ${before.used}, after ${box.used}`);
  expect(box.used - before.used, 'none of the big file\'s bytes were kept').toBeLessThan(64 * 1024);

  // B gets the record but there are no bytes to fetch: it keeps going and doesn't make a broken file.
  await round(b);
  await round(b);
  console.log(`B with a file whose bytes never came: status ${await status(b)}, on disk ${existsSync(fileOnDisk(b, made.big.stored))}`);
  expect(['idle', 'syncing']).toContain(await status(b));
  expect(existsSync(fileOnDisk(b, made.big.stored))).toBe(false);

  // Still writing while full: kept here.
  await closeSettings(a.page);
  await typeAfter(a.page, 'Shared line two.', ' Typed while full.');
  await expect.poll(async () => (await storedBlocks(a, made.shared))[1], LONG).toBe('Shared line two. Typed while full.');
  await syncNowNoWait(a);
  await expect.poll(() => status(a), LONG).toBe('full');

  // While the big file can't go: a small one still does and is done with, the big one isn't sent again
  // and again to be refused each time, and what was typed reaches B.
  const smallBytes = randomBytes(100 * 1024);
  const small = await saveFile(a, smallBytes, 'real-sync-small-after.bin');
  const refused = () => a.calls.filter((c) => /^PUT \/sync\/blob\/[0-9a-f]{32} 413$/.test(c)).length;
  const smallGets = () => a.calls.filter((c) => /^GET \/sync\/blob\//.test(c)).length;
  const [refusedBefore, getsBefore] = [refused(), smallGets()];
  for (let i = 0; i < 3; i++) {
    await syncNowNoWait(a);
    await a.page.waitForTimeout(2_000);
  }
  const todo = await invoke<{ upload: { id: string }[] }>(a.page, 'sync_files_todo');
  console.log(
    `3 more cycles while full: ${refused() - refusedBefore} refused uploads of the big file, ${smallGets() - getsBefore} blob downloads by A, ` +
      `still to upload: ${JSON.stringify(todo.upload.map((f) => (f.id === small.id ? 'small' : f.id === made.big.id ? 'big' : f.id)))}`,
  );
  const onB = async <T>(read: () => T | Promise<T>) => {
    await round(b);
    return read();
  };
  await expect.poll(() => onB(() => diskSha(b, small.stored)), { timeout: 60_000, intervals: [500] }).toBe(sha256(smallBytes));
  await expect.poll(() => onB(async () => (await storedBlocks(b, made.shared))[1]), LONG).toBe('Shared line two. Typed while full.');
  console.log(`small file while full: sha256 ${sha256(smallBytes)}, on B ${diskSha(b, small.stored)}`);
  expect(refused() - refusedBefore, 'the big file is not sent again while there is no more room').toBe(0);
  expect(todo.upload.map((f) => f.id), 'the small file is done with').not.toContain(small.id);
  expect(await status(a)).toBe('full');

  await expect(a.page.locator('[data-sync-glyph="full"]')).toBeVisible(LONG);
  await setTheme(a, 'light');
  await shoot(a, 'light');
  await setTheme(a, 'dark');
  await shoot(a, 'dark');
  await setTheme(a, 'light');
  await openAccount(a.page);
  await expect(a.page.getByText('Sync storage is full', { exact: true })).toBeVisible();
  await a.page.screenshot({ path: join(SHOTS, 'settings-full-light.png') });
  await closeSettings(a.page);

  // Nothing lost on A: both files' bytes, and every page.
  expect(diskSha(a, made.file.stored)).toBe(made.file.sha);
  expect(diskSha(a, made.big.stored)).toBe(made.big.sha);
  for (const id of [made.before, made.child, made.typed]) expect((await stored(a, id)).deletedAt).toBeNull();

  // ----- Start Over without the recovery key. A sign-in from a while ago may not.
  const stale = await fetch(`${RELAY}/sync/account?anyway=1`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}.stale` } });
  expect(stale.status).toBe(403);
  expect(await stale.json()).toEqual({ verify: true });
  expect((await mailbox()).wrappedKey, 'still there').not.toBeNull();

  // B: off, then on again, where there is no key to type: Delete and Start Over, with the emailed code.
  await openAccount(b.page);
  await settings(b.page).getByRole('button', { name: 'Turn Off Sync' }).click();
  await b.page.getByRole('alertdialog').getByRole('button', { name: 'Turn Off Sync' }).click();
  await expect(b.page.getByRole('button', { name: 'Turn On Sync' })).toBeVisible(LONG);
  await b.page.getByRole('button', { name: 'Turn On Sync' }).click();
  await expect(b.page.getByText('Lost your recovery key, and no computer still syncs?', { exact: false })).toBeVisible(LONG);
  const ask = b.page.getByRole('alertdialog');
  await b.page.getByRole('button', { name: 'Delete and Start Over…' }).click();
  await ask.getByRole('button', { name: 'Delete and Start Over', exact: true }).click();
  // The question fades out while the box for the code comes in: the one with the box.
  const codeBox = ask.filter({ has: b.page.getByRole('textbox') });
  await codeBox.getByRole('textbox').fill(EMAIL_CODE);
  await expect(ask).toHaveCount(1);
  const deleted = b.page.waitForResponse((r) => r.url() === `${RELAY}/sync/account?anyway=1` && r.request().method() === 'DELETE');
  await codeBox.getByRole('button', { name: 'Delete and Start Over', exact: true }).click();
  const res = await deleted;
  expect(res.status(), 'a fresh sign-in may').toBe(204);
  await expect(b.page.getByText('Save your recovery key')).toBeVisible(LONG);
  const gone = await mailbox();
  console.log(`after Start Over: ${JSON.stringify(gone)}`);
  expect(gone).toMatchObject({ used: 0, wrappedKey: null, empty: true });

  // B makes the new copy; A finds its copy gone, with its notes all still here.
  const newKey = (await b.page.getByLabel('Recovery key', { exact: true }).innerText()).trim();
  expect(newKey).not.toBe(key);
  await b.page.getByRole('checkbox', { name: 'I saved my recovery key' }).check();
  await b.page.getByRole('button', { name: 'Continue' }).click();
  await expect(b.page.getByText('Up to date')).toBeVisible(LONG);
  await closeSettings(b.page);
  const fresh = await mailbox();
  console.log(`B's new copy: seq ${fresh.seq}, used ${fresh.used}`);
  expect(fresh.wrappedKey).not.toBeNull();
  await syncNowNoWait(a);
  await expect.poll(() => status(a), LONG).toBe('copy-gone');
  expect(await storedBlocks(a, made.shared)).toEqual([expect.stringContaining('A was here offline.'), 'Shared line two. Typed while full.']);
  expect(diskSha(a, made.big.stored)).toBe(made.big.sha);
});
