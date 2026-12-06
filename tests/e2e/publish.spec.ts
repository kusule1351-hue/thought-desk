// Share to web: publishing a page from its menu, updating, unpublishing, and the
// plan's limit on how many pages (and forms) are on the web. The relay's /publish,
// /forms and /billing/plan routes are a small fake answering at the app's own
// address (no cross-origin errors), signed in as Ana.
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
  /** The plan the fake server counts by, and how many pages (and forms) it allows. */
  plan: 'free' | 'pro';
  limit: number;
  /** Pro can be bought (the billing route's `on`). */
  sold: boolean;
  /** Forms already on the web, as the fake /forms lists them. */
  forms: number;
}

const newRelay = (): Relay => ({ entries: {}, puts: [], deletes: [], gets: 0, refuse: null, plan: 'free', limit: 2, sold: false, forms: 0 });

/** Other pages already on the web, to fill the plan. */
function publishedAlready(relay: Relay, n: number) {
  for (let i = 0; i < n; i++) {
    const page = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
    relay.entries[page] = { page, id: `otherpage${String(i).padStart(11, '0')}`, url: `https://pages.example.org/otherpage${String(i).padStart(11, '0')}`, title: `Other ${i}`, publishedAt: 1, updatedAt: 1, bytes: 900 };
  }
}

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
      return json({ pages: Object.values(relay.entries), plan: relay.plan, limits: { pages: relay.limit, bytes: 10485760, pro: 20 } });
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
  // The forms already on the web (only listed: no test here shares one through the fake).
  await page.route('**/__pub/forms**', (route) => {
    const forms = Array.from({ length: relay.forms }, (_, i) => ({ view: `other-view-${i}`, id: `otherform${String(i).padStart(11, '0')}`, url: `https://pages.example.org/f/otherform${String(i).padStart(11, '0')}`, database: `other-db-${i}`, title: `Other form ${i}`, open: true, digest: '', createdAt: 1, updatedAt: 1, waiting: 0 }));
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ forms, plan: relay.plan, limits: { forms: relay.limit, waiting: 1000, pro: 20 } }) });
  });
  // The plan as the billing routes say it: whether Pro is sold here.
  await page.route('**/__pub/billing/plan**', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ on: relay.sold, plan: relay.plan, yearly: false, terms: '2026-11-27' }) }));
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

    // The web copy matches the page: Update is a plain button until the page changes.
    await expect(sheet(page).getByText('Up to date')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Update' })).toBeEnabled();
    await expect(sheet(page).getByRole('button', { name: 'Update' })).not.toHaveClass(/primary/);
    await page.keyboard.press('Escape');
    await expect(sheet(page)).toHaveCount(0);
    await page.locator('.scroller .ProseMirror').first().focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(' Revised.');
    await openShare(page);
    await expect(sheet(page).getByText('Changes not published')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Update' })).toHaveClass(/primary/);
    await sheet(page).getByRole('button', { name: 'Update' }).click();
    await expect.poll(() => relay.puts.length).toBe(2);
    await expect(sheet(page).getByText('Up to date')).toBeVisible();
    await expect(sheet(page).getByRole('button', { name: 'Update' })).not.toHaveClass(/primary/);

    await sheet(page).getByRole('button', { name: 'Unpublish', exact: true }).click();
    await page.getByRole('alertdialog').or(page.getByRole('dialog', { name: 'Unpublish this page?' })).getByRole('button', { name: 'Unpublish' }).click();
    await expect(sheet(page).getByRole('button', { name: 'Publish', exact: true })).toBeVisible();
    expect(relay.deletes).toHaveLength(1);
  });

  test('too many pages says so, as the plan’s limit and not as a failure', async ({ page, errors }) => {
    const relay = newRelay();
    // The list said there was room; the server, counting a page published from another computer meanwhile, says there isn't.
    relay.refuse = { status: 403, body: { error: 'publish_limit', limit: 2, used: 2, plan: 'free' } };
    await setup(page, relay);
    await open(page);
    await openShare(page);
    await sheet(page).getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(sheet(page).getByRole('status')).toHaveText('The free plan includes 2 published pages. Unpublish one to publish this page.');
    await expect(sheet(page).getByRole('alert')).toHaveCount(0);
    // Nothing is sold on this server: no Upgrade, and Publish can't be pressed again.
    await expect(sheet(page).getByRole('button', { name: 'Upgrade to Pro' })).toHaveCount(0);
    await expect(sheet(page).getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
    expect(relay.puts).toHaveLength(0);
    // The browser logs every refused request; this one was meant.
    errors.splice(0, errors.length, ...errors.filter((e) => !e.includes('403')));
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

test.describe('the plan’s limit', () => {
  test('one page left on the free plan: a quiet count, and Publish as before', async ({ page }) => {
    const relay = newRelay();
    publishedAlready(relay, 1);
    await setup(page, relay);
    await open(page);
    await openShare(page);
    await expect(sheet(page).getByText('1 of 2 pages published')).toBeVisible();
    await expect(sheet(page).getByText('Make a web page from this page and get a link to share.', { exact: false })).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(sheet(page).getByLabel('Public link')).toBeVisible();
    // On the web, the count goes: the foot has Unpublish.
    await expect(sheet(page).getByText('2 of 2 pages published')).toHaveCount(0);
    await expect(sheet(page).getByText('1 of 2 pages published')).toHaveCount(0);
  });

  test('at the free plan’s limit: what it includes, and Upgrade to Pro opens the Pro sheet', async ({ page }) => {
    const relay = newRelay();
    relay.sold = true;
    publishedAlready(relay, 2);
    await setup(page, relay);
    await open(page);
    await openShare(page);
    await expect(sheet(page).getByRole('status')).toHaveText('The free plan includes 2 published pages. Unpublish one to publish this page, or upgrade to Pro for up to 20.');
    await expect(sheet(page).getByRole('button', { name: 'Publish', exact: true })).toHaveCount(0);
    // Not an error: nothing red, and the usual lead and notice make way.
    await expect(sheet(page).getByRole('alert')).toHaveCount(0);
    await expect(sheet(page).getByText('This makes a public copy that is not encrypted.', { exact: false })).toHaveCount(0);

    await sheet(page).getByRole('button', { name: 'Upgrade to Pro' }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Thought Desk Pro' })).toBeVisible();
    expect(relay.puts).toHaveLength(0);
  });

  test('after Pro ended with more pages than the free plan has: how many to take down', async ({ page }) => {
    const relay = newRelay();
    relay.sold = true;
    publishedAlready(relay, 5);
    await setup(page, relay);
    await open(page);
    await openShare(page);
    await expect(sheet(page).getByRole('status')).toHaveText('The free plan includes 2 published pages. Unpublish 4 pages to publish this one, or upgrade to Pro for up to 20.');
  });

  test('at Pro’s limit: no Upgrade, Publish waits', async ({ page }) => {
    const relay = newRelay();
    relay.plan = 'pro';
    relay.limit = 20;
    relay.sold = true;
    publishedAlready(relay, 20);
    await setup(page, relay);
    await open(page);
    await openShare(page);
    await expect(sheet(page).getByRole('status')).toHaveText('Pro includes 20 published pages. Unpublish one to publish this page.');
    await expect(sheet(page).getByRole('button', { name: 'Upgrade to Pro' })).toHaveCount(0);
    await expect(sheet(page).getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
  });

  test('a page already on the web can still be updated at the limit', async ({ page }) => {
    const relay = newRelay();
    relay.sold = true;
    publishedAlready(relay, 1);
    await setup(page, relay);
    await open(page);
    await openShare(page);
    await sheet(page).getByRole('button', { name: 'Publish', exact: true }).click();
    await expect(sheet(page).getByLabel('Public link')).toBeVisible();
    await sheet(page).getByRole('button', { name: 'Update' }).click();
    await expect.poll(() => relay.puts.length).toBe(2);
    await expect(sheet(page).getByRole('status')).toHaveCount(0);
    await expect(sheet(page).getByRole('button', { name: 'Upgrade to Pro' })).toHaveCount(0);
  });

  test('a form at the free plan’s limit says so the same way', async ({ page }) => {
    const relay = newRelay();
    relay.sold = true;
    relay.forms = 2;
    await setup(page, relay);
    await open(page);
    await page.locator('.sidebar .create').getByRole('button', { name: 'New database' }).click();
    await page.click('.tile:has-text("Tasks")');
    await page.waitForTimeout(500);
    await page.keyboard.type('Homework');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    await page.click('.add-view');
    await page.getByRole('menuitem', { name: /^Form/ }).click();
    await page.getByRole('button', { name: 'Share to Web…' }).click();
    const forms = page.getByRole('dialog', { name: 'Share form to web' });
    await expect(forms.getByRole('status')).toHaveText('The free plan includes 2 shared forms. Stop sharing one to share this form, or upgrade to Pro for up to 20.');
    await expect(forms.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
    await forms.getByRole('button', { name: 'Upgrade to Pro' }).click();
    await expect(page.getByRole('dialog', { name: 'Thought Desk Pro' })).toBeVisible();
  });

  test('one form left: a quiet count', async ({ page }) => {
    const relay = newRelay();
    relay.forms = 1;
    await setup(page, relay);
    await open(page);
    await page.locator('.sidebar .create').getByRole('button', { name: 'New database' }).click();
    await page.click('.tile:has-text("Tasks")');
    await page.waitForTimeout(500);
    await page.keyboard.type('Homework');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    await page.click('.add-view');
    await page.getByRole('menuitem', { name: /^Form/ }).click();
    await page.getByRole('button', { name: 'Share to Web…' }).click();
    const forms = page.getByRole('dialog', { name: 'Share form to web' });
    await expect(forms.getByText('1 of 2 forms shared')).toBeVisible();
    await expect(forms.getByRole('button', { name: 'Share', exact: true })).toBeEnabled();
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
