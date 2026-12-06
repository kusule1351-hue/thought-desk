/**
 * Share to web: a page of someone's notes, published as a public web page.
 *
 * For the app, signed in, on the relay's own address:
 *
 *   GET    /publish          what this account has published, and the limits
 *   PUT    /publish/<page>   publishes the page, or replaces its published copy → { id, url, … }
 *   DELETE /publish/<page>   takes it off the web
 *
 * For the owner of the service, with a key (`takedown`):
 *
 *   POST   /publish/takedown takes a reported page down, and can stop its publisher publishing
 *
 * For anyone, on the pages' address (PAGES_ORIGIN) and nowhere else:
 *
 *   GET /<id>                the page
 *   GET /<id>/f/<name>       one of its pictures
 *   GET /style.css           the stylesheet they all share
 *
 * A published page is a copy made when its owner pressed the button: the app sends the page as the
 * editor keeps it (JSON) with the pictures it shows, and the HTML is made here (render.ts), so
 * no markup an app sends is ever served. Unlike sync, the copy is not encrypted: it is for the
 * public. It lives in a bucket of its own, apart from sync's.
 *
 * The pages have an address of their own so that nothing a page could do reaches the relay or the
 * website: that address serves pages and pictures, sets no cookie, and answers nothing else. A page
 * loads only its stylesheet and its own pictures, and runs no script (PAGE_HEADERS).
 *
 * What an account has published is one small object (`account/<id>.json`), changed only if nobody
 * else changed it meanwhile (R2's conditional write), so two publishes at once can't lose a page
 * or get past the limits. Publishing is off, and both sets of routes answer 404, until the bucket
 * and PAGES_ORIGIN are set; and it is closed to all but listed accounts until PUBLISH_ACCESS says
 * "everyone" (the same rule as sync's, access.ts).
 */

import { listOf } from '../auth';
import { BadRequest } from '../mailbox';
import { planOf, type PlanEnv } from '../plan';
import { accountOf } from '../sync';
import { iconSvg } from './icons';
import { mathHtml } from './math';
import { esc, excerpt, iconHtml, renderPage } from './render';
import { missingHtml, pageHtml, STYLE } from './template';

export interface PublishEnv extends PlanEnv {
  /** The published pages' bucket. What is in it is public. Absent until publishing is set up. */
  PUBLISHED?: R2Bucket;
  /** Where published pages are read, e.g. https://pages.thoughtdesk.org. Unset: nothing is published or served. */
  PAGES_ORIGIN?: string;
  /** "everyone" once publishing is open. Anything else, or nothing, means testers only. */
  PUBLISH_ACCESS?: string;
  /** The Clerk user ids that may publish meanwhile, comma-separated (a secret, like SYNC_TESTERS). */
  PUBLISH_TESTERS?: string;
  /** The owner's key for taking a page down (`takedown`). A secret; unset, nothing can be taken down this way. */
  PUBLISH_ADMIN_KEY?: string;
}

/**
 * Pages one account may have on the web at once: on the free plan, and on Pro (plan.ts says which).
 * Only a new page is counted against it. One already on the web can always be updated or taken down,
 * so an account whose Pro ended keeps everything it published; it publishes nothing new until it is
 * under the free plan's number again.
 */
export const FREE_PAGES = 2;
export const PRO_PAGES = 20;
/** The most one published page may weigh, its pictures included. */
export const MAX_BYTES = 10 * 1024 * 1024;
/** Times a day one account may publish or update (each one is several writes to the bucket). */
export const DAILY_WRITES = 100;
/** The page's own JSON, without its pictures. */
const MAX_DOC = 2 * 1024 * 1024;
/** What a request's wrapping (the form's boundaries and headers) may add to MAX_BYTES. */
const SLACK = 256 * 1024;
const MAX_FILES = 100;
const MAX_TITLE = 300;
const MAX_TITLES = 2000;
/** Typesetting takes the server's time: past this many, a page's formulas show as their LaTeX. */
const MAX_FORMULAS = 1000;

/** A page's id in the app (a UUID), and its id on the web. */
const PAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const PUBLIC_ID = /^[a-z0-9]{20}$/;
/** A Clerk user id, as sync.ts takes it: it becomes part of an object's name. */
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,128}$/;
/** A library file's stored name: letters, digits and dots, not starting with a dot. */
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9.]{0,127}$/;
/** A picture's address in a page, when the picture is in the library (`storedName` in the app's api.ts). */
const STORED = /^(?:https?:\/\/tdfile\.localhost\/|tdfile:\/\/localhost\/)([A-Za-z0-9.]+)$/;
const LINE_ICON = /^icon:[a-z0-9-]{1,40}(:[a-z]{1,12})?$/;
/** What a published picture may be. Each is served as exactly this, never guessed from its bytes. */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml']);

