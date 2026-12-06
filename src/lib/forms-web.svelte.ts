/**
 * Forms on the web: a database's form view put on the web (the relay's /forms
 * routes, server/src/publish/forms.ts). Anyone with the link can answer it. The
 * notes live on this computer, so the server keeps each answer, not encrypted,
 * until this app asks for it: the app makes the row and then tells the server
 * to delete its copy.
 *
 * Nothing here runs, or asks the server anything, unless the feature is on
 * (publish-flag.ts) and someone is signed in.
 */

import { account } from './account.svelte';
import { databases } from './databases.svelte';
import { options, shortId } from './db/schema';
import { t } from './i18n';
import { PublishError, fullText, relay, whyText, type PlanName, type Room } from './publish.svelte';
import { publishAvailable } from './publish-flag';
import { store } from './store.svelte';
import { ui } from './ui.svelte';
import type { CellValue, DbView, FormField, Property, PropertyType } from './types';

/** One shared form, as the server lists it. */
export interface WebForm {
  /** The form view's id in the app. */
  view: string;
  /** Its id on the web. */
  id: string;
  /** The public link. */
  url: string;
  /** The database's id in the app. */
  database: string;
  title: string;
  /** Taking answers. */
  open: boolean;
  /** What the app derived from the form it sent (see `digestOf`). */
  digest: string;
  createdAt: number;
  updatedAt: number;
  /** Answers on the server that this app hasn't collected yet. */
  waiting: number;
}

export interface FormLimits {
  /** Forms this account may have on the web at once, on its plan (counted apart from pages). */
  forms: number;
  waiting: number;
  /** The same on Pro, to say what Pro would allow. */
  pro: number;
}

/** The free plan's limits, until the server has said. */
const DEFAULT_LIMITS: FormLimits = { forms: 2, waiting: 1000, pro: 20 };

/** The question types a form on the web can ask: the server's list, which are the app's own names. */
const WEB_TYPES = new Set<PropertyType>(['title', 'text', 'number', 'select', 'multiSelect', 'status', 'date', 'checkbox', 'url', 'email', 'phone', 'tags']);
const WITH_CHOICES = new Set<PropertyType>(['select', 'multiSelect', 'status']);
/** Questions answered by typing in a field, which may show a placeholder. */
const TYPED = new Set<PropertyType>(['title', 'text', 'number', 'url', 'email', 'phone', 'tags']);
const MAX_CHOICES = 200;
/** What the server accepts as a view's, database's, property's or option's id. */
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Whether a form view's question can be asked on the web. */
export const askedOnWeb = (type: PropertyType) => WEB_TYPES.has(type);

/**
 * A form question's words, help, placeholder and limits, as the app's form and the web both show
 * them. The help falls back to the property's description, as the app's form always showed it.
 */
export function questionOf(f: FormField, p: Property) {
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  let min = p.type === 'number' && finite(f.min) ? f.min : null;
  let max = p.type === 'number' && finite(f.max) ? f.max : null;
  // Limits that contradict each other are left out (the editor says so).
  if (min !== null && max !== null && min > max) min = max = null;
  return {
    label: (f.label ?? '').trim() || p.name,
    help: (f.help ?? '').trim() || (p.config.description ?? '').trim(),
    placeholder: TYPED.has(p.type) ? (f.placeholder ?? '').trim() : '',
    min,
    max,
  };
}

interface WebField {
  key: string;
  type: PropertyType;
  label: string;
  required: boolean;
  choices?: { id: string; name: string }[];
  /** Only when set, so a form that sets none is sent (and fingerprinted) as before they existed. */
  help?: string;
  placeholder?: string;
  min?: number;
  max?: number;
}

/** What is sent for a form, and what was left out of it. */
export interface Built {
  title: string;
  intro: string;
  submit: string;
  fields: WebField[];
  /** The page after sending: its words (unset: the server's thanks) and whether it offers another answer (unset: yes). */
  thanks?: string;
  again?: false;
  digest: string;
  /** Questions of the form that can't be asked on the web. */
  left: number;
}

