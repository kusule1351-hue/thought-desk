/**
 * A database's form on the web: what the app says the form is (`parseForm`), the page that asks
 * its questions (`formHtml`), and what someone answered, checked against the form (`readAnswers`).
 *
 * The page is plain HTML: a form that posts to its own address, with no script. So what can be
 * checked before sending is checked by the browser itself (required, an email's or a web address's
 * shape, a number's limits), and everything is checked again here: a page that comes back with
 * errors says what is wrong under each question, keeping what was typed. As with published pages,
 * nothing the app or an answerer sent becomes markup: every label, option and answer is escaped,
 * and the tags are this file's own. The kinds of question are the kinds of property a database's
 * form view can ask for (the app's FORM_TYPES), less the ones that point into the app: files,
 * relations and courses.
 *
 * The words the page adds of its own (errors, "(required)", the defaults) are English, like every
 * page this address serves; the form's own words are its owner's.
 */

import { esc } from './render';
import { shell } from './template';

export type FieldType = 'title' | 'text' | 'number' | 'select' | 'multiSelect' | 'status' | 'date' | 'checkbox' | 'url' | 'email' | 'phone' | 'tags';

const TYPES = new Set<FieldType>(['title', 'text', 'number', 'select', 'multiSelect', 'status', 'date', 'checkbox', 'url', 'email', 'phone', 'tags']);
/** Kinds answered by picking from the form's own choices. */
const CHOICES = new Set<FieldType>(['select', 'multiSelect', 'status']);
/** Kinds answered by typing in a field, which may show a placeholder. */
const TYPED = new Set<FieldType>(['title', 'text', 'number', 'url', 'email', 'phone', 'tags']);

export interface Choice {
  /** The option's id in the app: what an answer holds. */
  id: string;
  name: string;
}

export interface Field {
  /** The property's id in the app: what an answer is kept under. */
  key: string;
  type: FieldType;
  /** The question as asked: the owner's words, or the property's name. */
  label: string;
  required: boolean;
  choices: Choice[];
  /** A line under the question; empty for none. */
  help: string;
  /** What an empty field shows; empty for the kind's own. */
  placeholder: string;
  /** A number's least and most; null for no limit. */
  min: number | null;
  max: number | null;
}

export interface FormDef {
  title: string;
  intro: string;
  /** What the button says; empty for "Submit". */
  submit: string;
  fields: Field[];
  /** What the page after sending says; empty for the default thanks. */
  thanks: string;
  /** Whether that page offers to send another answer. */
  again: boolean;
}

/** What one question was answered with: text, a number, yes, one choice's id or several, a date as YYYY-MM-DD. */
export type Answer = string | number | boolean | string[];

export const MAX_FIELDS = 50;
export const MAX_CHOICES = 200;
const MAX_LABEL = 300;
const MAX_INTRO = 2000;
const MAX_HELP = 500;
const MAX_PLACEHOLDER = 150;
/** The longest answer to a question that takes a line, and to one that takes a paragraph. */
const MAX_LINE = 500;
const MAX_TEXT = 5000;
/** An id from the app, a property's or an option's: it names a form field, so only what is safe as one. */
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * The field a person never sees or fills in (it is off the page, out of the tab order and hidden
 * from screen readers), and a form-filling robot often does. An answer with it filled in is thanked
 * for and dropped. Not a question's name: those all start "q-".
 */
export const TRAP = 'website';

/** The form was not one (400). */
export class BadForm extends Error {}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const limit = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e15 ? v : null);

/** The form as the app sent it, checked; throws a BadForm for anything that isn't one. */
export function parseForm(sent: unknown): FormDef {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) throw new BadForm('Not a form');
  const { title, intro, submit, fields, thanks, again } = sent as Record<string, unknown>;
  if (!Array.isArray(fields) || fields.length === 0) throw new BadForm('A form needs a question');
  if (fields.length > MAX_FIELDS) throw new BadForm('Too many questions');
  const seen = new Set<string>();
  const list = fields.map((f): Field => {
    if (typeof f !== 'object' || f === null) throw new BadForm('A question is not an object');
    const { key, type, label, required, choices, help, placeholder, min, max } = f as Record<string, unknown>;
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
    const number = type === 'number';
    const least = number ? limit(min) : null;
    const most = number ? limit(max) : null;
    if (least !== null && most !== null && least > most) throw new BadForm('A number question’s least is more than its most');
    return {
      key,
      type: type as FieldType,
      label: str(label, MAX_LABEL),
      required: required === true,
      choices: picked,
      help: str(help, MAX_HELP),
      placeholder: TYPED.has(type as FieldType) ? str(placeholder, MAX_PLACEHOLDER) : '',
      min: least,
      max: most,
    };
  });
  return { title: str(title, MAX_LABEL), intro: str(intro, MAX_INTRO), submit: str(submit, 60), fields: list, thanks: str(thanks, MAX_INTRO), again: again !== false };
}