/** One published page, as the account's list has it. */
interface Entry {
  id: string;
  title: string;
  publishedAt: number;
  updatedAt: number;
  bytes: number;
}

/** One database form on the web (forms.ts), as the account's list has it. */
export interface FormEntry {
  id: string;
  /** The database the answers go to, in the app. */
  database: string;
  title: string;
  open: boolean;
  /** What the app said the form was made from, to tell when its own copy has changed since. */
  digest: string;
  createdAt: number;
  updatedAt: number;
}

/** What one account has published, by the page's id in the app, and how often it published today. */
export interface Index {
  pages: Record<string, Entry>;
  /** Its forms, by the form view's id in the app. Absent in a list from before there were forms. */
  forms?: Record<string, FormEntry>;
  /** The day `writes` counts, as YYYY-MM-DD (UTC). */
  day: string;
  writes: number;
  /** Set by the owner of the service after abuse (`takedown`): this account publishes nothing more. */
  blocked?: boolean;
}

/** A published page as it is kept: all a reader's request needs, in one object. */
interface Stored {
  owner: string;
  page: string;
  title: string;
  icon: string;
  description: string;
  body: string;
  /** Its first picture's stored name, for a link's preview. */
  image: string | null;
  publishedAt: number;
  updatedAt: number;
}

/** The request can't be done as asked; `body` says why, for the app to show. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
  ) {
    super(String(body.error));
  }
}

export const json = (body: unknown, status = 200) => Response.json(body, { status });
const indexKey = (sub: string) => `account/${sub}.json`;
const prefixOf = (id: string) => `page/${id}/`;
/** Where a form and the answers waiting for its owner are kept. */
export const formPrefix = (id: string) => `form/${id}/`;
export const today = () => new Date().toISOString().slice(0, 10);

export function mayPublish(sub: string, env: PublishEnv): boolean {
  return env.PUBLISH_ACCESS === 'everyone' || listOf(env.PUBLISH_TESTERS).includes(sub);
}

export type PlanName = 'free' | 'pro';

/**
 * The account's plan, as the rest of the server knows it (plan.ts: kept beside the account's
 * allowance, so Polar is asked only every few hours). Where nothing is sold, everyone is on the free plan.
 */
export async function planNameOf(sub: string, env: PublishEnv): Promise<PlanName> {
  return (await planOf(sub, env)).pro ? 'pro' : 'free';
}

export const pageLimit = (plan: PlanName) => (plan === 'pro' ? PRO_PAGES : FREE_PAGES);

/**
 * Refuses one more page or form when the account already has as many as its plan allows. Pages and
 * forms are counted apart, and the refusal says the same either way: how many, of how many, on which plan.
 */
export function withinPlan(used: number, limit: number, plan: PlanName): void {
  if (used >= limit) throw new Refused(403, { error: 'publish_limit', limit, used, plan });
}

/** Twenty letters and digits nobody could guess (about 103 bits). */
export function newId(): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  while (id.length < 20) {
    // 252 is the largest multiple of 36 a byte holds: bytes past it would favour the first letters.
    for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 252 && id.length < 20) id += alphabet[b % 36];
  }
  return id;
}

export async function readIndex(bucket: R2Bucket, sub: string): Promise<{ index: Index; etag: string | null }> {
  const kept = await bucket.get(indexKey(sub));
  if (!kept) return { index: { pages: {}, day: '', writes: 0 }, etag: null };
  return { index: await kept.json<Index>(), etag: kept.etag };
}

/**
 * Changes an account's list, and writes it only if it is still as it was read; if someone else
 * changed it meanwhile, reads it again and repeats. `change` may throw a Refused, and then nothing
 * is written.
 */
export async function changeIndex(bucket: R2Bucket, sub: string, change: (index: Index) => void): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { index, etag } = await readIndex(bucket, sub);
    change(index);
    const onlyIf = etag ? { etagMatches: etag } : new Headers({ 'If-None-Match': '*' });
    if (await bucket.put(indexKey(sub), JSON.stringify(index), { onlyIf, httpMetadata: { contentType: 'application/json' } })) return;
  }
  throw new Refused(503, { error: 'busy' });
}