/**
 * A short fingerprint of text (two 53-bit hashes, in hex). It only has to tell a changed form from
 * an unchanged one, and be the same on every computer; it is not for security.
 */
function digestOf(text: string): string {
  const one = (seed: number) => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 2654435761);
      h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
  };
  return `${one(0)}-${one(1)}`;
}

/**
 * The form view as the server is sent it, or null when it can't go on the web: no question it can
 * ask, or an id the server would not take.
 */
export function build(dbId: string, view: DbView): Built | null {
  const form = view.config.form ?? { fields: [] };
  const fields: WebField[] = [];
  let left = 0;
  for (const f of form.fields) {
    const p = databases.prop(dbId, f.prop);
    if (!p) continue;
    if (!WEB_TYPES.has(p.type)) {
      left++;
      continue;
    }
    const q = questionOf(f, p);
    const field: WebField = { key: p.id, type: p.type, label: q.label, required: !!f.required };
    if (WITH_CHOICES.has(p.type)) field.choices = options(p).slice(0, MAX_CHOICES).map((o) => ({ id: o.id, name: o.name }));
    if (q.help) field.help = q.help;
    if (q.placeholder) field.placeholder = q.placeholder;
    if (q.min !== null) field.min = q.min;
    if (q.max !== null) field.max = q.max;
    fields.push(field);
  }
  if (!fields.length || fields.length > 50) return null;
  const ids = [view.id, dbId, ...fields.flatMap((f) => [f.key, ...(f.choices ?? []).map((c) => c.id)])];
  if (!ids.every((id) => SAFE_ID.test(id))) return null;
  const title = (form.title ?? '').trim() || store.byId.get(dbId)?.title || t('dbViews.form.untitled');
  const intro = (form.intro ?? '').trim();
  const submit = (form.submit ?? '').trim();
  // Only what is set, so a form that changes neither keeps the fingerprint it had before they existed.
  const after: { thanks?: string; again?: false } = {};
  const thanks = (form.thanks ?? '').trim();
  if (thanks) after.thanks = thanks;
  if (form.again === false) after.again = false;
  return { title, intro, submit, fields, ...after, left, digest: digestOf(JSON.stringify({ title, intro, submit, fields, ...after })) };
}

// ------------------------------------------------------------ what is kept here

const DEVICE = 'td.forms.device';
const DONE = 'td.forms.done';
/** How many collected answers' ids are remembered. */
const REMEMBER = 2000;

/** This installation's name for itself while collecting, kept across restarts. */
function deviceName(): string {
  try {
    const kept = localStorage.getItem(DEVICE);
    if (kept && SAFE_ID.test(kept)) return kept;
    const made = `d-${shortId()}${shortId()}`;
    localStorage.setItem(DEVICE, made);
    return made;
  } catch {
    return `d-${shortId()}`;
  }
}

/** Answers already turned into rows, oldest first (so one that comes back is acknowledged, not made twice). */
function readDone(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(DONE) ?? '[]');
    return Array.isArray(kept) ? kept.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

const done = new Set<string>(readDone());

function remember(id: string) {
  done.add(id);
  const list = [...done];
  if (list.length > REMEMBER) {
    list.slice(0, list.length - REMEMBER).forEach((x) => done.delete(x));
  }
  try {
    localStorage.setItem(DONE, JSON.stringify([...done]));
  } catch {
    /* without it, an answer that came back would make a second row */
  }
}

// ------------------------------------------------------------ answers into rows

interface Answer {
  id: string;
  at: number;
  values: Record<string, string | number | boolean | string[]>;
}

