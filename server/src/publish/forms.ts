/**
 * Forms: a database's form view, put on the web so that anyone with the link can answer it, and
 * each answer becomes a row of the database.
 *
 * For the app, signed in, on the relay's address:
 *
 *   GET    /forms                    this account's forms, each with how many answers wait
 *   PUT    /forms/<view>             puts the form on the web, or replaces it → { id, url, … }
 *   DELETE /forms/<view>             takes it off the web, with any answers still waiting
 *   POST   /forms/<view>/collect     { device } → the oldest answers that wait
 *   POST   /forms/<view>/collected   { ids } → those answers are the app's now, and go from here
 *   POST   /forms/<view>/open        { open } → takes answers, or stops taking them; the form itself stays as it is
 *
 * For anyone, on the pages' address (publish.ts):
 *
 *   GET  /f/<id>          the form
 *   POST /f/<id>          an answer (one that filled in the field nobody sees is thanked for, and dropped)
 *   GET  /f/<id>/done     "your answer was sent", or the owner's own thanks
 *
 * The notes are on their owner's computer, and what sync holds of them is encrypted, so the server
 * can't add a row. It keeps each answer, as it was sent, until the owner's app next asks: the app
 * makes the row and then says so (`collected`), and the answer is deleted here. Until then it is
 * kept unencrypted, like a published page.
 *
 * Two of the owner's computers may ask at once. Only one gets the answers: the first to ask holds
 * the form for two minutes (`lease.json`, written only if nobody else wrote it meanwhile), and the
 * other is told it is busy and asks again later. So one answer doesn't become two rows.
 *
 * Forms share the published pages' bucket, the account's list, its daily count of writes, who may
 * use them (PUBLISH_ACCESS) and takedown (publish.ts). How many forms an account may share is counted
 * apart from its pages, by its plan (FREE_FORMS, PRO_FORMS).
 */

import { BadRequest } from '../mailbox';
import { accountOf } from '../sync';
import { BadForm, caught, closedHtml, formHtml, keptForm, parseForm, readAnswers, thanksHtml, type Answer, type FormDef } from './form-page';
import { DAILY_WRITES, HTML, PAGE_HEADERS, PUBLIC_ID, Refused, changeIndex, deleteUnder, forApp, formPrefix, json, mayPublish, newId, planNameOf, readBytes, readIndex, served, today, withinPlan, type FormEntry, type Index, type PlanName, type PublishEnv } from './publish';
import { missingHtml } from './template';

/**
 * Forms one account may have on the web at once, on the free plan and on Pro, counted apart from its
 * pages. As for pages, only a new form is counted: one already shared can always be updated, closed,
 * collected from or taken down, whatever the plan allows now.
 */
export const FREE_FORMS = 2;
export const PRO_FORMS = 20;
export const formLimit = (plan: PlanName) => (plan === 'pro' ? PRO_FORMS : FREE_FORMS);
/** Answers one form holds for its owner. Past this it takes no more until some are collected. */
export const MAX_WAITING = 1000;
/** Answers handed over at a time. */
const BATCH = 100;
/** How long one computer holds a form while it collects. */
const LEASE = 120_000;
const MAX_FORM_BYTES = 256 * 1024;
const MAX_ANSWER_BYTES = 64 * 1024;

/** A view's or a database's id in the app, and a computer's name for itself while collecting. */
const APP_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** An answer's id: when it came, then a UUID. It is also the end of the name it is kept under, so answers list oldest first. */
const ANSWER_ID = /^\d{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A form as it is kept. */
interface StoredForm {
  owner: string;
  /** The form view's id in the app. */
  view: string;
  database: string;
  def: FormDef;
  open: boolean;
  createdAt: number;
  updatedAt: number;
}

/** One answer, as it waits and as the app is given it. */
interface StoredAnswer {
  id: string;
  at: number;
  values: Record<string, Answer>;
}

const formKey = (id: string) => `${formPrefix(id)}form.json`;
const answersPrefix = (id: string) => `${formPrefix(id)}a/`;
const leaseKey = (id: string) => `${formPrefix(id)}lease.json`;

/** How many answers wait, up to `MAX_WAITING`. */
async function waiting(bucket: R2Bucket, id: string): Promise<number> {
  return (await bucket.list({ prefix: answersPrefix(id), limit: MAX_WAITING })).objects.length;
}

async function body(request: Request, max: number): Promise<Record<string, unknown>> {
  let sent: unknown;
  try {
    sent = JSON.parse(new TextDecoder().decode(await readBytes(request, max, max)));
  } catch (e) {
    if (e instanceof Refused) throw e;
    throw new BadRequest('Not JSON');
  }
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) throw new BadRequest('Not an object');
  return sent as Record<string, unknown>;
}

