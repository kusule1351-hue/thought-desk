// Share to web (src/publish/publish.ts), in the Workers runtime with a real (local) R2 bucket.
// Run with `npm test`. Sign-in tokens are made like sync.spec.ts makes them.
import { env } from 'cloudflare:workers';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { keepPlan } from '../src/plan';
import { DAILY_WRITES, FREE_PAGES, MAX_BYTES, PRO_PAGES, forgetPublished } from '../src/publish/publish';

const ISSUER = env.CLERK_ISSUERS.split(',')[0];
const ORIGIN = 'http://tauri.localhost';
const RELAY = 'https://relay.test';
const PAGES = 'https://pages.test';
const clerk = await generateKeyPair('RS256');
const bucket = (env as unknown as { PUBLISHED: R2Bucket }).PUBLISHED;

// A server that sells Pro, as sync.spec.ts makes one. Each account's plan is kept beforehand, as Polar's
// notices keep it, so Polar is never asked. Without POLAR_ACCESS_TOKEN (the tests' own env) everyone is free.
const POLAR = 'https://polar.test';
const selling = { ...env, POLAR_ACCESS_TOKEN: 'polar_test', POLAR_API: POLAR, POLAR_PRO_PRODUCTS: 'prod_pro' };
const onPro = (sub: string) => keepPlan(sub, { active_subscriptions: [{ product_id: 'prod_pro', status: 'active', current_period_end: new Date(Date.now() + 30 * 86_400_000).toISOString() }] }, selling as never);
const onFree = (sub: string) => keepPlan(sub, { active_subscriptions: [] }, selling as never);

// Clerk's public keys, as jose fetches them.
beforeAll(async () => {
  const jwk = { ...(await exportJWK(clerk.publicKey)), kid: 'ins_1', alg: 'RS256', use: 'sig' };
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.endsWith('/.well-known/jwks.json')) return Response.json({ keys: [jwk] });
    if (url.startsWith(POLAR)) throw new Error(`Polar asked: ${url}`);
    return real(input, init);
  });
});

const token = (sub: string) =>
  new SignJWT({ sid: 'sess_1', sts: 'active', v: 2, azp: ORIGIN })
    .setProtectedHeader({ alg: 'RS256', kid: 'ins_1' })
    .setSubject(sub)
    .setIssuer(ISSUER)
    .setExpirationTime('1m')
    .setIssuedAt()
    .sign(clerk.privateKey);

let counter = 0;
/** A fresh account, so tests never share a list. */
const account = () => `user_p${++counter}x${Math.random().toString(36).slice(2, 8)}`;
const uuid = () => crypto.randomUUID();

interface Call {
  method?: string;
  body?: BodyInit | null;
  headers?: Record<string, string>;
  /** The account to sign in as; false for no token. */
  as?: string | false;
  /** The Worker's environment, when a test needs publishing closed or off. */
  using?: object;
}

async function api(path: string, { method = 'GET', body, headers = {}, as = false, using = env }: Call = {}) {
  const h = new Headers(headers);
  if (as) h.set('Authorization', `Bearer ${await token(as)}`);
  return worker.fetch(new Request(`${RELAY}${path}`, { method, body, headers: h }), using as never);
}

/** What anyone on the web gets from the pages' address. */
const read = (path: string, init: RequestInit = {}, using: object = env) => worker.fetch(new Request(`${PAGES}${path}`, init), using as never);

const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string, ...marks: unknown[]) => ({ type: 'text', text, ...(marks.length ? { marks } : {}) });
const picture = (name: string) => ({ type: 'image', attrs: { src: `http://tdfile.localhost/${name}`, alt: 'A picture' } });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

interface Page {
  title?: string;
  icon?: string;
  content?: unknown[];
  titles?: Record<string, unknown>;
  files?: Record<string, { bytes: Uint8Array; type?: string }>;
}

