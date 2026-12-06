/**
 * Share to web: the pages this account has published, and publishing, updating
 * and unpublishing them (the relay's /publish routes, server/src/publish).
 * A published page is a copy made when the button is pressed; later edits stay
 * private until Update. The copy is public and not encrypted.
 *
 * Nothing here runs, or asks the server anything, unless the feature is on
 * (publish-flag.ts). The list is read the first time it is needed and again
 * after each change.
 */

import { openUrl } from '@tauri-apps/plugin-opener';
import { account } from './account.svelte';
import { api, fileUrl, storedName } from './api';
import { AssistantError, base, token } from './assistant/client';
import { titleOf } from './editor/page-link';
import { editorsOf } from './editor/open-editors';
import { library } from './library.svelte';
import { t } from './i18n';
import { fmt } from './i18n/format';
import { isDesktop } from './platform';
import { docOf } from './page-actions';
import type { JNode } from './markdown';
import { publishAvailable } from './publish-flag';
import { store } from './store.svelte';

/** One published page, as the server lists it. */
export interface Published {
  /** The page's id in the app. */
  page: string;
  /** Its id on the web. */
  id: string;
  /** The public link. */
  url: string;
  title: string;
  publishedAt: number;
  updatedAt: number;
  bytes: number;
}

/** The account's plan, as the server counts pages and forms by it. */
export type PlanName = 'free' | 'pro';

export interface Limits {
  /** Pages this account may have on the web at once, on its plan. */
  pages: number;
  bytes: number;
  /** The same on Pro, to say what Pro would allow. */
  pro: number;
}

/** The free plan's limits, until the server has said. */
const DEFAULT_LIMITS: Limits = { pages: 2, bytes: 10 * 1024 * 1024, pro: 20 };

/** What a published picture may be (the server's list). */
const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/svg+xml']);

/** Why publishing failed, for the sheet to say in words. `limit`: the plan has no room for one more page or form. */
export type Why = 'signed-out' | 'closed' | 'blocked' | 'off' | 'limit' | 'busy' | 'empty' | 'too-big' | 'pictures' | 'type' | 'day' | 'bad' | 'offline' | 'failed';

/** How many pages (or forms) an account has on the web, how many its plan allows, and which plan. */
export interface Room {
  used: number;
  limit: number;
  plan: PlanName;
}

export class PublishError extends Error {
  constructor(
    readonly why: Why,
    /** The limit the server named, or the picture's name for `type`. */
    readonly detail?: number | string,
    /** For `limit`: what the server counted. */
    readonly room?: Room,
  ) {
    super(why);
  }
}

/** Few enough left to say how many are used: the last one on the free plan, the last three on Pro. */
export const nearLimit = ({ used, limit, plan }: Room) => used < limit && used >= limit - (plan === 'pro' ? 3 : 1);

/**
 * Why one more page (or form) doesn't fit, in words: what the plan includes, then what would make
 * room. `pro` is what Pro allows; `upgrade` offers it, for an account on the free plan where Pro is sold.
 * After Pro ended an account can have more than the free plan's number: it is told how many to take down.
 */
export function fullText(kind: 'pages' | 'forms', { used, limit, plan }: Room, pro: number, upgrade: boolean): string {
  const need = Math.max(1, used - limit + 1);
  const offer = upgrade && plan === 'free';
  if (kind === 'pages') {
    const fact = plan === 'pro' ? t('publish.full.pro', { count: limit }) : t('publish.full.free', { count: limit });
    const action = offer ? t('publish.full.unpublishOrUpgrade', { count: need, pro }) : t('publish.full.unpublish', { count: need });
    return t('publish.full.line', { fact, action });
  }
  const fact = plan === 'pro' ? t('publish.forms.full.pro', { count: limit }) : t('publish.forms.full.free', { count: limit });
  const action = offer ? t('publish.forms.full.stopOrUpgrade', { count: need, pro }) : t('publish.forms.full.stop', { count: need });
  return t('publish.full.line', { fact, action });
}

/** What a page holds that a published page does not show. */
export interface LeftOut {
  databases: number;
  files: number;
  /** Pictures of a kind the web copy can't show, or not found in the library. */
  pictures: number;
}