/** Everything kept under `prefix`, except the names in `keep`. */
export async function deleteUnder(bucket: R2Bucket, prefix: string, keep: Set<string> = new Set()): Promise<void> {
  let cursor: string | undefined;
  do {
    const listed = await bucket.list({ prefix, cursor, limit: 500 });
    const gone = listed.objects.map((o) => o.key).filter((key) => !keep.has(key));
    if (gone.length) await bucket.delete(gone);
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);
}

/** The whole of a request's body, refusing more than `max` bytes however it is sent (`limit`: what the refusal names as the most). */
export async function readBytes(request: Request, max: number, limit = MAX_BYTES): Promise<Uint8Array> {
  const tooBig = () => new Refused(413, { error: 'too-big', limit });
  const declared = request.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= max)) throw tooBig();
  if (!request.body) throw new BadRequest('Body missing');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel();
      throw tooBig();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return all;
}

/** What the app sends of a page: its title, icon, the editor's document, and the names of what it points to. */
interface Sent {
  title: string;
  icon: string;
  doc: unknown;
  titles: Map<string, string>;
  files: Map<string, File>;
}

/** Reads a publish request: a form with `page` (JSON) and the page's pictures as `file` parts, each named by its stored name. */
async function parseSent(request: Request): Promise<Sent> {
  const type = request.headers.get('content-type') ?? '';
  if (!/^multipart\/form-data\b/i.test(type)) throw new BadRequest('A publish is a form');
  const bytes = await readBytes(request, MAX_BYTES + SLACK);
  let form: FormData;
  try {
    form = await new Response(bytes, { headers: { 'content-type': type } }).formData();
  } catch {
    throw new BadRequest('The form could not be read');
  }
  const text = form.get('page');
  if (typeof text !== 'string') throw new BadRequest('No page in the form');
  if (text.length > MAX_DOC) throw new Refused(413, { error: 'too-big', limit: MAX_BYTES });
  let page: unknown;
  try {
    page = JSON.parse(text);
  } catch {
    throw new BadRequest('The page is not JSON');
  }
  if (typeof page !== 'object' || page === null || Array.isArray(page)) throw new BadRequest('The page is not an object');
  const { title, icon, doc, titles } = page as Record<string, unknown>;
  if (typeof doc !== 'object' || doc === null) throw new BadRequest('The page has no document');

  // Names are looked up in a Map, so a name like "__proto__" finds nothing but what was sent.
  const names = new Map<string, string>();
  if (typeof titles === 'object' && titles !== null && !Array.isArray(titles)) {
    for (const [id, name] of Object.entries(titles).slice(0, MAX_TITLES)) if (typeof name === 'string') names.set(id, name.slice(0, MAX_TITLE));
  }

  const files = new Map<string, File>();
  for (const part of form.getAll('file')) {
    if (typeof part === 'string') throw new BadRequest('A picture must be a file');
    if (!FILE_NAME.test(part.name)) throw new BadRequest('A picture has a name that is not a stored name');
    if (!IMAGE_TYPES.has(part.type)) throw new Refused(415, { error: 'type', name: part.name });
    files.set(part.name, part);
  }
  if (files.size > MAX_FILES) throw new Refused(413, { error: 'pictures', limit: MAX_FILES });

  // Kept as the app keeps it, a line icon ("icon:book-open:blue") or an emoji of a few characters, and drawn when the page is read.
  const kept = typeof icon !== 'string' ? '' : icon.startsWith('icon:') ? (LINE_ICON.test(icon) ? icon : '') : [...icon].slice(0, 12).join('');
  return { title: typeof title === 'string' ? title.trim().slice(0, MAX_TITLE) : '', icon: kept, doc, titles: names, files };
}

