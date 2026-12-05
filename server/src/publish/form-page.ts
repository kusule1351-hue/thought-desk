/**
 * A database's form on the web: what the app says the form is (`parseForm`), the page that asks
 * its questions (`formHtml`), and what someone answered, checked against the form (`readAnswers`).
 *
 * The page is plain HTML: a form that posts to its own address, with no script. As with published
 * pages, nothing the app or an answerer sent becomes markup: every label, option and answer is
 * escaped, and the tags are this file's own. The kinds of question are the kinds of property a
 * database's form view can ask for (the app's FORM_TYPES), less the ones that point into the app:
 * files, relations and courses.
 */

import { esc } from './render';
import { shell } from './template';

export type FieldType = 'title' | 'text' | 'number' | 'select' | 'multiSelect' | 'status' | 'date' | 'checkbox' | 'url' | 'email' | 'phone' | 'tags';

const TYPES = new Set<FieldType>(['title', 'text', 'number', 'select', 'multiSelect', 'status', 'date', 'checkbox', 'url', 'email', 'phone', 'tags']);
/** Kinds answered by picking from the form's own choices. */
const CHOICES = new Set<FieldType>(['select', 'multiSelect', 'status']);

export interface Choice {
  /** The option's id in the app: what an answer holds. */
  id: string;
  name: string;
}

export interface Field {
  /** The property's id in the app: what an answer is kept under. */
  key: string;
  type: FieldType;
  label: string;
  required: boolean;
  choices: Choice[];
}

export interface FormDef {
  title: string;
  intro: string;
  /** What the button says; empty for "Submit". */
  submit: string;
  fields: Field[];
}

/** What one question was answered with: text, a number, yes, one choice's id or several, a date as YYYY-MM-DD. */
export type Answer = string | number | boolean | string[];

export const MAX_FIELDS = 50;
export const MAX_CHOICES = 200;
const MAX_LABEL = 300;
const MAX_INTRO = 2000;
/** The longest answer to a question that takes a line, and to one that takes a paragraph. */
const MAX_LINE = 500;
const MAX_TEXT = 5000;
/** An id from the app, a property's or an option's: it names a form field, so only what is safe as one. */
const KEY = /^[A-Za-z0-9_-]{1,64}$/;

/** The form was not one (400). */
export class BadForm extends Error {}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** The form as the app sent it, checked; throws a BadForm for anything that isn't one. */
export function parseForm(sent: unknown): FormDef {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) throw new BadForm('Not a form');
  const { title, intro, submit, fields } = sent as Record<string, unknown>;
  if (!Array.isArray(fields) || fields.length === 0) throw new BadForm('A form needs a question');
  if (fields.length > MAX_FIELDS) throw new BadForm('Too many questions');
  const seen = new Set<string>();
  const list = fields.map((f): Field => {
    if (typeof f !== 'object' || f === null) throw new BadForm('A question is not an object');
    const { key, type, label, required, choices } = f as Record<string, unknown>;
    if (typeof key !== 'string' || !KEY.test(key) || seen.has(key)) throw new BadForm('A question needs an id of its own');
    seen.add(key);
    if (typeof type !== 'string' || !TYPES.has(type as FieldType)) throw new BadForm('A question of a kind a form on the web cannot ask');
    const picked: Choice[] = [];
    if (CHOICES.has(type as FieldType)) {
      if (!Array.isArray(choices) || choices.length > MAX_CHOICES) throw new BadForm('A question to choose from needs its choices');
      const ids = new Set<string>();
      for (const c of choices) {
        const { id, name } = (typeof c === 'object' && c !== null ? c : {}) as Record<string, unknown>;
        if (typeof id !== 'string' || !KEY.test(id) || ids.has(id)) throw new BadForm('A choice needs an id of its own');
        ids.add(id);
        picked.push({ id, name: str(name, MAX_LABEL) });
      }
    }
    return { key, type: type as FieldType, label: str(label, MAX_LABEL), required: required === true, choices: picked };
  });
  return { title: str(title, MAX_LABEL), intro: str(intro, MAX_INTRO), submit: str(submit, 60), fields: list };
}

const name = (f: Field) => `q-${f.key}`;

export interface Read {
  /** The answers that were given and are what their question asks for, by the question's key. */
  values: Record<string, Answer>;
  /** What is wrong with an answer, by the question's key. */
  errors: Record<string, string>;
  /** What was typed or picked, as it was sent, to show again with the errors. */
  typed: Record<string, string[]>;
}

/** What someone sent to a form, checked against it. Nothing in `values` is anything the form didn't ask for. */
export function readAnswers(def: FormDef, data: FormData): Read {
  const out: Read = { values: {}, errors: {}, typed: {} };
  for (const f of def.fields) {
    const raw = data
      .getAll(name(f))
      .filter((v): v is string => typeof v === 'string')
      .map((v) => v.trim().slice(0, MAX_TEXT))
      .filter(Boolean)
      .slice(0, MAX_CHOICES);
    out.typed[f.key] = raw;
    const one = raw[0] ?? '';
    const bad = (why: string) => void (out.errors[f.key] = why);

    if (f.type === 'checkbox') {
      if (one) out.values[f.key] = true;
      continue;
    }
    if (!one) {
      if (f.required) bad('Answer this question');
      continue;
    }
    switch (f.type) {
      case 'title':
      case 'phone':
      case 'tags':
        out.values[f.key] = one.slice(0, MAX_LINE);
        break;
      case 'text':
        out.values[f.key] = one;
        break;
      case 'number': {
        // "1,5" is a number where a comma is the decimal mark.
        const n = Number(/^-?\d+,\d+$/.test(one) ? one.replace(',', '.') : one);
        if (Number.isFinite(n)) out.values[f.key] = n;
        else bad('Enter a number');
        break;
      }
      case 'select':
      case 'status':
        if (f.choices.some((c) => c.id === one)) out.values[f.key] = one;
        else bad('Choose one of the options');
        break;
      case 'multiSelect': {
        const picked = [...new Set(raw)].filter((id) => f.choices.some((c) => c.id === id));
        if (picked.length) out.values[f.key] = picked;
        else bad('Choose from the options');
        break;
      }
      case 'date': {
        const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(one);
        const real = day && new Date(`${one}T00:00:00Z`).toISOString().startsWith(one);
        if (real) out.values[f.key] = one;
        else bad('Enter a date');
        break;
      }
      case 'url': {
        let href = '';
        try {
          const url = new URL(one);
          if (url.protocol === 'https:' || url.protocol === 'http:') href = url.href;
        } catch {
          /* not an address */
        }
        if (href && href.length <= 2048) out.values[f.key] = href;
        else bad('Enter a web address that starts with https://');
        break;
      }
      case 'email':
        if (one.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(one)) out.values[f.key] = one;
        else bad('Enter an email address');
        break;
    }
  }
  return out;
}