/** Every node of a document, depth first. */
function* walk(node: JNode): Generator<JNode> {
  yield node;
  for (const child of node.content ?? []) yield* walk(child);
}

/** Whether a picture of this library file can go on the web. */
const shown = (stored: string) => IMAGE_TYPES.has(library.files.find((f) => f.stored === stored)?.mime ?? '');

/** What a published copy of this document will leave out. */
export function leftOut(doc: JNode): LeftOut {
  const out: LeftOut = { databases: 0, files: 0, pictures: 0 };
  const seen = new Set<string>();
  for (const n of walk(doc)) {
    if (n.type === 'databaseBlock') out.databases++;
    else if (n.type === 'fileBlock') out.files++;
    else if (n.type === 'image') {
      const stored = storedName(String(n.attrs?.src ?? ''));
      if (stored && !seen.has(stored)) {
        seen.add(stored);
        if (library.loaded && !shown(stored)) out.pictures++;
      }
    }
  }
  return out;
}

/** The page's document as it is now: the open editor's, else the stored one. */
export async function currentDoc(pageId: string): Promise<JNode> {
  // What is being typed is saved first, so the page's own "last changed" is from before the copy is made.
  window.dispatchEvent(new Event('td:flush'));
  await store.flush();
  const live = editorsOf(pageId)[0];
  if (live) return live.getJSON() as JNode;
  return docOf((await api.getPage(pageId)).content);
}

/**
 * When this computer last published a page: the page's own "last changed" then, and which web copy
 * that made (the server's time for it). Whether a page changed since is told from these where they
 * are for the copy now on the web: both times are this computer's, so a clock that is a minute off
 * the server's doesn't make every page look changed. Kept across restarts.
 */
interface Mark {
  page: number;
  copy: number;
}
const MARKS = 'td.publish.marks';

function readMarks(): Record<string, Mark> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(MARKS) ?? '{}');
    return kept && typeof kept === 'object' && !Array.isArray(kept) ? (kept as Record<string, Mark>) : {};
  } catch {
    return {};
  }
}

function writeMarks(marks: Record<string, Mark>) {
  try {
    localStorage.setItem(MARKS, JSON.stringify(marks));
  } catch {
    /* without it, the server's time is compared instead */
  }
}

/** What the server is sent for a page, and what was left out of it. */
export interface Prepared {
  form: FormData;
  /** Pictures that stay out: a kind that can't be shown, or bytes that can't be read. */
  skipped: number;
}

/** The request for a page: its text as JSON and each picture it shows from the library as a file part. */
export async function prepare(pageId: string, limit = DEFAULT_LIMITS.bytes): Promise<Prepared> {
  const page = store.byId.get(pageId);
  if (!page) throw new PublishError('bad');
  const doc = await currentDoc(pageId);
  if (!library.loaded) await library.load().catch(() => {});

  const titles: Record<string, string> = {};
  const stored = new Set<string>();
  for (const n of walk(doc)) {
    const id = n.attrs?.id;
    if ((n.type === 'mention' || n.type === 'pageLink') && typeof id === 'string') titles[id] = titleOf(id, (n.attrs?.kind as 'page') || 'page');
    else if (n.type === 'fileBlock' && typeof id === 'string') titles[id] = titleOf(id, 'file');
    else if (n.type === 'image') {
      const name = storedName(String(n.attrs?.src ?? ''));
      if (name) stored.add(name);
    }
  }

  const text = JSON.stringify({ title: page.title || t('common.untitled'), icon: page.icon || undefined, doc, titles });
  let size = new TextEncoder().encode(text).length;
  const form = new FormData();
  form.set('page', text);
  let skipped = 0;
  for (const name of stored) {
    const type = library.files.find((f) => f.stored === name)?.mime ?? '';
    if (!IMAGE_TYPES.has(type)) {
      skipped++;
      continue;
    }
    try {
      const res = await fetch(fileUrl(name));
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      size += blob.size;
      // The file's name is its stored name; its type is the library's, not a guess from the bytes.
      form.append('file', new File([blob], name, { type }), name);
    } catch {
      skipped++;
    }
  }
  if (size > limit) throw new PublishError('too-big', limit);
  return { form, skipped };
}