/**
 * A form as it was kept, by this version of the server or an older one: what an older one didn't
 * keep (help, placeholders, limits, the thanks) is given its default, which is how those forms
 * always looked.
 */
export function keptForm(def: unknown): FormDef {
  const d = (typeof def === 'object' && def !== null ? def : {}) as Partial<Record<keyof FormDef, unknown>>;
  const text = (v: unknown) => (typeof v === 'string' ? v : '');
  const fields = (Array.isArray(d.fields) ? d.fields : []).map((raw): Field => {
    const f = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<Record<keyof Field, unknown>>;
    return {
      key: text(f.key),
      type: f.type as FieldType,
      label: text(f.label),
      required: f.required === true,
      choices: Array.isArray(f.choices) ? (f.choices as Choice[]) : [],
      help: text(f.help),
      placeholder: text(f.placeholder),
      min: limit(f.min),
      max: limit(f.max),
    };
  });
  return { title: text(d.title), intro: text(d.intro), submit: text(d.submit), fields: fields.filter((f) => f.key && TYPES.has(f.type)), thanks: text(d.thanks), again: d.again !== false };
}

const name = (f: Field) => `q-${f.key}`;

/** A number as the page writes it: 1000, 2.5, -3. */
const num = (n: number) => String(n);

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
      // Required, a box is one that must be ticked ("I agree").
      if (one) out.values[f.key] = true;
      else if (f.required) bad('Check this box to send your answer');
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
        const { min, max } = f;
        if (!Number.isFinite(n)) bad('Enter a number');
        else if ((min !== null && n < min) || (max !== null && n > max)) {
          bad(min !== null && max !== null ? `Enter a number from ${num(min)} to ${num(max)}` : min !== null ? `Enter ${num(min)} or more` : `Enter ${num(max!)} or less`);
        } else out.values[f.key] = n;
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

/** Whether an answer filled in the field nobody sees (`TRAP`). */
export const caught = (data: FormData): boolean => {
  const v = data.get(TRAP);
  return typeof v === 'string' && v.trim() !== '';
};

/** A form question's own words, or "Question" when it has none. */
const labelOf = (f: Field) => f.label || 'Question';

