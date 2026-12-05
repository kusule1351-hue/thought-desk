// Share to web: publishing a page from its menu, updating, unpublishing, and the
// error for too many pages. The relay's /publish routes are a small fake answering
// at the app's own address (no cross-origin errors), signed in as Ana.
import type { Page } from '@playwright/test';
import { test, expect, open } from './fixtures';
import { FakeCloud } from './fake-cloud';
import { RELAY_URL } from './relay';

interface Entry {
  page: string;
  id: string;
  url: string;
  title: string;
  publishedAt: number;
  updatedAt: number;
  bytes: number;
}

interface Relay {
  entries: Record<string, Entry>;
  /** Every PUT's form: the page JSON and the names of the files. */
  puts: { page: { title: string; doc: { type: string }; titles?: Record<string, string> }; files: string[] }[];
  deletes: string[];
  gets: number;
  /** Answer the next PUT with this status and body. */
  refuse: { status: number; body: unknown } | null;
}

const newRelay = (): Relay => ({ entries: {}, puts: [], deletes: [], gets: 0, refuse: null });

/** Multipart fields from a request body: the `page` text and each file's name. */
function parseForm(body: Buffer, type: string) {
  const boundary = /boundary=(.+)$/.exec(type)![1];
  const parts = body.toString('latin1').split(`--${boundary}`).slice(1, -1);
  let pageText = '';
  const files: string[] = [];
  for (const part of parts) {
    const [head, ...rest] = part.split('\r\n\r\n');
    const text = rest.join('\r\n\r\n').replace(/\r\n$/, '');
    if (/name="page"/.test(head)) pageText = Buffer.from(text, 'latin1').toString('utf8');
    const file = /name="file"; filename="([^"]+)"/.exec(head);
    if (file) files.push(file[1]);
  }
  return { page: JSON.parse(pageText), files };
}

async function setup(page: Page, relay: Relay) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const cloud = new FakeCloud();
  const user = cloud.addUser({ email: 'ana@example.com', name: 'Ana Lima', username: 'ana' });
  await cloud.attach(page.context(), { email: 'ana@example.com', name: 'Ana Lima' });
  cloud.signIn(page.context(), user);
  await page.route('**/__pub/publish**', async (route) => {
    const request = route.request();
    const id = new URL(request.url()).pathname.split('/')[3];
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'GET') {
      relay.gets++;
      return json({ pages: Object.values(relay.entries), limits: { pages: 20, bytes: 10485760 } });
    }
    if (request.method() === 'DELETE') {
      relay.deletes.push(id);
      delete relay.entries[id];
      return route.fulfill({ status: 204 });
    }
    if (relay.refuse) {
      const { status, body } = relay.refuse;
      relay.refuse = null;
      return json(body, status);
    }
    const sent = parseForm(request.postDataBuffer()!, request.headers()['content-type']);
    relay.puts.push(sent);
    const now = Date.now();
    const old = relay.entries[id];
    relay.entries[id] = { page: id, id: 'abcdefghij0123456789', url: 'https://pages.example.org/abcdefghij0123456789', title: sent.page.title, publishedAt: old?.publishedAt ?? now, updatedAt: now, bytes: 1200 };
    return json(relay.entries[id]);
  });
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__publishBeta = true;
    w.__assistantUrl = location.origin + '/__pub';
  });
}

async function openShare(page: Page) {
  await page.locator('.sidebar').getByText('Study plan', { exact: true }).click();
  await page.locator('.main-pane .pane-nav [data-tip="More"]').click();
  await page.getByRole('menuitem', { name: 'Share to Web…' }).click();
}

const sheet = (page: Page) => page.getByRole('dialog', { name: 'Share to web' });