function form({ title = 'A page', icon, content = [p(t('Hello'))], titles, files = {} }: Page = {}): FormData {
  const f = new FormData();
  f.set('page', JSON.stringify({ title, icon, doc: { type: 'doc', content }, titles }));
  for (const [name, { bytes, type = 'image/png' }] of Object.entries(files)) f.append('file', new File([bytes], name, { type }));
  return f;
}

interface Published {
  page: string;
  id: string;
  url: string;
  title: string;
  publishedAt: number;
  updatedAt: number;
  bytes: number;
}

async function publish(as: string, page: string, what: Page = {}): Promise<Published> {
  const res = await api(`/publish/${page}`, { method: 'PUT', body: form(what), as });
  expect(res.status).toBe(200);
  return res.json();
}

const listed = async (as: string) => ((await (await api('/publish', { as })).json()) as { pages: Published[] }).pages;

describe('publishing a page', () => {
  it('needs a sign-in', async () => {
    expect((await api('/publish')).status).toBe(401);
    expect((await api(`/publish/${uuid()}`, { method: 'PUT', body: form() })).status).toBe(401);
    expect((await api(`/publish/${uuid()}`, { method: 'DELETE' })).status).toBe(401);
    expect((await api('/publish', { headers: { Authorization: 'Bearer not-a-token' } })).status).toBe(401);
  });

  it('answers the app, and no other website', async () => {
    const sub = account();
    const mine = await api('/publish', { as: sub, headers: { Origin: ORIGIN } });
    expect(mine.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(mine.headers.get('Cache-Control')).toBe('no-store');
    const other = await api('/publish', { as: sub, headers: { Origin: 'https://evil.example' } });
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
    const preflight = await api(`/publish/${uuid()}`, { method: 'OPTIONS', headers: { Origin: ORIGIN } });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('PUT');
  });

  it('puts the page on the web, with its pictures, for anyone to read', async () => {
    const sub = account();
    const page = uuid();
    const out = await publish(sub, page, { title: 'French <Revolution>', icon: '🇫🇷', content: [p(t('It began in 1789.')), picture('abc.png')], files: { 'abc.png': { bytes: PNG } } });
    expect(out.id).toMatch(/^[a-z0-9]{20}$/);
    expect(out.url).toBe(`${PAGES}/${out.id}`);
    expect(out.page).toBe(page);
    expect(out.bytes).toBeGreaterThan(PNG.length);

    const res = await read(`/${out.id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    const html = await res.text();
    expect(html).toContain('<title>French &lt;Revolution&gt;</title>');
    expect(html).toContain('<h1>French &lt;Revolution&gt;</h1>');
    expect(html).toContain('<div class="page-icon" aria-hidden="true">🇫🇷</div>');
    expect(html).toContain('<p>It began in 1789.</p>');
    expect(html).toContain(`<img src="/${out.id}/f/abc.png" alt="A picture"`);
    expect(html).toContain('<meta name="description" content="It began in 1789.">');
    expect(html).toContain(`<meta property="og:image" content="${PAGES}/${out.id}/f/abc.png">`);
    expect(html).toContain('Made with Thought Desk');

    const pic = await read(`/${out.id}/f/abc.png`);
    expect(pic.status).toBe(200);
    expect(pic.headers.get('Content-Type')).toBe('image/png');
    expect(new Uint8Array(await pic.arrayBuffer())).toEqual(PNG);
  });

  it('serves a page that runs no script, loads nothing from elsewhere and is kept out of search engines', async () => {
    const out = await publish(account(), uuid());
    const res = await read(`/${out.id}`);
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("img-src 'self'");
    expect(csp).toContain("style-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain('script-src');
    expect(csp).not.toContain('unsafe');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(res.headers.get('Set-Cookie')).toBeNull();
    const html = await res.text();
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).not.toMatch(/<script/i);
    expect(await (await read('/robots.txt')).text()).toBe('User-agent: *\nDisallow: /\n');
    const css = await read('/style.css');
    expect(css.headers.get('Content-Type')).toBe('text/css; charset=utf-8');
    expect(await css.text()).toContain('prefers-color-scheme: dark');
  });

  it('makes the HTML itself: nothing a page holds becomes markup', async () => {
    const content = [
      p(t('<script>alert(1)</script><img src=x onerror=alert(2)>')),
      p(t('click', { type: 'link', attrs: { href: 'javascript:alert(3)' } })),
      p(t('hue', { type: 'textColor', attrs: { color: '"><script>alert(4)</script>' } })),
      { type: 'html', attrs: { html: '<script>alert(5)</script>' }, content: [p(t('kept'))] },
      { type: 'image', attrs: { src: 'http://tdfile.localhost/../../account/x.json' } },
      p({ type: 'mention', attrs: { id: '__proto__' } }, { type: 'mention', attrs: { id: 'p1' } }),
    ];
    const out = await publish(account(), uuid(), { title: '</title><script>alert(0)</script>', icon: '<b>', content, titles: { p1: '<i>Linked</i>' } });
    const html = await (await read(`/${out.id}`)).text();
    expect(html).not.toMatch(/<script|<img|<i>|<b>|javascript:|onerror=[^&]*>/i);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('<p>click</p>');
    expect(html).toContain('<p>hue</p>');
    expect(html).toContain('<p>kept</p>');
    expect(html).toContain('<span class="mention">&lt;i&gt;Linked&lt;/i&gt;</span>');
  });

  it('typesets formulas', async () => {
    const out = await publish(account(), uuid(), { content: [{ type: 'mathBlock', attrs: { latex: 'E=mc^2' } }] });
    const html = await (await read(`/${out.id}`)).text();
    expect(html).toMatch(/<div class="math"><span class="katex"><math[^>]*display="block"/);
  });

  it('keeps a picture only if the page shows it, and serves each as the type it was sent as', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const out = await publish(account(), uuid(), { content: [picture('drawn.svg')], files: { 'drawn.svg': { bytes: svg, type: 'image/svg+xml' }, 'unused.png': { bytes: PNG } } });
    const drawn = await read(`/${out.id}/f/drawn.svg`);
    expect(drawn.headers.get('Content-Type')).toBe('image/svg+xml');
    // Opened on its own, a drawing's scripts don't run.
    expect(drawn.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(drawn.headers.get('X-Content-Type-Options')).toBe('nosniff');
    await drawn.arrayBuffer();
    expect((await read(`/${out.id}/f/unused.png`)).status).toBe(404);
    expect(out.bytes).toBeLessThan(svg.length + PNG.length + 200);
  });

  it('links to a picture on the web, and never loads it', async () => {
    const out = await publish(account(), uuid(), { content: [{ type: 'image', attrs: { src: 'https://example.com/cat.png', alt: 'Cat' } }] });
    const html = await (await read(`/${out.id}`)).text();
    expect(html).toContain('<a class="remote-image" href="https://example.com/cat.png"');
    expect(html).not.toContain('<img');
  });

  it('replaces the published copy when the page is published again, at the same address', async () => {
    const sub = account();
    const page = uuid();
    const first = await publish(sub, page, { title: 'Draft', content: [p(t('one')), picture('old.png')], files: { 'old.png': { bytes: PNG } } });
    const second = await publish(sub, page, { title: 'Final', content: [p(t('two')), picture('new.png')], files: { 'new.png': { bytes: PNG } } });
    expect(second.id).toBe(first.id);
    expect(second.publishedAt).toBe(first.publishedAt);
    expect(second.updatedAt).toBeGreaterThanOrEqual(first.updatedAt);
    const html = await (await read(`/${first.id}`)).text();
    expect(html).toContain('<h1>Final</h1>');
    expect(html).toContain('<p>two</p>');
    expect(html).not.toContain('one');
    expect((await read(`/${first.id}/f/new.png`)).status).toBe(200);
    expect((await read(`/${first.id}/f/old.png`)).status).toBe(404);
    expect(await listed(sub)).toHaveLength(1);
  });

  it('lists what an account has published, to that account alone', async () => {
    const sub = account();
    const other = account();
    const page = uuid();
    const out = await publish(sub, page, { title: 'Mine' });
    const res = await api('/publish', { as: sub });
    expect(await res.json()).toEqual({ pages: [{ page, id: out.id, url: out.url, title: 'Mine', publishedAt: out.publishedAt, updatedAt: out.updatedAt, bytes: out.bytes }], plan: 'free', limits: { pages: FREE_PAGES, bytes: MAX_BYTES, pro: PRO_PAGES } });
    expect(await listed(other)).toEqual([]);
  });

  it('takes a page off the web, and only its owner can', async () => {
    const sub = account();
    const other = account();
    const page = uuid();
    const out = await publish(sub, page, { content: [picture('abc.png')], files: { 'abc.png': { bytes: PNG } } });

    // Someone else asking for the same page of their own changes nothing of this account's.
    expect((await api(`/publish/${page}`, { method: 'DELETE', as: other })).status).toBe(204);
    expect((await read(`/${out.id}`)).status).toBe(200);
    // And publishing "the same page" from another account makes a page of their own.
    const theirs = await publish(other, page, { title: 'Theirs' });
    expect(theirs.id).not.toBe(out.id);
    expect(await (await read(`/${out.id}`)).text()).toContain('<h1>A page</h1>');

    expect((await api(`/publish/${page}`, { method: 'DELETE', as: sub })).status).toBe(204);
    const gone = await read(`/${out.id}`);
    expect(gone.status).toBe(404);
    expect(await gone.text()).toContain('This page isn’t here');
    expect((await read(`/${out.id}/f/abc.png`)).status).toBe(404);
    expect(await listed(sub)).toEqual([]);
    expect((await bucket.list({ prefix: `page/${out.id}/` })).objects).toEqual([]);
    // Again is fine.
    expect((await api(`/publish/${page}`, { method: 'DELETE', as: sub })).status).toBe(204);
    expect((await read(`/${theirs.id}`)).status).toBe(200);
  });

  it('keeps both of two pages published at the same moment', async () => {
    const sub = account();
    const [a, b] = await Promise.all([publish(sub, uuid(), { title: 'A' }), publish(sub, uuid(), { title: 'B' })]);
    expect((await listed(sub)).map((e) => e.title).sort()).toEqual(['A', 'B']);
    expect((await read(`/${a.id}`)).status).toBe(200);
    expect((await read(`/${b.id}`)).status).toBe(200);
  });

  it('removes everything an account published when the account is deleted', async () => {
    const sub = account();
    const a = await publish(sub, uuid(), { content: [picture('abc.png')], files: { 'abc.png': { bytes: PNG } } });
    const b = await publish(sub, uuid());
    await forgetPublished(sub, env as never);
    expect((await read(`/${a.id}`)).status).toBe(404);
    expect((await read(`/${a.id}/f/abc.png`)).status).toBe(404);
    expect((await read(`/${b.id}`)).status).toBe(404);
    expect(await listed(sub)).toEqual([]);
    expect(await bucket.head(`account/${sub}.json`)).toBeNull();
  });
});

/** Stands for an account that already has `n` pages on the web (publishing twenty for real takes a while). */
async function having(sub: string, n: number): Promise<string[]> {
  const pages: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) pages[uuid()] = { id: `${'a'.repeat(18)}${String(i).padStart(2, '0')}`, title: `Page ${i}`, publishedAt: 1, updatedAt: 1, bytes: 10 };
  await bucket.put(`account/${sub}.json`, JSON.stringify({ pages, day: '', writes: 0 }));
  return Object.keys(pages);
}

/** A publish, as the app sends it, from an account on a server that sells Pro. */
const put = (sub: string, page: string, what: Page = {}, using: object = selling) => api(`/publish/${page}`, { method: 'PUT', body: form(what), as: sub, using });

describe('the limits on publishing', () => {
  it(`give the free plan ${FREE_PAGES} pages: the next is refused, saying so, and fits again once one is taken down`, async () => {
    const sub = account();
    const a = await publish(sub, uuid(), { title: 'A' });
    await publish(sub, uuid(), { title: 'B' });

    const refused = await api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: sub });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'publish_limit', limit: FREE_PAGES, used: FREE_PAGES, plan: 'free' });
    // At the limit, a page already on the web can still be updated.
    const updated = await publish(sub, a.page, { title: 'A, again' });
    expect(updated.id).toBe(a.id);
    expect(await (await read(`/${a.id}`)).text()).toContain('<h1>A, again</h1>');

    expect((await api(`/publish/${a.page}`, { method: 'DELETE', as: sub })).status).toBe(204);
    await publish(sub, uuid(), { title: 'Fits now' });
    expect((await listed(sub)).map((e) => e.title).sort()).toEqual(['B', 'Fits now']);
  });

  it('hold when two new pages are published at the same moment: one of them is refused', async () => {
    const sub = account();
    await publish(sub, uuid());
    const both = await Promise.all([api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: sub }), api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: sub })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(await both.find((r) => r.status === 403)!.json()).toEqual({ error: 'publish_limit', limit: FREE_PAGES, used: FREE_PAGES, plan: 'free' });
    expect(await listed(sub)).toHaveLength(FREE_PAGES);
  });

  it(`give Pro ${PRO_PAGES} pages, and say so in the list`, async () => {
    const sub = account();
    await onPro(sub);
    await having(sub, PRO_PAGES - 1);
    expect((await put(sub, uuid(), { title: 'The twentieth' })).status).toBe(200);

    const refused = await put(sub, uuid());
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'publish_limit', limit: PRO_PAGES, used: PRO_PAGES, plan: 'pro' });
    const list = (await (await api('/publish', { as: sub, using: selling })).json()) as { pages: unknown[]; plan: string; limits: object };
    expect(list.pages).toHaveLength(PRO_PAGES);
    expect(list.plan).toBe('pro');
    expect(list.limits).toEqual({ pages: PRO_PAGES, bytes: MAX_BYTES, pro: PRO_PAGES });

    // The same server's free plan.
    const free = account();
    await onFree(free);
    expect(await (await api('/publish', { as: free, using: selling })).json()).toEqual({ pages: [], plan: 'free', limits: { pages: FREE_PAGES, bytes: MAX_BYTES, pro: PRO_PAGES } });
  });

  it('keep everything an account published on Pro on the web after it goes back to free, and refuse only a new page', async () => {
    const sub = account();
    await onPro(sub);
    const shown: Published[] = [];
    for (const title of ['One', 'Two', 'Three']) {
      const res = await put(sub, uuid(), { title });
      expect(res.status).toBe(200);
      shown.push(await res.json());
    }

    await onFree(sub);
    for (const p of shown) expect((await read(`/${p.id}`)).status).toBe(200);
    // Over the free plan's limit: an update still goes through, at the same address.
    const updated = await put(sub, shown[0].page, { title: 'One, revised' });
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as Published).id).toBe(shown[0].id);
    expect(await (await read(`/${shown[0].id}`)).text()).toContain('<h1>One, revised</h1>');
    // A new page is not.
    const refused = await put(sub, uuid());
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'publish_limit', limit: FREE_PAGES, used: 3, plan: 'free' });
    expect((await (await api('/publish', { as: sub, using: selling })).json()) as object).toMatchObject({ plan: 'free', limits: { pages: FREE_PAGES } });

    // Taking pages down always works; under the limit again, a new page fits.
    expect((await api(`/publish/${shown[1].page}`, { method: 'DELETE', as: sub, using: selling })).status).toBe(204);
    expect((await put(sub, uuid())).status).toBe(403);
    expect((await api(`/publish/${shown[2].page}`, { method: 'DELETE', as: sub, using: selling })).status).toBe(204);
    expect((await put(sub, uuid(), { title: 'New' })).status).toBe(200);
    expect((await listed(sub)).map((e) => e.title).sort()).toEqual(['New', 'One, revised']);
  });

  it(`stop at ${DAILY_WRITES} publishes a day`, async () => {
    const sub = account();
    const day = new Date().toISOString().slice(0, 10);
    await bucket.put(`account/${sub}.json`, JSON.stringify({ pages: {}, day, writes: DAILY_WRITES - 1 }));
    await publish(sub, uuid());
    const refused = await api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: sub });
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: 'day', limit: DAILY_WRITES });
    expect(await listed(sub)).toHaveLength(1);
    // Taking a page down is always allowed, and yesterday's count is not today's.
    await bucket.put(`account/${sub}.json`, JSON.stringify({ pages: {}, day: '2020-01-01', writes: DAILY_WRITES }));
    await publish(sub, uuid());
  });

  it('refuse a page that is too big, before or after reading it', async () => {
    const sub = account();
    const declared = await api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: sub, headers: { 'content-length': String(MAX_BYTES * 2) } });
    expect(declared.status).toBe(413);
    const big = { bytes: new Uint8Array(MAX_BYTES / 2 + 1024) };
    const sent = await api(`/publish/${uuid()}`, { method: 'PUT', body: form({ content: [picture('a.png'), picture('b.png')], files: { 'a.png': big, 'b.png': big } }), as: sub });
    expect(sent.status).toBe(413);
    expect(await sent.json()).toEqual({ error: 'too-big', limit: MAX_BYTES });
    expect(await listed(sub)).toEqual([]);
  });

  it('refuse what is not a page, a picture or a page id', async () => {
    const sub = account();
    const put = (body: BodyInit, headers: Record<string, string> = {}, page = uuid()) => api(`/publish/${page}`, { method: 'PUT', body, as: sub, headers });
    expect((await put(JSON.stringify({ title: 'x', doc: {} }), { 'content-type': 'application/json' })).status).toBe(400);
    const noPage = new FormData();
    noPage.set('other', 'x');
    expect((await put(noPage)).status).toBe(400);
    const notJson = new FormData();
    notJson.set('page', '{nope');
    expect((await put(notJson)).status).toBe(400);
    const noDoc = new FormData();
    noDoc.set('page', JSON.stringify({ title: 'x' }));
    expect((await put(noDoc)).status).toBe(400);

    const html = await put(form({ files: { 'page.html': { bytes: new TextEncoder().encode('<script>alert(1)</script>'), type: 'text/html' } } }));
    expect(html.status).toBe(415);
    expect((await put(form({ files: { '../x.png': { bytes: PNG } } }))).status).toBe(400);
    expect((await put(form({ files: { '.hidden': { bytes: PNG } } }))).status).toBe(400);

    expect((await put(form(), {}, 'not-a-page-id')).status).toBe(404);
    expect((await put(form(), {}, `${uuid()}/extra`)).status).toBe(404);
    expect((await api(`/publish/${uuid()}`, { method: 'POST', body: form(), as: sub })).status).toBe(405);
    expect(await listed(sub)).toEqual([]);
  });
});

describe('where published pages are', () => {
  it('is an address of their own: the relay serves no page, and the pages’ address serves nothing else', async () => {
    const sub = account();
    const out = await publish(sub, uuid());
    // The relay's address has no pages.
    expect((await api(`/${out.id}`)).status).toBe(404);
    expect((await api('/style.css')).status).toBe(404);
    // The pages' address has no app routes: asked for one, it says there is no such page, signed in or not.
    for (const path of ['/publish', `/publish/${uuid()}`, '/sync/info', '/account', '/assistant/ask', '/billing/checkout']) {
      const res = await worker.fetch(new Request(`${PAGES}${path}`, { headers: { Authorization: `Bearer ${await token(sub)}` } }), env as never);
      expect(res.status, path).toBe(404);
      expect(res.headers.get('Content-Type'), path).toBe('text/html; charset=utf-8');
    }
    expect((await read(`/${out.id}`, { method: 'POST' })).status).toBe(405);
    expect((await read(`/${out.id}`, { method: 'DELETE' })).status).toBe(405);
    expect((await read(`/${out.id}`)).status).toBe(200);
  });

  it('has nothing at an address that was never a page', async () => {
    for (const path of ['/aaaaaaaaaaaaaaaaaaaa', '/short', '/AAAAAAAAAAAAAAAAAAAA', '/aaaaaaaaaaaaaaaaaaaa/f/x.png', '/aaaaaaaaaaaaaaaaaaaa/page.json', '/aaaaaaaaaaaaaaaaaaaa/f/x.png/more', '/account/x.json']) {
      expect((await read(path)).status, path).toBe(404);
    }
    const home = await read('/');
    expect(home.status).toBe(302);
    expect(home.headers.get('Location')).toBe('https://thoughtdesk.org/');
  });

  it('never serves the account lists or a page’s stored form', async () => {
    const sub = account();
    const out = await publish(sub, uuid());
    expect((await read(`/${out.id}/page.json`)).status).toBe(404);
    expect((await read(`/account/${sub}.json`)).status).toBe(404);
    expect((await read(`/${out.id}/f/..%2Fpage.json`)).status).toBe(404);
  });
});

describe('publishing before it is open', () => {
  it('is closed to all but the listed accounts', async () => {
    const tester = account();
    const closed = { ...env, PUBLISH_ACCESS: 'testers', PUBLISH_TESTERS: `someone_else, ${tester}` };
    const sub = account();
    const res = await api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: sub, using: closed });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ closed: true });
    expect((await api('/publish', { as: sub, using: closed })).status).toBe(403);
    expect((await api('/publish', { as: sub, using: { ...env, PUBLISH_ACCESS: undefined } })).status).toBe(403);
    expect((await api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: tester, using: closed })).status).toBe(200);
  });

  it('is off, on both addresses, where it has no bucket or no address', async () => {
    const sub = account();
    const out = await publish(sub, uuid());
    for (const off of [{ ...env, PAGES_ORIGIN: undefined }, { ...env, PUBLISHED: undefined }]) {
      expect((await api('/publish', { as: sub, using: off })).status).toBe(404);
      expect((await api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: sub, using: off })).status).toBe(404);
    }
    // With no address of their own, the pages are nowhere: not even on the relay's.
    expect((await worker.fetch(new Request(`${PAGES}/${out.id}`), { ...env, PAGES_ORIGIN: undefined } as never)).status).toBe(404);
    expect((await read(`/${out.id}`, {}, { ...env, PUBLISHED: undefined })).status).toBe(404);
  });
});

describe('icons on a published page', () => {
  it('are the app’s own drawings, coloured only from the palette', async () => {
    const callout = (icon?: string) => ({ type: 'callout', ...(icon ? { attrs: { icon } } : {}), content: [p(t('note'))] });
    const out = await publish(account(), uuid(), { icon: 'icon:book-open:blue', content: [callout(), callout('icon:no-such-icon:red'), callout('icon:lightbulb:"><script>')] });
    const html = await (await read(`/${out.id}`)).text();
    expect(html).toMatch(/<div class="page-icon" aria-hidden="true"><svg data-color="blue" viewBox="0 0 24 24"[^>]*><path d="M12 7v14"\/>/);
    // A callout with no icon of its own has the app's lightbulb, in yellow.
    expect(html).toMatch(/<span class="callout-icon" aria-hidden="true"><svg data-color="yellow"/);
    expect(html.match(/class="callout-icon"/g)).toHaveLength(2);
    expect(html).not.toMatch(/<script|data-color="[^a-z]/);
  });

  it('are left out when they are not an icon at all', async () => {
    const out = await publish(account(), uuid(), { icon: 'icon:book-open:blue" onload="alert(1)' });
    expect(await (await read(`/${out.id}`)).text()).not.toContain('page-icon');
  });
});

describe('reporting a page and taking it down', () => {
  const KEY = 'the-owners-key';
  const admin = { ...env, PUBLISH_ADMIN_KEY: KEY };
  const takedown = (body: unknown, key: string | null = KEY, using: object = admin, method = 'POST') =>
    worker.fetch(new Request(`${RELAY}/publish/takedown`, { method, body: method === 'POST' ? JSON.stringify(body) : undefined, headers: key ? { Authorization: `Bearer ${key}` } : {} }), using as never);

  it('gives every page a way to report it, by email, with the page’s address', async () => {
    const out = await publish(account(), uuid());
    const html = await (await read(`/${out.id}`)).text();
    expect(html).toContain(`<a href="mailto:support@thoughtdesk.org?subject=Report%20a%20published%20page&amp;body=${encodeURIComponent(out.url)}">Report this page</a>`);
    expect(await (await read('/aaaaaaaaaaaaaaaaaaaa')).text()).not.toContain('Report this page');
  });

  it('is not there without the owner’s key, and opens to nothing else', async () => {
    const sub = account();
    const out = await publish(sub, uuid());
    // No key set: no such route, whoever asks.
    expect((await takedown({ id: out.id }, KEY, env)).status).toBe(404);
    expect((await takedown({ id: out.id }, null)).status).toBe(401);
    expect((await takedown({ id: out.id }, 'a-guess')).status).toBe(401);
    expect((await takedown({ id: out.id }, await token(sub))).status).toBe(401);
    expect((await takedown({ id: out.id }, KEY, admin, 'GET')).status).toBe(405);
    expect((await read(`/${out.id}`)).status).toBe(200);
  });

  it('takes one page down, and it is gone from its publisher’s list', async () => {
    const sub = account();
    const page = uuid();
    const out = await publish(sub, page, { content: [picture('abc.png')], files: { 'abc.png': { bytes: PNG } } });
    const other = await publish(sub, uuid(), { title: 'Stays' });

    const res = await takedown({ id: out.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ taken: [out.id], account: sub, blocked: false });
    expect((await read(`/${out.id}`)).status).toBe(404);
    expect((await read(`/${out.id}/f/abc.png`)).status).toBe(404);
    expect((await read(`/${other.id}`)).status).toBe(200);
    expect((await listed(sub)).map((e) => e.title)).toEqual(['Stays']);
    // Not blocked: they can publish it again, at a new address.
    const again = await publish(sub, page);
    expect(again.id).not.toBe(out.id);

    expect((await takedown({ id: out.id })).status).toBe(404);
    expect((await takedown({ id: 'not-an-id' })).status).toBe(400);
    expect((await takedown({})).status).toBe(400);
  });

  it('can stop an account publishing, taking all its pages down, and let it publish again', async () => {
    const sub = account();
    const bystander = account();
    const a = await publish(sub, uuid(), { title: 'A' });
    const b = await publish(sub, uuid(), { title: 'B' });
    const theirs = await publish(bystander, uuid());

    const res = await takedown({ id: a.id, block: true });
    expect(res.status).toBe(200);
    const said = (await res.json()) as { taken: string[]; account: string; blocked: boolean };
    expect(said.taken.sort()).toEqual([a.id, b.id].sort());
    expect(said.blocked).toBe(true);
    expect((await read(`/${a.id}`)).status).toBe(404);
    expect((await read(`/${b.id}`)).status).toBe(404);
    expect((await read(`/${theirs.id}`)).status).toBe(200);

    const refused = await api(`/publish/${uuid()}`, { method: 'PUT', body: form(), as: sub });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'blocked' });
    expect(await (await api('/publish', { as: sub })).json()).toEqual({ pages: [], plan: 'free', limits: { pages: FREE_PAGES, bytes: MAX_BYTES, pro: PRO_PAGES }, blocked: true });
    await publish(bystander, uuid());

    const lifted = await takedown({ account: sub, block: false });
    expect(await lifted.json()).toEqual({ account: sub, blocked: false });
    await publish(sub, uuid());
    expect((await api('/publish', { as: sub }).then((r) => r.json())) as object).not.toHaveProperty('blocked');
    expect((await takedown({ account: '../x', block: false })).status).toBe(400);
  });
});