/** The server's answer to a request that wasn't a success, as an error. */
export async function refusal(res: Response): Promise<PublishError> {
  const body = (await res.json().catch(() => ({}))) as { error?: string; closed?: boolean; limit?: number; used?: number; plan?: string; name?: string };
  switch (res.status) {
    case 401:
      return new PublishError('signed-out');
    case 403:
      if (body.error === 'publish_limit') {
        const limit = Number(body.limit) || 0;
        return new PublishError('limit', limit, { used: Math.max(limit, Number(body.used) || 0), limit, plan: body.plan === 'pro' ? 'pro' : 'free' });
      }
      return new PublishError(body.error === 'blocked' ? 'blocked' : 'closed');
    case 404:
      return new PublishError('off');
    case 413:
      return body.error === 'pictures' ? new PublishError('pictures', body.limit) : new PublishError('too-big', body.limit);
    case 415:
      return new PublishError('type', body.name);
    case 429:
      return new PublishError('day', body.limit);
    case 400:
      return new PublishError('bad');
    default:
      return new PublishError('failed');
  }
}

/** One call to the server's `path` (like `/publish/<page>` or `/forms`), signed in with the account's session. */
export async function relay(path: string, init: RequestInit = {}): Promise<Response> {
  let jwt: string;
  try {
    jwt = await token();
  } catch (e) {
    throw new PublishError(e instanceof AssistantError && e.reason === 'signed-out' ? 'signed-out' : 'offline');
  }
  let res: Response;
  try {
    // No Content-Type unless the caller gives one: for a form, fetch writes it with the boundary.
    res = await fetch(`${base()}${path}`, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${jwt}` } });
  } catch {
    throw new PublishError('offline');
  }
  if (!res.ok) throw await refusal(res);
  return res;
}

/** One call to the publish routes. */
const call = (path: string, init: RequestInit = {}) => relay(`/publish${path}`, init);

class Publisher {
  /** Published pages by the page's id in the app. */
  entries = $state.raw<Record<string, Published>>({});
  limits = $state<Limits>(DEFAULT_LIMITS);
  /** The plan the server counts this account's pages by. */
  plan = $state<PlanName>('free');
  /** The service owner turned publishing off for this account. */
  blocked = $state(false);
  loaded = $state(false);
  /** The page ids being published or taken down now. */
  working = $state.raw<Record<string, 'publish' | 'unpublish'>>({});
  /** Why the list couldn't be read, when it couldn't. */
  failure = $state<Why | null>(null);
  /** Whose list this is. */
  #owner: string | null = null;
  #loading: Promise<void> | null = null;

  /** Published pages, most recently updated first. */
  list = $derived(Object.values(this.entries).sort((a, b) => b.updatedAt - a.updatedAt));

  /** Pages on the web, of how many the plan allows. */
  room = $derived<Room>({ used: this.list.length, limit: this.limits.pages, plan: this.plan });

  entryOf(pageId: string): Published | undefined {
    return this.entries[pageId];
  }

  /** What this computer published, and when (see Mark). */
  marks = $state.raw<Record<string, Mark>>(readMarks());

  /** The page was edited after its web copy was made. */
  changed(pageId: string): boolean {
    const entry = this.entries[pageId];
    const page = store.byId.get(pageId);
    if (!entry || !page) return false;
    const mark = this.marks[pageId];
    // A copy made from another computer has no mark here: the server's time for it is the best there is.
    return page.updatedAt > (mark?.copy === entry.updatedAt ? mark.page : entry.updatedAt);
  }

  #setMark(pageId: string, mark: Mark | null) {
    const next = { ...this.marks };
    if (mark) next[pageId] = mark;
    else delete next[pageId];
    this.marks = next;
    writeMarks(next);
  }

  /** Reads the list the first time (or when asked again); a different account's list is dropped. */
  load(again = false): Promise<void> {
    if (!publishAvailable() || !account.user) return Promise.resolve();
    if (this.#owner !== account.user.id) {
      this.#owner = account.user.id;
      this.entries = {};
      this.blocked = false;
      this.loaded = false;
    }
    if (this.loaded && !again) return Promise.resolve();
    this.#loading ??= this.#read().finally(() => (this.#loading = null));
    return this.#loading;
  }

  async #read() {
    try {
      const body = (await (await call('')).json()) as { pages: Published[]; plan?: string; limits?: Partial<Limits>; blocked?: boolean };
      this.entries = Object.fromEntries(body.pages.map((p) => [p.page, p]));
      this.limits = { ...DEFAULT_LIMITS, ...body.limits };
      this.plan = body.plan === 'pro' ? 'pro' : 'free';
      this.blocked = body.blocked === true;
      this.failure = null;
      this.loaded = true;
    } catch (e) {
      this.failure = e instanceof PublishError ? e.why : 'failed';
    }
  }

  #mark(pageId: string, what: 'publish' | 'unpublish' | null) {
    const next = { ...this.working };
    if (what) next[pageId] = what;
    else delete next[pageId];
    this.working = next;
  }

  /** Publishes the page, or replaces its published copy. Resolves with what was left out; throws a PublishError. */
  async publish(pageId: string): Promise<{ entry: Published; skipped: number }> {
    if (!publishAvailable() || this.working[pageId]) throw new PublishError('failed');
    this.#mark(pageId, 'publish');
    try {
      await this.load();
      const { form, skipped } = await prepare(pageId, this.limits.bytes);
      // As the page was when its copy was read: anything typed while it is sent counts as a change.
      const asOf = store.byId.get(pageId)?.updatedAt ?? Date.now();
      const entry = (await (await call(`/${pageId}`, { method: 'PUT', body: form })).json()) as Published;
      this.entries = { ...this.entries, [pageId]: entry };
      this.#setMark(pageId, { page: asOf, copy: entry.updatedAt });
      void this.load(true);
      return { entry, skipped };
    } catch (e) {
      if (e instanceof PublishError && e.why === 'blocked') this.blocked = true;
      // No room on the plan: what was published from elsewhere (or a plan that changed) is read again.
      if (e instanceof PublishError && e.why === 'limit') await this.load(true);
      throw e;
    } finally {
      this.#mark(pageId, null);
    }
  }

  async unpublish(pageId: string): Promise<void> {
    if (!publishAvailable() || this.working[pageId]) throw new PublishError('failed');
    this.#mark(pageId, 'unpublish');
    try {
      await call(`/${pageId}`, { method: 'DELETE' });
      const { [pageId]: _gone, ...rest } = this.entries;
      this.entries = rest;
      this.#setMark(pageId, null);
      void this.load(true);
    } finally {
      this.#mark(pageId, null);
    }
  }
}

export const publisher = new Publisher();

/** The words for a failure. */
export function whyText(e: unknown): string {
  const why = e instanceof PublishError ? e.why : 'failed';
  const detail = e instanceof PublishError ? e.detail : undefined;
  switch (why) {
    case 'signed-out':
      return t('publish.errors.signedOut');
    case 'closed':
      return t('publish.errors.closed');
    case 'blocked':
      return t('publish.errors.blocked');
    case 'off':
      return t('publish.errors.off');
    case 'limit':
      // The sheets say this with the Upgrade button where Pro is sold; this is for anywhere else.
      return fullText('pages', (e as PublishError).room ?? publisher.room, publisher.limits.pro, false);
    case 'too-big':
      return t('publish.errors.tooBig', { size: Math.round(Number(detail ?? DEFAULT_LIMITS.bytes) / (1024 * 1024)) });
    case 'pictures':
      return t('publish.errors.pictures', { limit: Number(detail ?? 100) });
    case 'type':
      return t('publish.errors.type', { name: String(detail ?? '') });
    case 'day':
      return t('publish.errors.day', { limit: Number(detail ?? 100) });
    case 'bad':
      return t('publish.errors.bad');
    case 'offline':
      return t('publish.errors.offline');
    default:
      return t('publish.errors.failed');
  }
}

/** Opens a published page's link in the browser. */
export function openLink(url: string) {
  if (!/^https?:\/\//.test(url)) return;
  if (isDesktop()) void openUrl(url).catch(() => {});
  else window.open(url, '_blank', 'noopener');
}

/** When a web copy was updated, short: the time if it was today, otherwise the date ("3:10 PM", "Dec 6"). */
export function shortWhen(at: number): string {
  return new Date(at).toDateString() === new Date().toDateString() ? fmt.time(at) : fmt.date(at, { month: 'short', day: 'numeric' });
}

/** Copies a link, and says so. */
export async function copyLink(url: string): Promise<void> {
  await navigator.clipboard.writeText(url);
}