function question(f: Field, typed: string[], error: string): string {
  const id = name(f);
  const label = esc(f.label || 'Question');
  const star = f.required && f.type !== 'checkbox' ? '<span class="req"> (required)</span>' : '';
  const need = f.required ? ' required' : '';
  const problem = error ? `<p class="error" id="${id}-error">${esc(error)}</p>` : '';
  const says = error ? ` aria-describedby="${id}-error" aria-invalid="true"` : '';
  const cls = `q${error ? ' bad' : ''}`;
  const value = esc(typed[0] ?? '');
  const line = (type: string, extra = '') => `<div class="${cls}"><label for="${id}">${label}${star}</label><input type="${type}" id="${id}" name="${id}" value="${value}"${extra}${need}${says}>${problem}</div>`;

  switch (f.type) {
    case 'title':
    case 'tags':
      return line('text', ' maxlength="500"');
    case 'phone':
      return line('tel', ' maxlength="500" autocomplete="tel"');
    case 'email':
      return line('email', ' maxlength="254" autocomplete="email"');
    case 'url':
      return line('url', ' maxlength="2048" placeholder="https://"');
    case 'number':
      return line('text', ' inputmode="decimal" maxlength="40"');
    case 'date':
      return line('date');
    case 'text':
      return `<div class="${cls}"><label for="${id}">${label}${star}</label><textarea id="${id}" name="${id}" maxlength="5000"${need}${says}>${value}</textarea>${problem}</div>`;
    case 'checkbox':
      return `<div class="${cls}"><label class="choice"><input type="checkbox" name="${id}" value="yes"${typed.length ? ' checked' : ''}>${label}</label>${problem}</div>`;
    case 'select':
    case 'status':
      // A handful of choices are all in view; a long list folds into a menu.
      if (f.choices.length > 7) {
        const options = f.choices.map((c) => `<option value="${esc(c.id)}"${typed[0] === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
        return `<div class="${cls}"><label for="${id}">${label}${star}</label><select id="${id}" name="${id}"${need}${says}><option value=""></option>${options}</select>${problem}</div>`;
      }
      return `<fieldset class="${cls}"${says}><legend>${label}${star}</legend>${f.choices
        .map((c) => `<label class="choice"><input type="radio" name="${id}" value="${esc(c.id)}"${typed[0] === c.id ? ' checked' : ''}${need}>${esc(c.name)}</label>`)
        .join('')}${problem}</fieldset>`;
    case 'multiSelect':
      return `<fieldset class="${cls}"${says}><legend>${label}${star}</legend>${f.choices
        .map((c) => `<label class="choice"><input type="checkbox" name="${id}" value="${esc(c.id)}"${typed.includes(c.id) ? ' checked' : ''}>${esc(c.name)}</label>`)
        .join('')}${problem}</fieldset>`;
  }
}

function heading(def: FormDef): string {
  const intro = def.intro
    ? `<div class="intro">${def.intro
        .split(/\n+/)
        .map((l) => `<p>${esc(l)}</p>`)
        .join('')}</div>`
    : '';
  return `<header>\n<h1>${esc(def.title || 'Form')}</h1>\n</header>\n${intro}`;
}

/** The form, to fill in. `read`: what was sent and what was wrong with it, when it is shown again. */
export function formHtml(def: FormDef, url: string, action: string, read?: Read): string {
  const questions = def.fields.map((f) => question(f, read?.typed[f.key] ?? [], read?.errors[f.key] ?? '')).join('\n');
  const main = `<main>\n${heading(def)}\n<form method="post" action="${esc(action)}">\n${questions}\n<button type="submit">${esc(def.submit || 'Submit')}</button>\n</form>\n</main>`;
  return shell(def.title || 'Form', '', main, url);
}

/** After an answer was sent. */
export function thanksHtml(def: FormDef, url: string, action: string): string {
  const main = `<main lang="en">\n<header>\n<h1>${esc(def.title || 'Form')}</h1>\n</header>\n<p class="after">Thanks. Your answer was sent.</p>\n<p><a href="${esc(action)}">Send another answer</a></p>\n</main>`;
  return shell(def.title || 'Form', '', main, url);
}

/** A form that takes no answers now: its owner closed it, or more answers wait than it may hold. */
export function closedHtml(def: FormDef, url: string): string {
  const main = `<main lang="en">\n<header>\n<h1>${esc(def.title || 'Form')}</h1>\n</header>\n<p class="after">This form isn’t taking answers right now.</p>\n</main>`;
  return shell(def.title || 'Form', '', main, url);
}