async function publish(request: Request, env: PublishEnv, bucket: R2Bucket, origin: string, sub: string, page: string): Promise<Response> {
  // Refused before the body is read, where it can be. The same is checked again when the list is written.
  const before = (await readIndex(bucket, sub)).index;
  const existing = before.pages[page];
  // The plan is asked only for a page that is not on the web yet: an update is always let through, even
  // past what the plan allows now. (One unpublished meanwhile and put back by this update brings the
  // count back to what it was, never past it.)
  const plan = existing ? null : await planNameOf(sub, env);
  const check = (index: Index) => {
    if (index.blocked) throw new Refused(403, { error: 'blocked' });
    if (plan && !index.pages[page]) withinPlan(Object.keys(index.pages).length, pageLimit(plan), plan);
    if (index.day === today() && index.writes >= DAILY_WRITES) throw new Refused(429, { error: 'day', limit: DAILY_WRITES });
  };
  check(before);

  const sent = await parseSent(request);
  const id = existing?.id ?? newId();
  const used = new Set<string>();
  let first: string | null = null;
  let formulas = 0;
  const body = renderPage(sent.doc, {
    image: (src) => {
      const name = STORED.exec(src)?.[1];
      if (!name || !sent.files.has(name)) return null;
      used.add(name);
      first ??= name;
      return `/${id}/f/${name}`;
    },
    math: (latex, display) => (++formulas > MAX_FORMULAS ? `<code>${esc(latex)}</code>` : mathHtml(latex, display)),
    icon: iconSvg,
    title: (of) => sent.titles.get(of) ?? null,
  });
  let bytes = new TextEncoder().encode(body).length;
  for (const name of used) bytes += sent.files.get(name)!.size;
  if (bytes > MAX_BYTES) throw new Refused(413, { error: 'too-big', limit: MAX_BYTES });

  const now = Date.now();
  const prefix = prefixOf(id);
  const stored: Stored = { owner: sub, page, title: sent.title, icon: sent.icon, description: excerpt(sent.doc), body, image: first, publishedAt: existing?.publishedAt ?? now, updatedAt: now };

  // The pictures first, a few at a time, then the page that shows them, then the ones it no longer shows.
  const names = [...used];
  for (let i = 0; i < names.length; i += 6) {
    await Promise.all(
      names.slice(i, i + 6).map(async (name) => {
        const file = sent.files.get(name)!;
        await bucket.put(`${prefix}f/${name}`, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } });
      }),
    );
  }
  await bucket.put(`${prefix}page.json`, JSON.stringify(stored), { httpMetadata: { contentType: 'application/json' } });
  await deleteUnder(bucket, `${prefix}f/`, new Set(names.map((name) => `${prefix}f/${name}`)));

  const entry: Entry = { id, title: sent.title, publishedAt: stored.publishedAt, updatedAt: now, bytes };
  // Set inside the change, which may run more than once.
  const race: { replaced: string | null } = { replaced: null };
  try {
    await changeIndex(bucket, sub, (index) => {
      check(index);
      // Two publishes of one new page at once each made an id: the later one stays, the other goes.
      const there = index.pages[page];
      race.replaced = there && there.id !== id ? there.id : null;
      if (index.day !== today()) {
        index.day = today();
        index.writes = 0;
      }
      index.writes++;
      index.pages[page] = entry;
    });
  } catch (e) {
    // Not in the list after all: a new page leaves nothing behind (an update keeps what the list still points to).
    if (!existing) await deleteUnder(bucket, prefix);
    throw e;
  }
  if (race.replaced) await deleteUnder(bucket, prefixOf(race.replaced));
  return json({ page, url: `${origin}/${id}`, ...entry });
}

async function unpublish(bucket: R2Bucket, sub: string, page: string): Promise<Response> {
  const entry = (await readIndex(bucket, sub)).index.pages[page];
  if (!entry) return new Response(null, { status: 204 });
  // The page itself first, so it is off the web at once, then its pictures, then its line in the list.
  await bucket.delete(`${prefixOf(entry.id)}page.json`);
  await deleteUnder(bucket, prefixOf(entry.id));
  await changeIndex(bucket, sub, (index) => {
    if (index.pages[page]?.id === entry.id) delete index.pages[page];
  });
  return new Response(null, { status: 204 });
}

/** Takes everything an account published off the web and forgets its list (deleting the account, account.ts). */
export async function forgetPublished(sub: string, env: PublishEnv): Promise<void> {
  const bucket = env.PUBLISHED;
  if (!bucket) return;
  const { index } = await readIndex(bucket, sub);
  for (const entry of Object.values(index.pages)) await deleteUnder(bucket, prefixOf(entry.id));
  for (const form of Object.values(index.forms ?? {})) await deleteUnder(bucket, formPrefix(form.id));
  await bucket.delete(indexKey(sub));
}

/** Whether two secrets are the same, in a time that doesn't tell how much of a guess was right. */
async function sameSecret(a: string, b: string): Promise<boolean> {
  const hash = (s: string) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return crypto.subtle.timingSafeEqual(x, y);
}

