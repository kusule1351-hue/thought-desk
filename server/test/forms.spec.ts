// Forms on the web (src/publish/forms.ts), in the Workers runtime with a real (local) R2 bucket.
// Run with `npm test`. Sign-in tokens are made like sync.spec.ts makes them.
import { env } from 'cloudflare:workers';
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { keepPlan } from '../src/plan';
import { FREE_FORMS, MAX_WAITING, PRO_FORMS } from '../src/publish/forms';
import { FREE_PAGES, forgetPublished } from '../src/publish/publish';

const ISSUER = env.CLERK_ISSUERS.split(',')[0];
const ORIGIN = 'http://tauri.localhost';
const RELAY = 'https://relay.test';
const PAGES = 'https://pages.test';
const clerk = await generateKeyPair('RS256');
const bucket = (env as unknown as { PUBLISHED: R2Bucket }).PUBLISHED;

// A server that sells Pro (as publish.spec.ts makes one): the plan is kept beforehand, and Polar is never asked.
const POLAR = 'https://polar.test';
const selling = { ...env, POLAR_ACCESS_TOKEN: 'polar_test', POLAR_API: POLAR, POLAR_PRO_PRODUCTS: 'prod_pro' };
const onPro = (sub: string) => keepPlan(sub, { active_subscriptions: [{ product_id: 'prod_pro', status: 'active', current_period_end: new Date(Date.now() + 30 * 86_400_000).toISOString() }] }, selling as never);
const onFree = (sub: string) => keepPlan(sub, { active_subscriptions: [] }, selling as never);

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
const account = () => `user_f${++counter}x${Math.random().toString(36).slice(2, 8)}`;
const uuid = () => crypto.randomUUID();

interface Call {
  method?: string;
  json?: unknown;
  as?: string | false;
  using?: object;
}

async function api(path: string, { method = 'GET', json, as = false, using = env }: Call = {}) {
  const headers = new Headers();
  if (as) headers.set('Authorization', `Bearer ${await token(as)}`);
  if (json !== undefined) headers.set('content-type', 'application/json');
  return worker.fetch(new Request(`${RELAY}${path}`, { method, body: json === undefined ? undefined : JSON.stringify(json), headers }), using as never);
}

/** What anyone on the web gets from the pages' address. */
const read = (path: string, init: RequestInit = {}) => worker.fetch(new Request(`${PAGES}${path}`, { redirect: 'manual', ...init }), env as never);

/** An answer, as a browser sends one. */
const send = (id: string, fields: [string, string][]) => read(`/f/${id}`, { method: 'POST', body: new URLSearchParams(fields), headers: { 'content-type': 'application/x-www-form-urlencoded' } });

const FIELDS = [
  { key: 'title', type: 'title', label: 'Your name', required: true },
  { key: 'p-email', type: 'email', label: 'Email' },
  { key: 'p-age', type: 'number', label: 'Age' },
  {
    key: 'p-pick',
    type: 'select',
    label: 'Which day?',
    required: true,
    choices: [
      { id: 'o-mon', name: 'Monday' },
      { id: 'o-tue', name: 'Tuesday' },
    ],
  },
  {
    key: 'p-many',
    type: 'multiSelect',
    label: 'Bring',
    choices: [
      { id: 'o-a', name: 'Snacks' },
      { id: 'o-b', name: 'Drinks' },
      { id: 'o-c', name: 'Games' },
    ],
  },
  { key: 'p-when', type: 'date', label: 'When' },
  { key: 'p-ok', type: 'checkbox', label: 'I agree' },
  { key: 'p-site', type: 'url', label: 'Website' },
  { key: 'p-note', type: 'text', label: 'Anything else?' },
];

const formOf = (over: Record<string, unknown> = {}) => ({ database: uuid(), title: 'Study group', intro: 'Tell us when you can come.\nThanks!', submit: 'Send', fields: FIELDS, digest: 'd1', ...over });

interface Shared {
  view: string;
  id: string;
  url: string;
  database: string;
  title: string;
  open: boolean;
  digest: string;
  createdAt: number;
  updatedAt: number;
  waiting: number;
}

async function share(as: string, view: string, over: Record<string, unknown> = {}): Promise<Shared> {
  const res = await api(`/forms/${view}`, { method: 'PUT', json: formOf(over), as });
  expect(res.status).toBe(200);
  return res.json();
}

interface Answer {
  id: string;
  at: number;
  values: Record<string, unknown>;
}

async function collect(as: string, view: string, device = 'pc-1') {
  const res = await api(`/forms/${view}/collect`, { method: 'POST', json: { device }, as });
  expect(res.status).toBe(200);
  return res.json() as Promise<{ answers: Answer[]; more: boolean; busy: boolean }>;
}