async function share(request: Request, env: PublishEnv, bucket: R2Bucket, origin: string, sub: string, view: string): Promise<Response> {
  const before = (await readIndex(bucket, sub)).index;
  const existing = before.forms?.[view];
  // Only a form not on the web yet asks the plan (see publish.ts).
  const plan = existing ? null : await planNameOf(sub, env);
  const check = (index: Index) => {
    if (index.blocked) throw new Refused(403, { error: 'blocked' });
    if (plan && !index.forms?.[view]) withinPlan(Object.keys(index.forms ?? {}).length, formLimit(plan), plan);
    if (index.day === today() && index.writes >= DAILY_WRITES) throw new Refused(429, { error: 'day', limit: DAILY_WRITES });
  };
  check(before);

  const sent = await body(request, MAX_FORM_BYTES);
  let def: FormDef;
  try {
    def = parseForm(sent);
  } catch (e) {
    if (e instanceof BadForm) throw new BadRequest(e.message);
    throw e;
  }
  if (typeof sent.database !== 'string' || !APP_ID.test(sent.database)) throw new BadRequest('A form is a database’s');
  const digest = typeof sent.digest === 'string' ? sent.digest.slice(0, 128) : '';

  const id = existing?.id ?? newId();
  const now = Date.now();
  const stored: StoredForm = { owner: sub, view, database: sent.database, def, open: sent.open !== false, createdAt: existing?.createdAt ?? now, updatedAt: now };
  await bucket.put(formKey(id), JSON.stringify(stored), { httpMetadata: { contentType: 'application/json' } });

  const entry: FormEntry = { id, database: stored.database, title: def.title, open: stored.open, digest, createdAt: stored.createdAt, updatedAt: now };
  const race: { replaced: string | null } = { replaced: null };
  try {
    await changeIndex(bucket, sub, (index) => {
      check(index);
      index.forms ??= {};
      const there = index.forms[view];
      race.replaced = there && there.id !== id ? there.id : null;
      if (index.day !== today()) {
        index.day = today();
        index.writes = 0;
      }
      index.writes++;
      index.forms[view] = entry;
    });
  } catch (e) {
    if (!existing) await deleteUnder(bucket, formPrefix(id));
    throw e;
  }
  if (race.replaced) await deleteUnder(bucket, formPrefix(race.replaced));
  return json({ view, url: `${origin}/f/${id}`, ...entry, waiting: existing ? await waiting(bucket, id) : 0 });
}

async function unshare(bucket: R2Bucket, sub: string, view: string): Promise<Response> {
  const entry = (await readIndex(bucket, sub)).index.forms?.[view];
  if (!entry) return new Response(null, { status: 204 });
  // The form itself first, so it takes no more answers, then what waited, then its line in the list.
  await bucket.delete(formKey(entry.id));
  await deleteUnder(bucket, formPrefix(entry.id));
  await changeIndex(bucket, sub, (index) => {
    if (index.forms?.[view]?.id === entry.id) delete index.forms[view];
  });
  return new Response(null, { status: 204 });
}