/**
 * The owner of the service takes a page down after a report, with PUBLISH_ADMIN_KEY (a secret; unset, this
 * route is not there):
 *
 *   POST /publish/takedown   { "id": "<the page's id on the web>" }                  that page goes
 *                            { "id": "…", "block": true }                            and every page of whoever published it, who publishes no more
 *                            { "account": "<Clerk user id>", "block": false }        lifts that
 *
 * A page taken down is gone from its publisher's list too. Without the block they can publish it again.
 */
async function takedown(request: Request, env: PublishEnv, bucket: R2Bucket): Promise<Response> {
  const key = env.PUBLISH_ADMIN_KEY;
  if (!key) return new Response(null, { status: 404 });
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } });
  const shown = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!shown || !(await sameSecret(shown, key))) return new Response(null, { status: 401 });

  let asked: Record<string, unknown>;
  try {
    asked = (await request.json()) as Record<string, unknown>;
  } catch {
    throw new BadRequest('Not JSON');
  }
  if (typeof asked !== 'object' || asked === null) throw new BadRequest('Not an object');

  if (typeof asked.account === 'string' && asked.block === false) {
    if (!ACCOUNT_ID.test(asked.account)) throw new BadRequest('Not an account id');
    await changeIndex(bucket, asked.account, (index) => {
      delete index.blocked;
    });
    console.log(JSON.stringify({ event: 'publish-unblocked', account: asked.account, at: new Date().toISOString() }));
    return json({ account: asked.account, blocked: false });
  }

  const id = typeof asked.id === 'string' ? asked.id : '';
  if (!PUBLIC_ID.test(id)) throw new BadRequest('Not a page id');
  // The id is a page's or a form's: both are taken down the same way.
  const kept = (await bucket.get(`${prefixOf(id)}page.json`)) ?? (await bucket.get(`${formPrefix(id)}form.json`));
  if (!kept) return json({ error: 'not-found' }, 404);
  const { owner } = await kept.json<{ owner: string }>();
  const block = asked.block === true;
  const taken = new Set([id]);
  await changeIndex(bucket, owner, (index) => {
    for (const list of [index.pages, index.forms ?? {}] as Record<string, { id: string }>[]) {
      for (const [key, entry] of Object.entries(list)) {
        if (entry.id !== id && !block) continue;
        taken.add(entry.id);
        delete list[key];
      }
    }
    if (block) index.blocked = true;
  });
  for (const gone of taken) {
    await bucket.delete([`${prefixOf(gone)}page.json`, `${formPrefix(gone)}form.json`]);
    await deleteUnder(bucket, prefixOf(gone));
    await deleteUnder(bucket, formPrefix(gone));
  }
  // Kept in the logs: what was taken down, whose it was, and when.
  console.log(JSON.stringify({ event: 'publish-takedown', id, account: owner, blocked: block, pages: taken.size, at: new Date().toISOString() }));
  return json({ taken: [...taken], account: owner, blocked: block });
}

function corsFor(request: Request, env: PublishEnv): Record<string, string> {
  const origin = request.headers.get('Origin');
  if (!origin || !listOf(env.APP_ORIGINS).includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '600',
  };
}

/** The app's side: `/publish` and `/publish/<page>` on the relay's address. */
export const handlePublish = (request: Request, env: PublishEnv): Promise<Response> => forApp(request, env, answer);

/** Runs an answer for the app: what it refuses becomes a status and a reason, and only the app's own origins may read it. */
export async function forApp(request: Request, env: PublishEnv, answering: (request: Request, env: PublishEnv) => Promise<Response>): Promise<Response> {
  let res: Response;
  try {
    res = await answering(request, env);
  } catch (e) {
    if (e instanceof Refused) res = json(e.body, e.status);
    else if (e instanceof BadRequest) res = json({ error: 'bad-request' }, 400);
    else {
      console.error('Publishing failed', e instanceof Error ? e.name : typeof e);
      res = json({ error: 'unavailable' }, 500);
    }
  }
  const out = new Headers(res.headers);
  out.set('Cache-Control', 'no-store');
  out.set('Vary', 'Origin');
  for (const [k, v] of Object.entries(corsFor(request, env))) out.set(k, v);
  return new Response(res.body, { status: res.status, headers: out });
}