test.describe('share to web', () => {
  test('publish, update, unpublish', async ({ page }) => {
    const relay = newRelay();
    await setup(page, relay);
    await open(page);
    await openShare(page);
    await expect(sheet(page).getByText('This makes a public copy that is not encrypted. Anyone with the link can read it.')).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(sheet(page).getByLabel('Public link')).toHaveText('https://pages.example.org/abcdefghij0123456789');
    expect(relay.puts).toHaveLength(1);
    expect(relay.puts[0].page.title).toBe('Study plan');
    expect(relay.puts[0].page.doc.type).toBe('doc');

    await sheet(page).getByRole('button', { name: 'Update' }).click();
    await expect.poll(() => relay.puts.length).toBe(2);

    await sheet(page).getByRole('button', { name: 'Unpublish', exact: true }).click();
    await page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Unpublish this page?' })).getByRole('button', { name: 'Unpublish' }).click();
    await expect(sheet(page).getByRole('button', { name: 'Publish', exact: true })).toBeVisible();
    expect(relay.deletes).toHaveLength(1);
  });

  test('too many pages says so', async ({ page, errors }) => {
    const relay = newRelay();
    relay.refuse = { status: 409, body: { error: 'pages', limit: 20 } };
    await setup(page, relay);
    await open(page);
    await openShare(page);
    await sheet(page).getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(sheet(page).getByRole('alert')).toHaveText('You already have 20 published pages. Unpublish one to publish another.');
    // The browser logs every refused request; this one was meant.
    errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('409')));
  });

  test('with the flag off nothing shows and nothing is asked', async ({ page }) => {
    const relay = newRelay();
    await setup(page, relay);
    await page.addInitScript(() => ((window as unknown as Record<string, unknown>).__publishBeta = false));
    await open(page);
    await page.locator('.sidebar').getByText('Study plan', { exact: true }).click();
    await page.locator('.main-pane .pane-nav [data-tip="More"]').click();
    await expect(page.getByRole('menuitem', { name: 'Invite a Friend…' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Share to Web…' })).toHaveCount(0);
    expect(relay.gets).toBe(0);
  });
});

// The same, through the real relay in test mode (playwright.config.ts starts it): what the app sends
// is what the server takes, and the page it makes is on the web for a browser to read.
test.describe('share to web, through the real relay', () => {
  test('a published page can be read on the web until it is unpublished', async ({ page }) => {
    await setup(page, newRelay());
    await page.addInitScript((url) => ((window as unknown as Record<string, unknown>).__assistantUrl = url), RELAY_URL);
    await open(page);
    await openShare(page);
    // A run that stopped half way may have left the page published: either button makes the copy anew.
    await sheet(page).getByRole('button', { name: /^(Publish|Update)$/ }).click();
    const link = sheet(page).getByLabel('Public link');
    await expect(link).toHaveText(/^http:\/\/pages\.localhost:\d+\/[a-z0-9]{20}$/);
    const url = (await link.textContent())!;

    const reader = await page.context().newPage();
    const shown = await reader.goto(url);
    expect(shown?.status()).toBe(200);
    expect(shown?.headers()['content-security-policy']).toContain("default-src 'none'");
    await expect(reader.locator('h1')).toHaveText('Study plan');
    await expect(reader.locator('ul.tasks li')).toHaveCount(3);
    await expect(reader.locator('ul.tasks li.done')).toHaveText('Review chapters 1–3');
    // The page it mentions is named, not linked.
    await expect(reader.locator('.mention')).toHaveText('Getting started');
    await expect(reader.locator('footer')).toContainText('Made with Thought Desk');

    await sheet(page).getByRole('button', { name: 'Unpublish', exact: true }).click();
    await page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Unpublish this page?' })).getByRole('button', { name: 'Unpublish' }).click();
    await expect(sheet(page).getByRole('button', { name: 'Publish', exact: true })).toBeVisible();
    // A browser that just read the page keeps it for a minute; asked afresh, the server has nothing.
    const gone = await reader.goto(`${url}?again`);
    expect(gone?.status()).toBe(404);
    await reader.close();
  });
});