async function collect(request: Request, bucket: R2Bucket, sub: string, view: string): Promise<Response> {
  const entry = (await readIndex(bucket, sub)).index.forms?.[view];
  if (!entry) return new Response(null, { status: 404 });
  const { device } = await body(request, 1024);
  if (typeof device !== 'string' || !APP_ID.test(device)) throw new BadRequest('Which computer is collecting');

  // One computer at a time: the lease is taken, or kept, only if nobody else wrote it meanwhile.
  const busy = () => json({ answers: [], more: false, busy: true });
  const now = Date.now();
  const held = await bucket.get(leaseKey(entry.id));
  if (held) {
    const lease = await held.json<{ device: string; until: number }>();
    if (lease.device !== device && lease.until > now) return busy();
  }
  const onlyIf = held ? { etagMatches: held.etag } : new Headers({ 'If-None-Match': '*' });
  if (!(await bucket.put(leaseKey(entry.id), JSON.stringify({ device, until: now + LEASE }), { onlyIf }))) return busy();

  const listed = await bucket.list({ prefix: answersPrefix(entry.id), limit: BATCH });
  const answers: StoredAnswer[] = [];
  for (let i = 0; i < listed.objects.length; i += 10) {
    const some = await Promise.all(listed.objects.slice(i, i + 10).map(async (o) => (await bucket.get(o.key))?.json<StoredAnswer>()));
    for (const a of some) if (a) answers.push(a);
  }
  return json({ answers, more: listed.truncated, busy: false });
}

/** Opens or closes the form to answers, leaving its questions as they were last shared. */
async function setOpen(request: Request, bucket: R2Bucket, origin: string, sub: string, view: string): Promise<Response> {
  const { open } = await body(request, 1024);
  if (typeof open !== 'boolean') throw new BadRequest('Open or closed');
  const id = (await readIndex(bucket, sub)).index.forms?.[view]?.id;
  const kept = id ? await bucket.get(formKey(id)) : null;
  if (!id || !kept) return new Response(null, { status: 404 });
  const stored = await kept.json<StoredForm>();
  await bucket.put(formKey(id), JSON.stringify({ ...stored, open } satisfies StoredForm), { httpMetadata: { contentType: 'application/json' } });
  const now: { entry: FormEntry | null } = { entry: null };
  await changeIndex(bucket, sub, (index) => {
    const entry = index.forms?.[view];
    now.entry = entry?.id === id ? entry : null;
    if (now.entry) now.entry.open = open;
  });
  if (!now.entry) return new Response(null, { status: 404 });
  return json({ view, url: `${origin}/f/${id}`, ...now.entry, waiting: await waiting(bucket, id) });
}

async function collected(request: Request, bucket: R2Bucket, sub: string, view: string): Promise<Response> {
  const entry = (await readIndex(bucket, sub)).index.forms?.[view];
  if (!entry) return new Response(null, { status: 204 });
  const { ids } = await body(request, 64 * 1024);
  if (!Array.isArray(ids) || ids.length > BATCH || !ids.every((id) => typeof id === 'string' && ANSWER_ID.test(id))) throw new BadRequest('Which answers');
  if (ids.length) await bucket.delete(ids.map((id) => `${answersPrefix(entry.id)}${id}.json`));
  return new Response(null, { status: 204 });
}

/** The app's side: `/forms` and what is under it, on the relay's address. */
export const handleForms = (request: Request, env: PublishEnv): Promise<Response> => forApp(request, env, answer);