async function answer(request: Request, env: PublishEnv): Promise<Response> {
  const bucket = env.PUBLISHED;
  const origin = env.PAGES_ORIGIN?.replace(/\/+$/, '');
  if (!bucket || !origin) return new Response(null, { status: 404 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204 });
  // The owner's own call, with the owner's key and no sign-in.
  if (new URL(request.url).pathname === '/publish/takedown') return takedown(request, env, bucket);
  const sub = await accountOf(request, env, false);
  if (!sub) return new Response(null, { status: 401 });
  if (!mayPublish(sub, env)) return json({ closed: true }, 403);

  const path = new URL(request.url).pathname;
  if (path === '/publish') {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { Allow: 'GET' } });
    const [{ index }, plan] = await Promise.all([readIndex(bucket, sub), planNameOf(sub, env)]);
    const pages = Object.entries(index.pages).map(([page, entry]) => ({ page, url: `${origin}/${entry.id}`, ...entry }));
    // The account's own limit, and Pro's, so the app can say "1 of 2" and what Pro would allow.
    return json({ pages, plan, limits: { pages: pageLimit(plan), bytes: MAX_BYTES, pro: PRO_PAGES }, ...(index.blocked ? { blocked: true } : {}) });
  }
  const page = path.slice('/publish/'.length);
  if (!PAGE_ID.test(page)) return new Response(null, { status: 404 });
  if (request.method === 'PUT') return publish(request, env, bucket, origin, sub, page);
  if (request.method === 'DELETE') return unpublish(bucket, sub, page);
  return new Response(null, { status: 405, headers: { Allow: 'PUT, DELETE' } });
}

/** Whether a request came to the pages' own address. */
export function isPagesHost(url: URL, env: PublishEnv): boolean {
  if (!env.PAGES_ORIGIN) return false;
  try {
    return url.host === new URL(env.PAGES_ORIGIN).host;
  } catch {
    return false;
  }
}

/** On every answer from the pages' address. A page loads its stylesheet and its own pictures, and nothing else;
 *  it runs no script, sends no form and sits in no frame. Search engines are asked to leave it out. */
export const PAGE_HEADERS: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Robots-Tag': 'noindex',
  'Strict-Transport-Security': 'max-age=31536000',
};

/** A picture opened on its own is shut in: an SVG's scripts don't run, and it reaches nothing. */
const PICTURE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

export const HTML = 'text/html; charset=utf-8';

export function served(body: BodyInit | null, status: number, type: string, cache: string, extra: Record<string, string> = {}): Response {
  return new Response(body, { status, headers: { ...PAGE_HEADERS, 'Content-Type': type, 'Cache-Control': cache, ...extra } });
}

/** The readers' side: everything the pages' address answers. */
export async function handlePublished(request: Request, env: PublishEnv): Promise<Response> {
  const bucket = env.PUBLISHED;
  const origin = env.PAGES_ORIGIN?.replace(/\/+$/, '');
  const missing = () => served(missingHtml(), 404, HTML, 'no-store');
  if (!bucket || !origin) return missing();
  if (request.method !== 'GET' && request.method !== 'HEAD') return served(null, 405, 'text/plain', 'no-store', { Allow: 'GET, HEAD' });

  const path = new URL(request.url).pathname;
  if (path === '/') return Response.redirect('https://thoughtdesk.org/', 302);
  if (path === '/style.css') return served(STYLE, 200, 'text/css; charset=utf-8', 'public, max-age=3600');
  if (path === '/robots.txt') return served('User-agent: *\nDisallow: /\n', 200, 'text/plain; charset=utf-8', 'public, max-age=3600');

  const [, id, f, name, ...more] = path.split('/');
  if (!PUBLIC_ID.test(id ?? '') || more.length) return missing();

  if (f === undefined) {
    const kept = await bucket.get(`${prefixOf(id)}page.json`);
    if (!kept) return missing();
    const page = await kept.json<Stored>();
    const html = pageHtml({ title: page.title, icon: iconHtml(page.icon, iconSvg), description: page.description, body: page.body, url: `${origin}/${id}`, image: page.image ? `${origin}/${id}/f/${page.image}` : null });
    // A minute: an update or an unpublish shows soon, and a page many people open is not read from the bucket each time by each of them.
    return served(html, 200, HTML, 'public, max-age=60');
  }

  if (f !== 'f' || !FILE_NAME.test(name ?? '')) return missing();
  const picture = await bucket.get(`${prefixOf(id)}f/${name}`);
  if (!picture) return missing();
  const type = picture.httpMetadata?.contentType ?? '';
  return served(picture.body, 200, IMAGE_TYPES.has(type) ? type : 'application/octet-stream', 'public, max-age=300', { 'Content-Security-Policy': PICTURE_POLICY });
}