/** The row an answer makes, the way the form view's own Submit makes it. Answers to questions that are gone are dropped. */
function rowOf(dbId: string, values: Answer['values']): { title: string; cells: Record<string, CellValue>; tags: string[] } {
  let title = '';
  let tags: string[] = [];
  const cells: Record<string, CellValue> = {};
  for (const [key, v] of Object.entries(values)) {
    const p: Property | undefined = databases.prop(dbId, key);
    if (!p || !WEB_TYPES.has(p.type)) continue;
    const exists = (id: unknown) => typeof id === 'string' && options(p).some((o) => o.id === id);
    switch (p.type) {
      case 'title':
        if (typeof v === 'string') title = v.trim();
        break;
      case 'tags':
        if (typeof v === 'string') tags = databases.parse(v, p) as string[];
        break;
      case 'text':
      case 'url':
      case 'email':
      case 'phone':
        if (typeof v === 'string' && v.trim()) cells[p.id] = databases.parse(v, p);
        break;
      case 'number': {
        const n = typeof v === 'number' ? v : typeof v === 'string' ? databases.parse(v, p) : null;
        if (typeof n === 'number' && Number.isFinite(n)) cells[p.id] = n;
        break;
      }
      case 'select':
      case 'status':
        if (exists(v)) cells[p.id] = v as string;
        break;
      case 'multiSelect': {
        const ids = (Array.isArray(v) ? v : [v]).filter(exists) as string[];
        if (ids.length) cells[p.id] = ids;
        break;
      }
      case 'date':
        if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) cells[p.id] = { start: v };
        break;
      case 'checkbox':
        if (v === true) cells[p.id] = true;
        break;
    }
  }
  return { title, cells, tags };
}

// ------------------------------------------------------------ the list and the work

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const EVERY = 5 * 60_000;
/** A shown form asks again no sooner than this. */
const SHOWN_GAP = 30_000;

class FormsWeb {
  /** Shared forms by the form view's id in the app. */
  entries = $state.raw<Record<string, WebForm>>({});
  limits = $state<FormLimits>(DEFAULT_LIMITS);
  /** The plan the server counts this account's forms by. */
  plan = $state<PlanName>('free');
  /** The service owner turned this off for this account. */
  blocked = $state(false);
  loaded = $state(false);
  failure = $state<string | null>(null);
  /** The view ids being shared, updated, collected or taken down now. */
  working = $state.raw<Record<string, 'share' | 'collect' | 'unshare'>>({});
  /** Another of the owner's computers is collecting: this one tries later. */
  busy = $state(false);
  #owner: string | null = null;
  #loading: Promise<void> | null = null;
  #queue: Promise<unknown> = Promise.resolve();
  #started = false;
  #shownAt: Record<string, number> = {};

  /** Shared forms, most recently updated first. */
  list = $derived(Object.values(this.entries).sort((a, b) => b.updatedAt - a.updatedAt));

  /** Forms on the web, of how many the plan allows. */
  room = $derived<Room>({ used: this.list.length, limit: this.limits.forms, plan: this.plan });

  entryOf(view: string): WebForm | undefined {
    return this.entries[view];
  }

  /** The form was changed after the web copy was made (on any computer: the server keeps what the web copy was made from). */
  changed(dbId: string, view: DbView): boolean {
    const entry = this.entries[view.id];
    const built = build(dbId, view);
    return !!entry && !!built && entry.digest !== built.digest;
  }