function question(f: Field, typed: string[], error: string): string {
  const id = name(f);
  const label = esc(labelOf(f));
  const star = f.required ? '<span class="req"> (required)</span>' : '';
  const need = f.required ? ' required' : '';
  const help = f.help ? `<p class="help" id="${id}-help">${esc(f.help)}</p>` : '';
  const problem = error ? `<p class="error" id="${id}-error">${esc(error)}</p>` : '';
  const about = [f.help ? `${id}-help` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ');
  const says = `${about ? ` aria-describedby="${about}"` : ''}${error ? ' aria-invalid="true"' : ''}`;
  const cls = `q${error ? ' bad' : ''}`;
  const value = esc(typed[0] ?? '');
  const hint = f.placeholder || (f.type === 'url' ? 'https://' : '');
  const placeholder = hint ? ` placeholder="${esc(hint)}"` : '';
  const line = (type: string, extra = '') => `<div class="${cls}"><label for="${id}">${label}${star}</label>${help}<input type="${type}" id="${id}" name="${id}" value="${value}"${extra}${placeholder}${need}${says}>${problem}</div>`;

  switch (f.type) {
    case 'title':
    case 'tags':
      return line('text', ' maxlength="500"');
    case 'phone':
      return line('tel', ' maxlength="500" autocomplete="tel"');
    case 'email':
      return line('email', ' maxlength="254" autocomplete="email"');
    case 'url':
      return line('url', ' maxlength="2048"');
    case 'number': {
      // Checked by the browser too, before sending; a number in any form ("1,5") is still read here.
      const min = f.min !== null ? ` min="${num(f.min)}"` : '';
      const max = f.max !== null ? ` max="${num(f.max)}"` : '';
      return line('number', ` step="any" inputmode="decimal"${min}${max}`);
    }
    case 'date':
      return line('date');
    case 'text':
      return `<div class="${cls}"><label for="${id}">${label}${star}</label>${help}<textarea id="${id}" name="${id}" maxlength="5000"${placeholder}${need}${says}>${value}</textarea>${problem}</div>`;
    case 'checkbox':
      // The words in one span, so "(required)" follows them as in a sentence, not as the row's next item.
      return `<div class="${cls}"><label class="choice"><input type="checkbox" id="${id}" name="${id}" value="yes"${typed.length ? ' checked' : ''}${need}${says}><span>${label}${star}</span></label>${help}${problem}</div>`;
    case 'select':
    case 'status':
      // A handful of choices are all in view; a long list folds into a menu.
      if (f.choices.length > 7) {
        const options = f.choices.map((c) => `<option value="${esc(c.id)}"${typed[0] === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('');
        return `<div class="${cls}"><label for="${id}">${label}${star}</label>${help}<select id="${id}" name="${id}"${need}${says}><option value=""></option>${options}</select>${problem}</div>`;
      }
      return `<fieldset class="${cls}" id="${id}"${says}><legend>${label}${star}</legend>${help}${f.choices
        .map((c) => `<label class="choice"><input type="radio" name="${id}" value="${esc(c.id)}"${typed[0] === c.id ? ' checked' : ''}${need}>${esc(c.name)}</label>`)
        .join('')}${problem}</fieldset>`;
    case 'multiSelect':
      return `<fieldset class="${cls}" id="${id}"${says}><legend>${label}${star}</legend>${help}${f.choices
        .map((c) => `<label class="choice"><input type="checkbox" name="${id}" value="${esc(c.id)}"${typed.includes(c.id) ? ' checked' : ''}>${esc(c.name)}</label>`)
        .join('')}${problem}</fieldset>`;
  }
}

function heading(def: FormDef): string {
  return `<header>\n<h1>${esc(def.title || 'Form')}</h1>\n</header>\n${paragraphs(def.intro, 'intro')}`;
}

/** Text the owner typed, a paragraph to each line; empty for none. */
function paragraphs(text: string, cls: string, lang = ''): string {
  if (!text) return '';
  return `<div class="${cls}"${lang ? ` lang="${lang}"` : ''}>${text
    .split(/\n+/)
    .map((l) => `<p>${esc(l)}</p>`)
    .join('')}</div>`;
}

/** Above the questions when some answers came back wrong: how many, each a link to its question. */
function summary(def: FormDef, errors: Record<string, string>): string {
  const wrong = def.fields.filter((f) => errors[f.key]);
  if (!wrong.length) return '';
  const head = wrong.length === 1 ? 'Please check 1 answer.' : `Please check ${wrong.length} answers.`;
  return `<div class="summary" role="alert" lang="en"><p>${head}</p><ul>${wrong.map((f) => `<li><a href="#${name(f)}">${esc(labelOf(f))}</a></li>`).join('')}</ul></div>\n`;
}

/** The field nobody sees (`TRAP`): off the page, never tabbed to, not read out, never filled in by a browser. */
const trap = `<div class="hp" aria-hidden="true"><label for="hp-${TRAP}">Leave this empty</label><input type="text" id="hp-${TRAP}" name="${TRAP}" value="" tabindex="-1" autocomplete="off"></div>`;

/** The form, to fill in. `read`: what was sent and what was wrong with it, when it is shown again. */
export function formHtml(def: FormDef, url: string, action: string, read?: Read): string {
  const questions = def.fields.map((f) => question(f, read?.typed[f.key] ?? [], read?.errors[f.key] ?? '')).join('\n');
  const main = `<main class="form-page">\n${heading(def)}\n${summary(def, read?.errors ?? {})}<form method="post" action="${esc(action)}">\n${questions}\n${trap}\n<button type="submit">${esc(def.submit || 'Submit')}</button>\n</form>\n</main>`;
  return shell(def.title || 'Form', '', main, url, true);
}

/** A tick in a circle, drawn in the text's colour. */
const TICK = '<svg class="mark" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.25" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M7.6 12.3l3 3 5.8-6.2" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** After an answer was sent: the owner's thanks, or the page's own. */
export function thanksHtml(def: FormDef, url: string, action: string): string {
  const said = def.thanks ? paragraphs(def.thanks, 'after') : paragraphs('Thanks. Your answer was sent.', 'after', 'en');
  const again = def.again ? `\n<p class="again" lang="en"><a href="${esc(action)}">Send another answer</a></p>` : '';
  const main = `<main class="form-page done">\n${TICK}\n<header>\n<h1>${esc(def.title || 'Form')}</h1>\n</header>\n${said}${again}\n</main>`;
  return shell(def.title || 'Form', '', main, url, true);
}

/** A form that takes no answers now: its owner closed it, or more answers wait than it may hold. */
export function closedHtml(def: FormDef, url: string): string {
  const main = `<main class="form-page done">\n<header>\n<h1>${esc(def.title || 'Form')}</h1>\n</header>\n<div class="after" lang="en"><p>This form isn’t taking answers right now.</p><p class="quiet">Its owner may open it again later.</p></div>\n</main>`;
  return shell(def.title || 'Form', '', main, url, true);
}