async function answer(request: Request, env: PublishEnv): Promise<Response> {
  const bucket = env.PUBLISHED;
  const origin = env.PAGES_ORIGIN?.replace(/\/+$/, '');
  if (!bucket || !origin) return new Response(null, { status: 404 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  const sub = await accountOf(request, env, false);
  if (!sub) return new Response(null, { status: 401 });
  if (!mayPublish(sub, env)) return json({ closed: true }, 403);

  const [, , view, action, ...more] = new URL(request.url).pathname.split('/');
  const method = request.method;
  const only = (allowed: string) => new Response(null, { status: 405, headers: { Allow: allowed } });
  if (view === undefined) {
    if (method !== 'GET') return only('GET');
    const [{ index }, plan] = await Promise.all([readIndex(bucket, sub), planNameOf(sub, env)]);
    const forms = await Promise.all(Object.entries(index.forms ?? {}).map(async ([v, entry]) => ({ view: v, url: `${origin}/f/${entry.id}`, ...entry, waiting: await waiting(bucket, entry.id) })));
    return json({ forms, plan, limits: { forms: formLimit(plan), waiting: MAX_WAITING, pro: PRO_FORMS }, ...(index.blocked ? { blocked: true } : {}) });
  }
  if (!APP_ID.test(view) || more.length) return new Response(null, { status: 404 });
  if (action === undefined) {
    if (method === 'PUT') return share(request, env, bucket, origin, sub, view);
    if (method === 'DELETE') return unshare(bucket, sub, view);
    return only('PUT, DELETE');
  }
  if (action === 'collect') return method === 'POST' ? collect(request, bucket, sub, view) : only('POST');
  if (action === 'collected') return method === 'POST' ? collected(request, bucket, sub, view) : only('POST');
  if (action === 'open') return method === 'POST' ? setOpen(request, bucket, origin, sub, view) : only('POST');
  return new Response(null, { status: 404 });
}

/** Whether a path on the pages' address is a form's. */
export const isFormPath = (path: string) => path === '/f' || path.startsWith('/f/');

/** A form's page may send its answers to its own address, and nowhere else; otherwise it is as shut as a published page. */
const FORM_POLICY = PAGE_HEADERS['Content-Security-Policy'].replace("form-action 'none'", "form-action 'self'");

/** Never kept by a browser: a form that was closed or changed shows so at once. */
const page = (html: string, status = 200) => served(html, status, HTML, 'no-store', { 'Content-Security-Policy': FORM_POLICY });

/** Anyone's side: a form, an answer to it, and the page after. */
export async function handlePublicForm(request: Request, env: PublishEnv): Promise<Response> {
  const bucket = env.PUBLISHED;
  const origin = env.PAGES_ORIGIN?.replace(/\/+$/, '');
  const missing = () => served(missingHtml(), 404, HTML, 'no-store');
  if (!bucket || !origin) return missing();
  const [, , id, tail, ...more] = new URL(request.url).pathname.split('/');
  if (!PUBLIC_ID.test(id ?? '') || more.length || (tail !== undefined && tail !== 'done')) return missing();
  const method = request.method;
  if (method !== 'GET' && method !== 'HEAD' && !(method === 'POST' && tail === undefined)) return served(null, 405, 'text/plain', 'no-store', { Allow: tail ? 'GET, HEAD' : 'GET, HEAD, POST' });

  const kept = await bucket.get(formKey(id));
  if (!kept) return missing();
  const form = await kept.json<StoredForm>();
  // Kept by this version or an older one, which had no help, placeholders, limits or thanks.
  const def = keptForm(form.def);
  const url = `${origin}/f/${id}`;
  const action = `/f/${id}`;
  // Sent on to a page of its own, so reloading it doesn't send the answer again.
  const done = () => new Response(null, { status: 303, headers: { ...PAGE_HEADERS, Location: `${action}/done`, 'Cache-Control': 'no-store' } });
  if (tail === 'done') return page(thanksHtml(def, url, action));
  if (!form.open) return page(closedHtml(def, url), method === 'POST' ? 403 : 200);
  if (method !== 'POST') return page(formHtml(def, url, action));

  let data: FormData;
  try {
    const type = request.headers.get('content-type') ?? '';
    if (!/^(application\/x-www-form-urlencoded|multipart\/form-data)\b/i.test(type)) throw new BadRequest('Not a form');
    data = await new Response(await readBytes(request, MAX_ANSWER_BYTES, MAX_ANSWER_BYTES), { headers: { 'content-type': type } }).formData();
  } catch (e) {
    return served(e instanceof Refused ? 'That answer is too long.' : 'That was not an answer to this form.', e instanceof Refused ? 413 : 400, 'text/plain; charset=utf-8', 'no-store');
  }
  // A robot that filled in the field nobody sees is thanked, as if it had worked, and nothing is kept.
  if (caught(data)) return done();
  const read = readAnswers(def, data);
  if (Object.keys(read.errors).length) return page(formHtml(def, url, action, read), 422);
  if ((await waiting(bucket, id)) >= MAX_WAITING) return page(closedHtml(def, url), 503);

  const now = Date.now();
  const answerId = `${String(now).padStart(13, '0')}-${crypto.randomUUID()}`;
  const stored: StoredAnswer = { id: answerId, at: now, values: read.values };
  await bucket.put(`${answersPrefix(id)}${answerId}.json`, JSON.stringify(stored), { httpMetadata: { contentType: 'application/json' } });
  return done();
}