const GOOD: [string, string][] = [
  ['q-title', '  Ana Lima '],
  ['q-p-email', 'ana@example.com'],
  ['q-p-age', '21'],
  ['q-p-pick', 'o-tue'],
  ['q-p-many', 'o-a'],
  ['q-p-many', 'o-c'],
  ['q-p-when', '2026-12-24'],
  ['q-p-ok', 'yes'],
  ['q-p-site', 'https://example.com/me'],
  ['q-p-note', 'See you there'],
];

describe('a form on the web', () => {
  it('needs a sign-in to share, and none to answer', async () => {
    expect((await api('/forms')).status).toBe(401);
    expect((await api(`/forms/${uuid()}`, { method: 'PUT', json: formOf() })).status).toBe(401);
    expect((await api(`/forms/${uuid()}/collect`, { method: 'POST', json: { device: 'x' } })).status).toBe(401);
    const out = await share(account(), uuid());
    expect((await read(`/f/${out.id}`)).status).toBe(200);
  });

  it('shows the questions the app sent, each as its kind of field', async () => {
    const out = await share(account(), uuid());
    expect(out.url).toBe(`${PAGES}/f/${out.id}`);
    expect(out.waiting).toBe(0);
    const res = await read(`/f/${out.id}`);
    expect(res.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    const csp = res.headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("default-src 'none'");
    expect(csp).not.toContain('script-src');
    const html = await res.text();
    expect(html).toContain('<h1>Study group</h1>');
    expect(html).toContain('<div class="intro"><p>Tell us when you can come.</p><p>Thanks!</p></div>');
    expect(html).toContain(`<form method="post" action="/f/${out.id}">`);
    expect(html).toContain('<label for="q-title">Your name<span class="req"> (required)</span></label><input type="text" id="q-title" name="q-title" value="" maxlength="500" required>');
    expect(html).toContain('<input type="email" id="q-p-email" name="q-p-email"');
    expect(html).toContain('<input type="number" id="q-p-age" name="q-p-age" value="" step="any" inputmode="decimal">');
    expect(html).toContain('<legend>Which day?<span class="req"> (required)</span></legend><label class="choice"><input type="radio" name="q-p-pick" value="o-mon" required>Monday</label>');
    expect(html).toContain('<label class="choice"><input type="checkbox" name="q-p-many" value="o-b">Drinks</label>');
    expect(html).toContain('<input type="date" id="q-p-when" name="q-p-when"');
    expect(html).toContain('<label class="choice"><input type="checkbox" id="q-p-ok" name="q-p-ok" value="yes"><span>I agree</span></label>');
    expect(html).toContain('<body class="narrow">');
    // The field nobody sees, and a stylesheet address that changes with the stylesheet.
    expect(html).toContain('<div class="hp" aria-hidden="true"><label for="hp-website">Leave this empty</label><input type="text" id="hp-website" name="website" value="" tabindex="-1" autocomplete="off"></div>');
    expect(html).toMatch(/<link rel="stylesheet" href="\/style\.css\?v=[0-9a-z]+">/);
    expect(html).not.toContain('class="summary"');
    expect(html).toContain('<textarea id="q-p-note" name="q-p-note" maxlength="5000"></textarea>');
    expect(html).toContain('<button type="submit">Send</button>');
    expect(html).toContain('Made with Thought Desk');
    expect(html).toContain('Report this page');
    expect(html).not.toMatch(/<script/i);
  });

  it('folds a long list of choices into a menu', async () => {
    const choices = Array.from({ length: 9 }, (_, i) => ({ id: `o${i}`, name: `Choice ${i}` }));
    const out = await share(account(), uuid(), { fields: [{ key: 'p', type: 'select', label: 'Pick', choices }] });
    const html = await (await read(`/f/${out.id}`)).text();
    expect(html).toContain('<select id="q-p" name="q-p"><option value=""></option><option value="o0">Choice 0</option>');
  });

  it('keeps an answer for the owner’s app, as what each question asked for', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    const res = await send(out.id, [...GOOD, ['q-not-asked', 'ignored'], ['q-p-many', 'o-zzz']]);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe(`/f/${out.id}/done`);
    const done = await read(`/f/${out.id}/done`);
    const thanks = await done.text();
    expect(thanks).toContain('<div class="after" lang="en"><p>Thanks. Your answer was sent.</p></div>');
    expect(thanks).toContain(`<p class="again" lang="en"><a href="/f/${out.id}">Send another answer</a></p>`);

    expect(((await (await api('/forms', { as: sub })).json()) as { forms: Shared[] }).forms[0].waiting).toBe(1);
    const { answers, more, busy } = await collect(sub, view);
    expect(busy).toBe(false);
    expect(more).toBe(false);
    expect(answers).toHaveLength(1);
    expect(answers[0].id).toMatch(/^\d{13}-[0-9a-f-]{36}$/);
    expect(answers[0].values).toEqual({ title: 'Ana Lima', 'p-email': 'ana@example.com', 'p-age': 21, 'p-pick': 'o-tue', 'p-many': ['o-a', 'o-c'], 'p-when': '2026-12-24', 'p-ok': true, 'p-site': 'https://example.com/me', 'p-note': 'See you there' });
  });

  it('asks again for what is missing or wrong, keeping what was typed', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    const res = await send(out.id, [
      ['q-title', '<b>Ana</b>'],
      ['q-p-email', 'not-an-email'],
      ['q-p-age', 'twelve'],
      ['q-p-pick', 'o-wednesday'],
      ['q-p-when', '2026-02-31'],
      ['q-p-site', 'javascript:alert(1)'],
    ]);
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('value="&lt;b&gt;Ana&lt;/b&gt;"');
    expect(html).not.toContain('<b>Ana</b>');
    expect(html).toContain('<p class="error" id="q-p-email-error">Enter an email address</p>');
    expect(html).toContain('<p class="error" id="q-p-age-error">Enter a number</p>');
    expect(html).toContain('<p class="error" id="q-p-pick-error">Choose one of the options</p>');
    expect(html).toContain('<p class="error" id="q-p-when-error">Enter a date</p>');
    expect(html).toContain('<p class="error" id="q-p-site-error">Enter a web address that starts with https://</p>');
    expect(html).toContain('value="twelve"');
    expect((await collect(sub, view)).answers).toEqual([]);

    const empty = await send(out.id, []);
    expect(empty.status).toBe(422);
    const again = await empty.text();
    expect(again).toContain('<p class="error" id="q-title-error">Answer this question</p>');
    expect(again).toContain('<p class="error" id="q-p-pick-error">Answer this question</p>');
    // What wasn't required may be left out.
    expect(again).not.toContain('q-p-email-error');
  });

  it('takes the least a form needs, and a comma for a decimal mark', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    expect((await send(out.id, [['q-title', 'Bo'], ['q-p-pick', 'o-mon'], ['q-p-age', '1,5']])).status).toBe(303);
    expect((await collect(sub, view)).answers[0].values).toEqual({ title: 'Bo', 'p-pick': 'o-mon', 'p-age': 1.5 });
  });

  it('hands answers over oldest first, and forgets the ones the app says it has', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    for (const name of ['One', 'Two', 'Three']) expect((await send(out.id, [['q-title', name], ['q-p-pick', 'o-mon']])).status).toBe(303);
    const first = await collect(sub, view);
    expect(first.answers.map((a) => a.values.title)).toEqual(['One', 'Two', 'Three']);
    // Asked again before saying so, the same answers come.
    expect((await collect(sub, view)).answers).toHaveLength(3);

    const ids = first.answers.slice(0, 2).map((a) => a.id);
    expect((await api(`/forms/${view}/collected`, { method: 'POST', json: { ids }, as: sub })).status).toBe(204);
    expect((await collect(sub, view)).answers.map((a) => a.values.title)).toEqual(['Three']);
    // Again is fine, and so is an id that is gone.
    expect((await api(`/forms/${view}/collected`, { method: 'POST', json: { ids }, as: sub })).status).toBe(204);
    expect((await api(`/forms/${view}/collected`, { method: 'POST', json: { ids: ['../../account/x'] }, as: sub })).status).toBe(400);
  });

  it('gives the answers to one of the owner’s computers at a time', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    await send(out.id, [['q-title', 'One'], ['q-p-pick', 'o-mon']]);
    const laptop = await collect(sub, view, 'laptop');
    expect(laptop.answers).toHaveLength(1);
    // The desktop asks while the laptop is still making its row.
    expect(await collect(sub, view, 'desktop')).toEqual({ answers: [], more: false, busy: true });
    // The laptop may ask again.
    expect((await collect(sub, view, 'laptop')).answers).toHaveLength(1);
    // Once the laptop's turn has run out, the desktop gets its own.
    await bucket.put(`form/${out.id}/lease.json`, JSON.stringify({ device: 'laptop', until: Date.now() - 1 }));
    expect((await collect(sub, view, 'desktop')).busy).toBe(false);
    expect((await collect(sub, view, 'laptop')).busy).toBe(true);
  });

  it('gives both of two computers asking at the same moment an answer, and only one of them the answers', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    await send(out.id, [['q-title', 'One'], ['q-p-pick', 'o-mon']]);
    const both = await Promise.all([collect(sub, view, 'laptop'), collect(sub, view, 'desktop')]);
    expect(both.filter((r) => r.busy)).toHaveLength(1);
    expect(both.filter((r) => r.answers.length === 1)).toHaveLength(1);
  });

  it('is replaced at the same address when shared again, keeping the answers that wait', async () => {
    const sub = account();
    const view = uuid();
    const first = await share(sub, view);
    await send(first.id, [['q-title', 'One'], ['q-p-pick', 'o-mon']]);
    const second = await share(sub, view, { title: 'New title', digest: 'd2', fields: [{ key: 'title', type: 'title', label: 'Name' }] });
    expect(second.id).toBe(first.id);
    expect(second.createdAt).toBe(first.createdAt);
    expect(second.digest).toBe('d2');
    expect(second.waiting).toBe(1);
    const html = await (await read(`/f/${first.id}`)).text();
    expect(html).toContain('<h1>New title</h1>');
    expect(html).not.toContain('Which day?');
    expect((await collect(sub, view)).answers).toHaveLength(1);
  });

  it('can be closed without losing its address or its answers', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    await send(out.id, [['q-title', 'One'], ['q-p-pick', 'o-mon']]);
    const closed = await share(sub, view, { open: false });
    expect(closed.open).toBe(false);
    const page = await read(`/f/${out.id}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('This form isn’t taking answers right now.');
    expect(html).not.toContain('<form');
    expect((await send(out.id, GOOD)).status).toBe(403);
    expect((await collect(sub, view)).answers).toHaveLength(1);
    expect((await share(sub, view)).open).toBe(true);
    expect((await send(out.id, GOOD)).status).toBe(303);
  });

  it('can be closed and opened on its own, leaving the questions as they were shared', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    const set = (open: unknown, as = sub) => api(`/forms/${view}/open`, { method: 'POST', json: { open }, as });
    const closed = await set(false);
    expect(closed.status).toBe(200);
    expect(await closed.json()).toEqual({ ...out, open: false });
    expect(await (await read(`/f/${out.id}`)).text()).toContain('This form isn’t taking answers right now.');
    expect((await send(out.id, GOOD)).status).toBe(403);
    expect(((await (await api('/forms', { as: sub })).json()) as { forms: Shared[] }).forms[0].open).toBe(false);

    const opened = (await (await set(true)).json()) as Shared;
    expect(opened).toEqual({ ...out, waiting: 0 });
    expect(await (await read(`/f/${out.id}`)).text()).toContain('Which day?');
    expect((await send(out.id, GOOD)).status).toBe(303);

    expect((await set('yes')).status).toBe(400);
    expect((await set(false, account())).status).toBe(404);
    expect((await api(`/forms/${uuid()}/open`, { method: 'POST', json: { open: false }, as: sub })).status).toBe(404);
    expect((await read(`/f/${out.id}`)).status).toBe(200);
  });

  it('is listed to its owner alone, and only its owner collects from it or takes it down', async () => {
    const sub = account();
    const other = account();
    const view = uuid();
    const out = await share(sub, view);
    await send(out.id, [['q-title', 'One'], ['q-p-pick', 'o-mon']]);
    const mine = (await (await api('/forms', { as: sub })).json()) as { forms: Shared[]; plan: string; limits: unknown };
    expect(mine.plan).toBe('free');
    expect(mine.limits).toEqual({ forms: FREE_FORMS, waiting: MAX_WAITING, pro: PRO_FORMS });
    expect(mine.forms).toEqual([{ ...out, waiting: 1 }]);
    expect(((await (await api('/forms', { as: other })).json()) as { forms: Shared[] }).forms).toEqual([]);

    expect((await api(`/forms/${view}/collect`, { method: 'POST', json: { device: 'x' }, as: other })).status).toBe(404);
    expect((await api(`/forms/${view}`, { method: 'DELETE', as: other })).status).toBe(204);
    expect((await read(`/f/${out.id}`)).status).toBe(200);

    expect((await api(`/forms/${view}`, { method: 'DELETE', as: sub })).status).toBe(204);
    expect((await read(`/f/${out.id}`)).status).toBe(404);
    expect((await send(out.id, GOOD)).status).toBe(404);
    expect((await bucket.list({ prefix: `form/${out.id}/` })).objects).toEqual([]);
    expect(((await (await api('/forms', { as: sub })).json()) as { forms: Shared[] }).forms).toEqual([]);
  });

  it('makes the HTML itself: nothing in a form or an answer becomes markup', async () => {
    const evil = '"><script>alert(1)</script>';
    const out = await share(account(), uuid(), {
      title: `</title>${evil}`,
      intro: evil,
      submit: evil,
      fields: [
        { key: 'a', type: 'title', label: evil },
        { key: 'b', type: 'select', label: evil, choices: [{ id: 'o1', name: evil }] },
      ],
    });
    const html = await (await read(`/f/${out.id}`)).text();
    expect(html).not.toMatch(/<script/i);
    const wrong = await (await send(out.id, [['q-a', evil], ['q-b', evil]])).text();
    expect(wrong).not.toMatch(/<script/i);
    expect(wrong).toContain('&lt;script&gt;');
  });

  it('refuses what is not a form', async () => {
    const sub = account();
    const put = (json: unknown, view = uuid()) => api(`/forms/${view}`, { method: 'PUT', json, as: sub });
    expect((await put({ ...formOf(), fields: [] })).status).toBe(400);
    expect((await put({ ...formOf(), fields: 'no' })).status).toBe(400);
    expect((await put({ ...formOf(), fields: [{ key: 'a', type: 'password', label: 'x' }] })).status).toBe(400);
    expect((await put({ ...formOf(), fields: [{ key: 'a', type: 'files', label: 'x' }] })).status).toBe(400);
    expect((await put({ ...formOf(), fields: [{ key: 'a b', type: 'text', label: 'x' }] })).status).toBe(400);
    expect((await put({ ...formOf(), fields: [{ key: 'a', type: 'text' }, { key: 'a', type: 'text' }] })).status).toBe(400);
    expect((await put({ ...formOf(), fields: [{ key: 'a', type: 'select', label: 'x' }] })).status).toBe(400);
    expect((await put({ ...formOf(), fields: [{ key: 'a', type: 'select', choices: [{ id: '"><x', name: 'x' }] }] })).status).toBe(400);
    expect((await put({ ...formOf(), database: '../x' })).status).toBe(400);
    expect((await put({ ...formOf(), fields: Array.from({ length: 51 }, (_, i) => ({ key: `k${i}`, type: 'text' })) })).status).toBe(400);
    expect((await put(formOf(), 'not a view')).status).toBe(404);
    expect((await api(`/forms/${uuid()}/other`, { method: 'POST', json: {}, as: sub })).status).toBe(404);
    expect((await api(`/forms/${uuid()}`, { method: 'POST', json: formOf(), as: sub })).status).toBe(405);
    expect(((await (await api('/forms', { as: sub })).json()) as { forms: Shared[] }).forms).toEqual([]);
  });

  it('refuses an answer that is not one, or far too long', async () => {
    const out = await share(account(), uuid());
    expect((await read(`/f/${out.id}`, { method: 'POST', body: '{"q-title":"x"}', headers: { 'content-type': 'application/json' } })).status).toBe(400);
    expect((await send(out.id, [['q-title', 'x'], ['q-p-pick', 'o-mon'], ['q-p-note', 'y'.repeat(70 * 1024)]])).status).toBe(413);
    expect((await read(`/f/${out.id}`, { method: 'DELETE' })).status).toBe(405);
    expect((await read(`/f/${out.id}/done`, { method: 'POST', body: new URLSearchParams(), headers: { 'content-type': 'application/x-www-form-urlencoded' } })).status).toBe(405);
    expect((await read('/f/aaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
    expect((await read('/f')).status).toBe(404);
    expect((await read(`/f/${out.id}/other`)).status).toBe(404);
  });
});

describe('what a question and the form may say and check', () => {
  const ASKED = [
    { key: 'title', type: 'title', label: 'What should we call you?', required: true, help: 'A first name is fine.', placeholder: 'Ana' },
    { key: 'p-seats', type: 'number', label: 'Seats', required: true, help: 'For you and your guests.', min: 1, max: 4 },
    { key: 'p-score', type: 'number', label: 'Score', min: 0 },
    { key: 'p-cap', type: 'number', label: 'Budget', max: 2.5 },
    { key: 'p-ok', type: 'checkbox', label: 'I agree to the rules', required: true },
    { key: 'p-pick', type: 'select', label: 'Day', placeholder: 'dropped: a choice has no field', help: 'Pick one.', choices: [{ id: 'o-mon', name: 'Monday' }] },
    { key: 'p-mail', type: 'email', label: 'Email', placeholder: 'you@example.com', min: 3 },
  ];

  it('shows each question’s own words, help, placeholder and limits, and the browser checks them too', async () => {
    const out = await share(account(), uuid(), { fields: ASKED });
    const html = await (await read(`/f/${out.id}`)).text();
    expect(html).toContain(
      '<label for="q-title">What should we call you?<span class="req"> (required)</span></label><p class="help" id="q-title-help">A first name is fine.</p><input type="text" id="q-title" name="q-title" value="" maxlength="500" placeholder="Ana" required aria-describedby="q-title-help">',
    );
    expect(html).toContain('<input type="number" id="q-p-seats" name="q-p-seats" value="" step="any" inputmode="decimal" min="1" max="4" required aria-describedby="q-p-seats-help">');
    expect(html).toContain('<input type="number" id="q-p-score" name="q-p-score" value="" step="any" inputmode="decimal" min="0">');
    expect(html).toContain('<input type="number" id="q-p-cap" name="q-p-cap" value="" step="any" inputmode="decimal" max="2.5">');
    // A required box is one that must be ticked.
    expect(html).toContain('<label class="choice"><input type="checkbox" id="q-p-ok" name="q-p-ok" value="yes" required><span>I agree to the rules<span class="req"> (required)</span></span></label>');
    expect(html).toContain('<fieldset class="q" id="q-p-pick" aria-describedby="q-p-pick-help"><legend>Day</legend><p class="help" id="q-p-pick-help">Pick one.</p>');
    expect(html).not.toContain('dropped: a choice has no field');
    expect(html).toContain('<input type="email" id="q-p-mail" name="q-p-mail" value="" maxlength="254" autocomplete="email" placeholder="you@example.com">');
    expect(html).not.toContain('min="3"');
  });

  it('refuses a number that is out of its limits, a required box left empty, and lists what to check', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view, { fields: ASKED });
    const res = await send(out.id, [
      ['q-title', 'Ana'],
      ['q-p-seats', '9'],
      ['q-p-score', '-1'],
      ['q-p-cap', '3'],
    ]);
    expect(res.status).toBe(422);
    const html = await res.text();
    expect(html).toContain('<p class="error" id="q-p-seats-error">Enter a number from 1 to 4</p>');
    expect(html).toContain('aria-describedby="q-p-seats-help q-p-seats-error" aria-invalid="true"');
    expect(html).toContain('<p class="error" id="q-p-score-error">Enter 0 or more</p>');
    expect(html).toContain('<p class="error" id="q-p-cap-error">Enter 2.5 or less</p>');
    expect(html).toContain('<p class="error" id="q-p-ok-error">Check this box to send your answer</p>');
    expect(html).toContain(
      '<div class="summary" role="alert" lang="en"><p>Please check 4 answers.</p><ul><li><a href="#q-p-seats">Seats</a></li><li><a href="#q-p-score">Score</a></li><li><a href="#q-p-cap">Budget</a></li><li><a href="#q-p-ok">I agree to the rules</a></li></ul></div>',
    );
    // What was typed stays.
    expect(html).toContain('value="Ana"');
    expect(html).toContain('value="9"');
    expect((await collect(sub, view)).answers).toEqual([]);

    const one = await (await send(out.id, [['q-title', 'Ana'], ['q-p-seats', '4.5'], ['q-p-ok', 'yes']])).text();
    expect(one).toContain('<p>Please check 1 answer.</p>');

    expect((await send(out.id, [['q-title', 'Ana'], ['q-p-seats', '4'], ['q-p-score', '0'], ['q-p-cap', '2,5'], ['q-p-ok', 'yes']])).status).toBe(303);
    expect((await collect(sub, view)).answers[0].values).toEqual({ title: 'Ana', 'p-seats': 4, 'p-score': 0, 'p-cap': 2.5, 'p-ok': true });
  });

  it('refuses a number question whose least is more than its most', async () => {
    const res = await api(`/forms/${uuid()}`, { method: 'PUT', json: formOf({ fields: [{ key: 'n', type: 'number', label: 'N', min: 5, max: 1 }] }), as: account() });
    expect(res.status).toBe(400);
  });

  it('thanks a robot that filled in the field nobody sees, and keeps nothing', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    const res = await send(out.id, [...GOOD, ['website', 'https://spam.example']]);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe(`/f/${out.id}/done`);
    // Even a wrong answer: a robot learns nothing from the page it gets.
    expect((await send(out.id, [['website', 'x']])).status).toBe(303);
    expect((await collect(sub, view)).answers).toEqual([]);
    // Left empty, as people leave it, the answer is kept.
    expect((await send(out.id, [...GOOD, ['website', '']])).status).toBe(303);
    expect((await collect(sub, view)).answers).toHaveLength(1);
  });

  it('says the owner’s own thanks after sending, with or without a way to answer again', async () => {
    const own = await share(account(), uuid(), { thanks: 'Got it, thank you!\nSee you on <Friday>.', again: false });
    expect((await send(own.id, GOOD)).status).toBe(303);
    const html = await (await read(`/f/${own.id}/done`)).text();
    expect(html).toContain('<div class="after"><p>Got it, thank you!</p><p>See you on &lt;Friday&gt;.</p></div>');
    expect(html).not.toContain('Thanks. Your answer was sent.');
    expect(html).not.toContain('Send another answer');

    const again = await share(account(), uuid(), { thanks: 'Merci !' });
    const page = await (await read(`/f/${again.id}/done`)).text();
    expect(page).toContain('<div class="after"><p>Merci !</p></div>');
    expect(page).toContain('Send another answer');
  });

  it('shows a closed form politely, and refuses its answers', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view, { open: false });
    const html = await (await read(`/f/${out.id}`)).text();
    expect(html).toContain('<div class="after" lang="en"><p>This form isn’t taking answers right now.</p><p class="quiet">Its owner may open it again later.</p></div>');
    expect(html).not.toContain('<form');
    const res = await send(out.id, GOOD);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('This form isn’t taking answers right now.');
    expect((await collect(sub, view)).answers).toEqual([]);
  });

  it('keeps working for a form kept before questions had help, placeholders and limits, and forms had thanks', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    // The form as the first version kept it: none of the newer fields.
    const kept = (await (await bucket.get(`form/${out.id}/form.json`))!.json()) as { def: Record<string, unknown> };
    const old = {
      ...kept,
      def: {
        title: 'Study group',
        intro: 'Tell us when you can come.',
        submit: 'Send',
        fields: FIELDS.map((f: { key: string; type: string; label: string; required?: boolean; choices?: unknown[] }) => ({ key: f.key, type: f.type, label: f.label, required: f.required === true, choices: f.choices ?? [] })),
      },
    };
    await bucket.put(`form/${out.id}/form.json`, JSON.stringify(old));

    const page = await read(`/f/${out.id}`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('<h1>Study group</h1>');
    expect(html).toContain('<input type="number" id="q-p-age" name="q-p-age" value="" step="any" inputmode="decimal">');
    expect(html).toContain('<input type="url" id="q-p-site" name="q-p-site" value="" maxlength="2048" placeholder="https://">');
    expect(html).not.toContain('class="help"');
    expect(html).not.toContain('undefined');
    expect(html).not.toContain('null');

    const wrong = await send(out.id, [['q-p-age', 'x']]);
    expect(wrong.status).toBe(422);
    expect(await wrong.text()).toContain('<p class="error" id="q-p-age-error">Enter a number</p>');
    expect((await send(out.id, GOOD)).status).toBe(303);
    const done = await (await read(`/f/${out.id}/done`)).text();
    expect(done).toContain('Thanks. Your answer was sent.');
    expect(done).toContain('Send another answer');
    expect((await collect(sub, view)).answers[0].values).toMatchObject({ title: 'Ana Lima', 'p-age': 21, 'p-many': ['o-a', 'o-c'], 'p-ok': true });
    // Closing and opening it leaves it as it was kept.
    expect((await api(`/forms/${view}/open`, { method: 'POST', json: { open: false }, as: sub })).status).toBe(200);
    expect(await (await read(`/f/${out.id}`)).text()).toContain('This form isn’t taking answers right now.');
  });
});

/** Stands for an account that already has `n` forms on the web, and `pages` pages. */
async function having(sub: string, n: number, pages = 0): Promise<string[]> {
  const forms: Record<string, unknown> = {};
  for (let i = 0; i < n; i++) forms[uuid()] = { id: `${'f'.repeat(18)}${String(i).padStart(2, '0')}`, database: uuid(), title: `Form ${i}`, open: true, digest: '', createdAt: 1, updatedAt: 1 };
  const published: Record<string, unknown> = {};
  for (let i = 0; i < pages; i++) published[uuid()] = { id: `${'a'.repeat(18)}${String(i).padStart(2, '0')}`, title: `Page ${i}`, publishedAt: 1, updatedAt: 1, bytes: 10 };
  await bucket.put(`account/${sub}.json`, JSON.stringify({ pages: published, forms, day: '', writes: 0 }));
  return Object.keys(forms);
}

/** A share, as the app sends it, from an account on a server that sells Pro. */
const put = (sub: string, view: string, over: Record<string, unknown> = {}) => api(`/forms/${view}`, { method: 'PUT', json: formOf(over), as: sub, using: selling });

describe('the limits on forms', () => {
  it(`give the free plan ${FREE_FORMS} forms, counted apart from its pages: the next is refused, saying so`, async () => {
    const sub = account();
    // Pages at their own limit take nothing from the forms'.
    await having(sub, 0, FREE_PAGES);
    const a = await share(sub, uuid(), { title: 'A' });
    await share(sub, uuid(), { title: 'B' });

    const refused = await api(`/forms/${uuid()}`, { method: 'PUT', json: formOf(), as: sub });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'publish_limit', limit: FREE_FORMS, used: FREE_FORMS, plan: 'free' });
    // At the limit, a form already on the web can still be changed, closed and collected from.
    const changed = await share(sub, a.view, { title: 'A, again', digest: 'd2' });
    expect(changed.id).toBe(a.id);
    expect(await (await read(`/f/${a.id}`)).text()).toContain('<h1>A, again</h1>');
    expect((await api(`/forms/${a.view}/open`, { method: 'POST', json: { open: false }, as: sub })).status).toBe(200);
    expect((await collect(sub, a.view)).busy).toBe(false);

    expect((await api(`/forms/${a.view}`, { method: 'DELETE', as: sub })).status).toBe(204);
    await share(sub, uuid(), { title: 'Fits now' });
  });

  it(`give Pro ${PRO_FORMS} forms, and say so in the list`, async () => {
    const sub = account();
    await onPro(sub);
    await having(sub, PRO_FORMS - 1);
    expect((await put(sub, uuid())).status).toBe(200);
    const refused = await put(sub, uuid());
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'publish_limit', limit: PRO_FORMS, used: PRO_FORMS, plan: 'pro' });
    const list = (await (await api('/forms', { as: sub, using: selling })).json()) as { forms: unknown[]; plan: string; limits: object };
    expect(list.forms).toHaveLength(PRO_FORMS);
    expect(list.plan).toBe('pro');
    expect(list.limits).toEqual({ forms: PRO_FORMS, waiting: MAX_WAITING, pro: PRO_FORMS });
  });

  it('keep the forms an account shared on Pro working after it goes back to free, and refuse only a new one', async () => {
    const sub = account();
    await onPro(sub);
    const shared: Shared[] = [];
    for (const title of ['One', 'Two', 'Three']) {
      const res = await put(sub, uuid(), { title });
      expect(res.status).toBe(200);
      shared.push(await res.json());
    }

    await onFree(sub);
    // Still on the web, and still taking answers.
    for (const f of shared) expect((await send(f.id, [['q-title', 'Ana'], ['q-p-pick', 'o-mon']])).status).toBe(303);
    const updated = await put(sub, shared[0].view, { title: 'One, revised', digest: 'd2' });
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as Shared).id).toBe(shared[0].id);
    const refused = await put(sub, uuid());
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'publish_limit', limit: FREE_FORMS, used: 3, plan: 'free' });

    expect((await api(`/forms/${shared[1].view}`, { method: 'DELETE', as: sub, using: selling })).status).toBe(204);
    expect((await put(sub, uuid())).status).toBe(403);
    expect((await api(`/forms/${shared[2].view}`, { method: 'DELETE', as: sub, using: selling })).status).toBe(204);
    expect((await put(sub, uuid())).status).toBe(200);
  });

  it(`take no more answers once ${MAX_WAITING} wait`, async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    const waitingOnes = Array.from({ length: MAX_WAITING }, (_, i) => `form/${out.id}/a/${String(1_700_000_000_000 + i)}-${uuid()}.json`);
    for (let i = 0; i < waitingOnes.length; i += 50) await Promise.all(waitingOnes.slice(i, i + 50).map((key) => bucket.put(key, JSON.stringify({ id: key.split('/').pop()!.replace('.json', ''), at: 1, values: { title: 'x' } }))));
    const res = await send(out.id, [['q-title', 'One more'], ['q-p-pick', 'o-mon']]);
    expect(res.status).toBe(503);
    expect(await res.text()).toContain('This form isn’t taking answers right now.');
    const got = await collect(sub, view);
    expect(got.answers).toHaveLength(100);
    expect(got.more).toBe(true);
    // Writing a thousand answers takes a while on a computer.
  }, 60_000);

  it('share the account’s block and its deletion with published pages', async () => {
    const sub = account();
    const view = uuid();
    const out = await share(sub, view);
    await send(out.id, [['q-title', 'One'], ['q-p-pick', 'o-mon']]);

    const admin = { ...env, PUBLISH_ADMIN_KEY: 'the-owners-key' };
    const takedown = (body: unknown) => worker.fetch(new Request(`${RELAY}/publish/takedown`, { method: 'POST', body: JSON.stringify(body), headers: { Authorization: 'Bearer the-owners-key' } }), admin as never);
    const res = await takedown({ id: out.id, block: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ taken: [out.id], account: sub, blocked: true });
    expect((await read(`/f/${out.id}`)).status).toBe(404);
    expect((await bucket.list({ prefix: `form/${out.id}/` })).objects).toEqual([]);
    const refused = await api(`/forms/${uuid()}`, { method: 'PUT', json: formOf(), as: sub });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: 'blocked' });

    const gone = account();
    const theirs = await share(gone, uuid());
    await send(theirs.id, [['q-title', 'One'], ['q-p-pick', 'o-mon']]);
    await forgetPublished(gone, env as never);
    expect((await read(`/f/${theirs.id}`)).status).toBe(404);
    expect((await bucket.list({ prefix: `form/${theirs.id}/` })).objects).toEqual([]);
  });
});