  #mark(view: string, what: 'share' | 'collect' | 'unshare' | null) {
    const next = { ...this.working };
    if (what) next[view] = what;
    else delete next[view];
    this.working = next;
  }

  /** Runs the work one piece at a time, so a collection and a stop never overlap. */
  #run<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(work, work);
    this.#queue = next.catch(() => {});
    return next;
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
      const body = (await (await relay('/forms')).json()) as { forms: WebForm[]; plan?: string; limits?: Partial<FormLimits>; blocked?: boolean };
      this.entries = Object.fromEntries(body.forms.map((f) => [f.view, f]));
      this.limits = { ...DEFAULT_LIMITS, ...body.limits };
      this.plan = body.plan === 'pro' ? 'pro' : 'free';
      this.blocked = body.blocked === true;
      this.failure = null;
      this.loaded = true;
    } catch (e) {
      this.failure = e instanceof PublishError ? e.why : 'failed';
    }
  }

  /** Puts the form on the web, or replaces it there (at the same link, keeping the answers that wait and whether it takes more). */
  async share(dbId: string, view: DbView): Promise<WebForm> {
    if (!publishAvailable() || this.working[view.id]) throw new PublishError('failed');
    this.#mark(view.id, 'share');
    try {
      await this.load();
      const built = build(dbId, view);
      if (!built) throw new PublishError('empty');
      const { left: _left, ...form } = built;
      const open = this.entries[view.id]?.open ?? true;
      const entry = (await (await relay(`/forms/${view.id}`, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ database: dbId, ...form, open }) })).json()) as WebForm;
      this.entries = { ...this.entries, [view.id]: entry };
      void this.load(true);
      return entry;
    } catch (e) {
      if (e instanceof PublishError && e.why === 'blocked') this.blocked = true;
      // No room on the plan: what was shared from elsewhere (or a plan that changed) is read again.
      if (e instanceof PublishError && e.why === 'limit') await this.load(true);
      throw e;
    } finally {
      this.#mark(view.id, null);
    }
  }

  /** Opens or closes the link to answers. The web form's questions stay as they were last shared. */
  async setOpen(view: string, open: boolean): Promise<WebForm> {
    if (!publishAvailable() || this.working[view]) throw new PublishError('failed');
    this.#mark(view, 'share');
    try {
      const entry = (await (await relay(`/forms/${view}/open`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ open }) })).json()) as WebForm;
      this.entries = { ...this.entries, [view]: entry };
      return entry;
    } finally {
      this.#mark(view, null);
    }
  }

  /**
   * Takes the form off the web. The answers still waiting are made into rows first; if another of
   * the owner's computers is collecting just now, nothing is deleted and a PublishError says so.
   */
  unshare(view: string): Promise<void> {
    if (!publishAvailable() || this.working[view]) return Promise.reject(new PublishError('failed'));
    this.#mark(view, 'unshare');
    return this.#run(async () => {
      try {
        await this.load();
        const entry = this.entries[view];
        if (entry && (await this.#collectOne(entry)).busy) throw new PublishError('busy');
        await relay(`/forms/${view}`, { method: 'DELETE' });
        const { [view]: _gone, ...rest } = this.entries;
        this.entries = rest;
        void this.load(true);
      } finally {
        this.#mark(view, null);
      }
    });
  }

  /** Makes rows of one form's waiting answers. */
  async #collectOne(entry: WebForm): Promise<{ made: number; busy: boolean }> {
    const db = entry.database;
    if (!databases.loaded) return { made: 0, busy: false };
    // A database this computer doesn't have may be one that hasn't arrived here yet, and one in the
    // bin may come back: the answers wait on the server, for the computer that has it.
    if (!databases.schemas[db] || store.byId.get(db)?.deletedAt) return { made: 0, busy: false };
    await databases.ensure([db]);
    const device = deviceName();
    let made = 0;
    this.busy = false;
    try {
      return await this.#rounds(db, entry, device, (n) => (made += n));
    } finally {
      if (made) this.#count(db, entry.view, made);
    }
  }

  /** Adds to the form view's count of answers made into rows. It is kept with the view, so every computer shows the same. */
  #count(db: string, viewId: string, made: number) {
    const form = databases.views(db).find((v) => v.id === viewId)?.config.form;
    if (!form) return;
    databases.updateView(db, viewId, { form: { ...$state.snapshot(form), collected: (form.collected ?? 0) + made } });
  }

  async #rounds(db: string, entry: WebForm, device: string, add: (n: number) => void): Promise<{ made: number; busy: boolean }> {
    let made = 0;
    for (let round = 0; round < 50; round++) {
      const got = (await (await relay(`/forms/${entry.view}/collect`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ device }) })).json()) as { answers: Answer[]; more: boolean; busy: boolean };
      if (got.busy) {
        this.busy = true;
        return { made, busy: true };
      }
      const view = databases.views(db).find((v) => v.id === entry.view);
      const taken: string[] = [];
      let stuck = false;
      for (const a of got.answers) {
        if (!done.has(a.id)) {
          const { title, cells, tags } = rowOf(db, a.values);
          const row = await databases.addRow(db, { view, title, cells, tags, undo: false });
          if (!row) {
            stuck = true;
            break;
          }
          remember(a.id);
          made++;
          add(1);
        }
        taken.push(a.id);
      }
      if (taken.length) await relay(`/forms/${entry.view}/collected`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ids: taken }) });
      if (stuck || !got.more || !got.answers.length) break;
    }
    return { made, busy: false };
  }

  #say(made: number, db: string) {
    if (made) ui.toast(t('publish.forms.arrived', { count: made, database: store.byId.get(db)?.title || t('common.untitledDatabase') }));
  }

  /**
   * Collects the waiting answers of one form (a button, or a shown form), or of every form that has
   * some. Throws a PublishError for the first thing that fails; `busy` says another computer holds them.
   */
  collect(view?: string): Promise<{ made: number; busy: boolean }> {
    if (!publishAvailable() || !account.user) return Promise.resolve({ made: 0, busy: false });
    return this.#run(async () => {
      let made = 0;
      let busy = false;
      let first: unknown;
      // The count is the server's, asked again, so what arrived since the list was read is found too.
      await this.load(true);
      const asked = view ? [this.entries[view]] : this.list.filter((f) => f.waiting > 0);
      for (const entry of asked) {
        if (!entry || this.working[entry.view] === 'unshare') continue;
        this.#mark(entry.view, 'collect');
        try {
          const got = await this.#collectOne(entry);
          this.#say(got.made, entry.database);
          made += got.made;
          busy ||= got.busy;
        } catch (e) {
          first ??= e;
        } finally {
          this.#mark(entry.view, null);
        }
      }
      void this.load(true);
      if (first) throw first;
      return { made, busy };
    });
  }

  /** The same, where nobody is waiting for it: a failure is only logged. */
  async #quietly(view?: string) {
    try {
      await this.collect(view);
    } catch (e) {
      console.warn('Forms on the web: could not collect', e);
    }
  }

  /** A shared form's view is on screen: its answers are collected, if it has not just been. */
  shown(view: string) {
    if (!publishAvailable() || !account.user) return;
    const now = Date.now();
    if (now - (this.#shownAt[view] ?? 0) < SHOWN_GAP) return;
    this.#shownAt[view] = now;
    void (async () => {
      await this.load();
      if (this.entries[view]) await this.#quietly(view);
    })();
  }

  /** Collects once soon after start-up and then every few minutes, for as long as the app runs. */
  start() {
    if (this.#started) return;
    this.#started = true;
    const tick = async () => {
      if (!publishAvailable()) return;
      for (let i = 0; i < 50 && !account.ready; i++) await new Promise((resolve) => setTimeout(resolve, 200));
      if (!account.user || !databases.loaded) return;
      // An account with no forms is asked once. One shared since, on another computer, is found when
      // its view, its sheet or Settings is next shown here.
      if (this.loaded && this.#owner === account.user.id && !this.list.length) return;
      await this.#quietly();
    };
    setTimeout(() => void tick(), 3000);
    setInterval(() => void tick(), EVERY);
  }
}

export const formsWeb = new FormsWeb();

/** The words for a failure of the forms' side. */
export function formWhyText(e: unknown): string {
  const why = e instanceof PublishError ? e.why : 'failed';
  switch (why) {
    case 'limit':
      return fullText('forms', (e as PublishError).room ?? formsWeb.room, formsWeb.limits.pro, false);
    case 'busy':
      return t('publish.forms.errors.busy');
    case 'empty':
      return t('publish.forms.errors.empty');
    case 'bad':
      return t('publish.forms.errors.bad');
    case 'closed':
      return t('publish.forms.errors.closed');
    case 'blocked':
      return t('publish.forms.errors.blocked');
    case 'off':
      return t('publish.forms.errors.off');
    case 'signed-out':
      return t('publish.forms.errors.signedOut');
    default:
      return whyText(e);
  }
}
