<script lang="ts">
  /**
   * A form: a quick way to add a row, one question per property. Submit
   * adds the row (from the view's template, running automations) and the
   * form clears for the next one. "Edit form" chooses, orders (by dragging,
   * or the arrows) and requires the questions, and words each one: its own
   * question, help, placeholder and a number's limits. Shared to the web
   * (forms-web.svelte.ts), the same words and checks go with it, and so does
   * what the page after sending says.
   */
  import { tick } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Popover from './Popover.svelte';
  import DatePicker from './DatePicker.svelte';
  import RelationPicker from './RelationPicker.svelte';
  import Switch from '../ui/Switch.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import { colorVar } from '../colors';
  import { databases, FORM_TYPES } from '../databases.svelte';
  import { library } from '../library.svelte';
  import { planner } from '../planner.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';
  import { publishAvailable } from '../publish-flag';
  import { askedOnWeb, formsWeb, questionOf } from '../forms-web.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import { formatDateValue, options, typeInfo } from './schema';
  import type { CellValue, DateValue, DbRow, DbView, FormField, Property } from '../types';

  let { dbId, view }: { dbId: string; view: DbView } = $props();

  type Form = NonNullable<DbView['config']['form']>;
  const form = $derived<Form>(view.config.form ?? { fields: [] });
  /** The questions shown, each with its place in the form's list (`index`) and its words (`q`). */
  const fields = $derived(
    form.fields.flatMap((f, index) => {
      const p = databases.prop(dbId, f.prop);
      return p && FORM_TYPES.has(p.type) ? [{ prop: p, required: !!f.required, field: f, index, q: questionOf(f, p) }] : [];
    }),
  );
  /** The database's name, for what Submit does ("Adds a row to …"). */
  const dbTitle = $derived(store.byId.get(dbId)?.title || t('common.untitledDatabase'));
  /** The form's title when it has none of its own: the database's name, else "Untitled form" (shown, never stored). */
  const formTitle = $derived(store.byId.get(dbId)?.title || t('dbViews.form.untitled'));

  // A form on the web: its waiting answers are collected when its view is shown.
  $effect(() => {
    const id = view.id;
    if (publishAvailable()) formsWeb.shown(id);
  });

  /** Typed answers (text, numbers, links, tags) and picked ones (choices, dates…). */
  let texts = $state<Record<string, string>>({});
  let values = $state<Record<string, CellValue>>({});
  let errors = $state<Record<string, string>>({});
  let sent = $state.raw<DbRow | null>(null);
  let busy = $state(false);
  let editing = $state(false);
  let picker = $state<{ prop: Property; anchor: Element } | null>(null);
  let introEl = $state<HTMLTextAreaElement>();

  /**
   * Fits the note's field to its text, so it reads as plain text, not a box: when typed in, when the
   * text changes from elsewhere (the parameter), and when the field gets narrower or wider.
   */
  function autosize(el: HTMLTextAreaElement, _text?: string) {
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    let width = el.clientWidth;
    const resized = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    fit();
    el.addEventListener('input', fit);
    resized.observe(el);
    return {
      // Measured once the new text is in the field.
      update: () => void tick().then(fit),
      destroy: () => {
        el.removeEventListener('input', fit);
        resized.disconnect();
      },
    };
  }

  const TYPED = new Set(['title', 'text', 'number', 'url', 'email', 'phone', 'tags']);
  const draft = $derived<DbRow>({ id: '__form', dbId, sortKey: '', number: 0, cells: values });

  function answered(p: Property): boolean {
    if (TYPED.has(p.type)) return !!(texts[p.id] ?? '').trim();
    const v = values[p.id];
    return v !== undefined && v !== null && v !== false && !(Array.isArray(v) && !v.length);
  }

  /** The shape of an email address the web form takes too (server/src/publish/form-page.ts). */
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const isUrl = (s: string) => {
    try {
      return !!new URL(s);
    } catch {
      return false;
    }
  };
  /** What a number question says when the number is outside its limits. */
  const outside = (min: number | null, max: number | null) =>
    min !== null && max !== null
      ? t('dbViews.form.between', { min: fmt.number(min), max: fmt.number(max) })
      : min !== null
        ? t('dbViews.form.atLeast', { min: fmt.number(min) })
        : t('dbViews.form.atMost', { max: fmt.number(max ?? 0) });

  async function submit() {
    if (busy) return;
    const next: Record<string, string> = {};
    const cells: Record<string, CellValue> = {};
    let title = '';
    let tagList: string[] = [];
    for (const { prop: p, required, q } of fields) {
      // Required, a yes-or-no question is one that must be turned on ("I agree"), as on the web.
      if (required && !answered(p)) {
        next[p.id] = p.type === 'checkbox' ? t('dbViews.form.mustBeOn') : t('dbViews.form.answerRequired');
        continue;
      }
      if (p.type === 'title') title = (texts[p.id] ?? '').trim();
      else if (p.type === 'tags') tagList = databases.parse(texts[p.id] ?? '', p) as string[];
      else if (TYPED.has(p.type)) {
        const raw = texts[p.id] ?? '';
        if (!raw.trim()) continue;
        const v = databases.parse(raw, p);
        if (p.type === 'number' && v === null) next[p.id] = t('dbViews.form.notANumber', { text: raw.trim() });
        else if (p.type === 'number' && ((q.min !== null && (v as number) < q.min) || (q.max !== null && (v as number) > q.max))) next[p.id] = outside(q.min, q.max);
        else if (p.type === 'email' && !EMAIL.test(raw.trim())) next[p.id] = t('dbViews.form.notAnEmail');
        else if (p.type === 'url' && !isUrl(raw.trim())) next[p.id] = t('dbViews.form.notAUrl');
        else cells[p.id] = v;
      } else if (answered(p)) cells[p.id] = $state.snapshot(values[p.id]) as CellValue;
    }
    errors = next;
    if (Object.keys(next).length) {
      await tick();
      document.querySelector('.form .q.bad input, .form .q.bad textarea, .form .q.bad button')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    busy = true;
    const row = await databases.addRow(dbId, { view, title, cells, tags: tagList });
    busy = false;
    if (!row) return;
    sent = row;
    texts = {};
    values = {};
  }

  // ------------------------------------------------------------- editing

  function patch(p: Partial<Form>) {
    databases.updateView(dbId, view.id, { form: { ...$state.snapshot(form), ...p } });
  }

  function setField(i: number, f: Partial<Form['fields'][number]>) {
    patch({ fields: form.fields.map((x, j) => (j === i ? { ...x, ...f } : x)) });
  }

  function moveField(i: number, by: number) {
    const list = [...form.fields];
    const j = i + by;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    patch({ fields: list });
  }

  /** Moves the question at `from` to just before the one now at `to` (the list's length: last). */
  function moveTo(from: number, to: number) {
    const list = [...form.fields];
    const [moved] = list.splice(from, 1);
    const at = to > from ? to - 1 : to;
    if (at === from) return;
    list.splice(at, 0, moved);
    patch({ fields: list });
  }

  // Dragging a question by its handle: where it came from, and the line it would land on.
  let dragFrom = $state<number | null>(null);
  let dropAt = $state<{ index: number; side: 'before' | 'after' } | null>(null);

  function dragStart(e: DragEvent, index: number, label: string) {
    dragFrom = index;
    if (!e.dataTransfer) return;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', label);
    // The whole question follows the pointer, not only its handle.
    const q = (e.currentTarget as HTMLElement).closest('.q');
    if (q) e.dataTransfer.setDragImage(q, 24, 20);
  }

  function dragOver(e: DragEvent, index: number) {
    if (dragFrom === null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    dropAt = { index, side: e.clientY < r.top + r.height / 2 ? 'before' : 'after' };
  }

  function drop(e: DragEvent) {
    e.preventDefault();
    if (dragFrom !== null && dropAt) moveTo(dragFrom, dropAt.index + (dropAt.side === 'after' ? 1 : 0));
    dragEnd();
  }

  function dragEnd() {
    dragFrom = null;
    dropAt = null;
  }

  /** The question whose settings are open: its property's id, and the button they hang from. */
  let settingsFor = $state<{ prop: string; anchor: Element } | null>(null);
  const settings = $derived(settingsFor ? fields.find((f) => f.prop.id === settingsFor?.prop) : undefined);

  /** A number limit as typed: empty is no limit; what isn't a number leaves it as it was. */
  function setLimit(index: number, which: 'min' | 'max', el: HTMLInputElement) {
    if (el.value.trim() === '') setField(index, { [which]: null });
    else if (Number.isFinite(el.valueAsNumber)) setField(index, { [which]: el.valueAsNumber });
  }

  /** The two limits contradict each other, so neither is used (questionOf). */
  const crossed = (f: FormField) => typeof f.min === 'number' && typeof f.max === 'number' && f.min > f.max;

  const unused = $derived(databases.props(dbId).filter((p) => FORM_TYPES.has(p.type) && !form.fields.some((f) => f.prop === p.id)));

  function addQuestion(e: MouseEvent) {
    ui.openMenuAt(
      e.currentTarget as Element,
      unused.length
        ? unused.map((p) => ({ label: p.name, icon: typeInfo(p.type).icon, action: () => patch({ fields: [...form.fields, { prop: p.id }] }) }))
        : [{ header: t('dbViews.form.allPropertiesUsed') }],
    );
  }

  function toggle(p: Property, id: string) {
    if (p.type === 'multiSelect') {
      const cur = Array.isArray(values[p.id]) ? (values[p.id] as string[]) : [];
      values[p.id] = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    } else values[p.id] = values[p.id] === id ? null : id;
    delete errors[p.id];
  }

  function addFiles(e: MouseEvent, p: Property) {
    const cur = Array.isArray(values[p.id]) ? (values[p.id] as string[]) : [];
    ui.pickFile(e.currentTarget as Element, (files) => (values[p.id] = [...cur, ...files.map((f) => f.id)]), { exclude: cur, multiple: true });
  }

  const inputType = (p: Property) => (p.type === 'email' ? 'email' : p.type === 'url' ? 'url' : p.type === 'phone' ? 'tel' : 'text');
  const placeholder = (p: Property) =>
    p.type === 'tags'
      ? t('dbViews.form.tagsPlaceholder')
      : p.type === 'number'
        ? '0'
        : p.type === 'url'
          ? 'https://'
          : p.type === 'title'
            ? t('common.name')
            : t('dbViews.form.answerPlaceholder');

  /** The heading once a row is added: its title, if it was given one. */
  const addedHeading = (row: DbRow) => {
    const title = store.byId.get(row.id)?.title;
    return title ? t('dbViews.form.addedTitle', { title, database: dbTitle }) : t('dbViews.form.added', { database: dbTitle });
  };

  /** A relation question before rows are picked: the database they come from. */
  const linkHint = (p: Property) => {
    const title = store.byId.get(p.config.database ?? '')?.title;
    return title ? t('dbViews.form.linkTo', { database: title }) : t('dbViews.form.linkToRows');
  };
</script>

<div class="form-wrap">
  <div class="form" class:editing>
    <div class="top">
      <!-- The title and note are edited in place: text that shows a field only when pointed at or typed in. -->
      <div class="heading">
        {#if editing}
          <input
            class="f-title-input"
            value={form.title ?? ''}
            placeholder={formTitle}
            oninput={(e) => patch({ title: (e.currentTarget as HTMLInputElement).value })}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                introEl?.focus();
              }
            }}
            aria-label={t('dbViews.form.titleLabel')}
          />
          <textarea
            class="f-intro-input"
            rows="1"
            bind:this={introEl}
            value={form.intro ?? ''}
            use:autosize={form.intro}
            placeholder={t('dbViews.form.introPlaceholder')}
            oninput={(e) => patch({ intro: (e.currentTarget as HTMLTextAreaElement).value })}
            aria-label={t('dbViews.form.introLabel')}
          ></textarea>
        {:else}
          <h2 class="f-title">{form.title || formTitle}</h2>
          {#if form.intro}<p class="f-intro">{form.intro}</p>{/if}
        {/if}
      </div>
      <div class="top-actions">
        {#if publishAvailable()}
          <button class="icon-btn" onclick={() => (ui.shareFormSheet = { dbId, viewId: view.id })} aria-label={t('publish.forms.button')} data-tip={t('publish.forms.button')}>
            <Icon name="globe" size={16} />
          </button>
        {/if}
        {#if editing}
          <button class="btn small primary" onclick={() => (editing = false)}>{t('common.actions.done')}</button>
        {:else}
          <button class="btn small" onclick={() => (editing = true)}>
            <Icon name="pencil" size={13} />
            {t('dbViews.form.edit')}
          </button>
        {/if}
      </div>
    </div>

    {#if sent && !editing}
      <div class="sent">
        <span class="sent-icon"><Icon name="check" size={20} stroke={2.4} /></span>
        <h3>{addedHeading(sent)}</h3>
        <div class="sent-actions">
          <button class="btn small primary" onclick={() => (sent = null)}>{t('dbViews.form.addAnother')}</button>
          <button class="btn small raised" onclick={() => sent && store.open(sent.id)}>{t('dbViews.form.openIt')}</button>
        </div>
      </div>
    {:else}
      <!-- novalidate: the form checks its answers itself, saying what is wrong under each question rather than in a browser bubble. -->
      <form
        novalidate
        onsubmit={(e) => {
          e.preventDefault();
          // While it is edited the send button is its own label's field: Enter there must not add a row.
          if (!editing) void submit();
        }}
      >
        {#each fields as f (f.prop.id)}
          {@const p = f.prop}
          {@const i = f.index}
          {@const q = f.q}
          {@const help = q.help ? `ff-${p.id}-help` : undefined}
          <!-- Edited, a question can be dragged by its handle onto another's place; the arrows do the same from the keyboard. -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="q"
            class:bad={!!errors[p.id]}
            class:dragging={dragFrom === i}
            class:drop-before={dropAt?.index === i && dropAt.side === 'before' && dragFrom !== i}
            class:drop-after={dropAt?.index === i && dropAt.side === 'after' && dragFrom !== i}
            ondragover={editing ? (e) => dragOver(e, i) : undefined}
            ondrop={editing ? drop : undefined}
          >
            <div class="q-row">
              {#if editing}
                <span
                  class="grip"
                  draggable="true"
                  role="button"
                  tabindex="-1"
                  aria-label={t('dbViews.form.dragToMove')}
                  data-tip={t('dbViews.form.dragToMove')}
                  ondragstart={(e) => dragStart(e, i, q.label)}
                  ondragend={dragEnd}><Icon name="grip" size={14} /></span
                >
              {/if}
              <label class="q-label" for="ff-{p.id}">
                {q.label}{#if f.required}<span class="req" aria-label={t('dbViews.form.requiredMark')}>*</span>{/if}
                {#if editing && publishAvailable() && !askedOnWeb(p.type)}<span class="badge" data-tip={t('dbViews.form.notOnWebTip')}>{t('dbViews.form.notOnWeb')}</span>{/if}
              </label>
              {#if editing}
                <span class="tools">
                  <span class="req-switch"><span>{t('dbViews.form.required')}</span><Switch on={f.required} label={t('dbViews.form.required')} onchange={() => setField(i, { required: !f.required })} /></span>
                  <button
                    type="button"
                    class="icon-btn"
                    class:on={settingsFor?.prop === p.id}
                    onclick={(e) => (settingsFor = { prop: p.id, anchor: e.currentTarget as Element })}
                    aria-label={t('dbViews.form.questionSettings')}
                    aria-expanded={settingsFor?.prop === p.id}
                    data-tip={t('dbViews.form.questionSettings')}><Icon name="sliders" size={13} /></button
                  >
                  <button type="button" class="icon-btn" onclick={() => moveField(i, -1)} disabled={i === 0} aria-label={t('dbViews.form.moveUp')} data-tip={t('dbViews.form.moveUp')}><Icon name="arrow-up" size={13} /></button>
                  <button type="button" class="icon-btn" onclick={() => moveField(i, 1)} disabled={i === form.fields.length - 1} aria-label={t('dbViews.form.moveDown')} data-tip={t('dbViews.form.moveDown')}><Icon name="arrow-down" size={13} /></button>
                  <button type="button" class="icon-btn" onclick={() => patch({ fields: form.fields.filter((_, j) => j !== i) })} aria-label={t('dbViews.form.removeQuestion')} data-tip={t('common.actions.remove')}><Icon name="x" size={13} /></button>
                </span>
              {/if}
            </div>
            {#if q.help}<p class="hint" id={help}>{q.help}</p>{/if}

            {#if p.type === 'text'}
              <textarea id="ff-{p.id}" class="input" rows="3" bind:value={texts[p.id]} placeholder={q.placeholder || placeholder(p)} aria-describedby={help} oninput={() => delete errors[p.id]}></textarea>
            {:else if TYPED.has(p.type)}
              <input
                id="ff-{p.id}"
                class="input"
                type={inputType(p)}
                inputmode={p.type === 'number' ? 'decimal' : undefined}
                bind:value={texts[p.id]}
                placeholder={q.placeholder || placeholder(p)}
                aria-describedby={help}
                oninput={() => delete errors[p.id]}
              />
            {:else if p.type === 'select' || p.type === 'status' || p.type === 'multiSelect'}
              <div class="choices" role={p.type === 'multiSelect' ? 'group' : 'radiogroup'} aria-label={q.label}>
                {#each options(p) as o (o.id)}
                  {@const on = Array.isArray(values[p.id]) ? (values[p.id] as string[]).includes(o.id) : values[p.id] === o.id}
                  <button type="button" class="choice" class:on onclick={() => toggle(p, o.id)} role={p.type === 'multiSelect' ? 'checkbox' : 'radio'} aria-checked={on}>
                    <span class="pill" class:status={p.type === 'status'} style:--pill={colorVar(o.color)}><span>{o.name}</span></span>
                    {#if on}<Icon name="check" size={13} stroke={2.4} />{/if}
                  </button>
                {:else}
                  <span class="none">{t('dbViews.form.noChoices')}</span>
                {/each}
              </div>
            {:else if p.type === 'course'}
              <div class="choices" role="radiogroup" aria-label={q.label}>
                {#each planner.courses as course (course.id)}
                  <button type="button" class="choice" class:on={values[p.id] === course.id} onclick={() => toggle(p, course.id)} role="radio" aria-checked={values[p.id] === course.id}>
                    <span class="dot" style:--dot={colorVar(course.color)}></span>{course.name || t('common.untitled')}
                    {#if values[p.id] === course.id}<Icon name="check" size={13} stroke={2.4} />{/if}
                  </button>
                {:else}
                  <span class="none">{t('dbViews.form.noCourses')}</span>
                {/each}
              </div>
            {:else if p.type === 'checkbox'}
              <div class="check-row">
                <Switch
                  on={values[p.id] === true}
                  label={q.label}
                  onchange={() => {
                    values[p.id] = values[p.id] !== true;
                    delete errors[p.id];
                  }}
                />
                <span>{values[p.id] === true ? t('common.yes') : t('common.no')}</span>
              </div>
            {:else if p.type === 'date'}
              <button type="button" id="ff-{p.id}" class="input pick" onclick={(e) => (picker = { prop: p, anchor: e.currentTarget as Element })}>
                <Icon name="calendar" size={14} />
                {#if values[p.id]}{formatDateValue(values[p.id] as DateValue)}{:else}<span class="ph">{t('dbViews.form.pickDate')}</span>{/if}
              </button>
            {:else if p.type === 'relation'}
              {@const linked = databases.related(draft, p)}
              <button type="button" id="ff-{p.id}" class="input pick" onclick={(e) => (picker = { prop: p, anchor: e.currentTarget as Element })}>
                <Icon name="relation" size={14} />
                {#if linked.length}
                  <span class="linked">{fmt.list(linked.map((r) => databases.title(r)), 'conjunction', 'narrow')}</span>
                {:else}<span class="ph">{linkHint(p)}</span>{/if}
              </button>
            {:else if p.type === 'files'}
              {@const ids = Array.isArray(values[p.id]) ? (values[p.id] as string[]) : []}
              <div class="files">
                {#each ids as fid (fid)}
                  <span class="file"><Icon name="paperclip" size={12} />{library.byId.get(fid)?.name ?? t('dbViews.form.file')}<button type="button" class="x" onclick={() => (values[p.id] = ids.filter((x) => x !== fid))} aria-label={t('common.actions.remove')}><Icon name="x" size={10} /></button></span>
                {/each}
                <button type="button" class="btn small raised" onclick={(e) => addFiles(e, p)}><Icon name="plus" size={13} /> {t('dbViews.form.addFiles')}</button>
              </div>
            {/if}
            {#if errors[p.id]}<p class="error">{errors[p.id]}</p>{/if}
          </div>
        {:else}
          {#if editing}
            <EmptyState icon="form" title={t('dbViews.form.noQuestions')} text={t('dbViews.form.noQuestionsEditing')}>
              <button type="button" class="btn small" onclick={addQuestion}><Icon name="plus" size={13} /> {t('dbViews.form.addQuestion')}</button>
            </EmptyState>
          {:else}
            <EmptyState icon="form" title={t('dbViews.form.noQuestions')} text={t('dbViews.form.noQuestionsHint')} />
          {/if}
        {/each}

        {#if editing && fields.length}
          <button type="button" class="add-q" onclick={addQuestion}><Icon name="plus" size={14} /> {t('dbViews.form.addQuestion')}</button>
        {/if}

        <!-- Nothing to send, nothing to press: the empty state stands alone until a question is added. -->
        {#if fields.length}
          <div class="actions">
            {#if editing}
              <!-- The send button, its words typed on it: one button, the same as the one people press. -->
              <label class="btn primary submit-edit" data-value={form.submit || t('dbViews.form.submit')} data-tip={t('dbViews.form.button')}>
                <input
                  value={form.submit ?? ''}
                  placeholder={t('dbViews.form.submit')}
                  size={1}
                  spellcheck="false"
                  oninput={(e) => patch({ submit: (e.currentTarget as HTMLInputElement).value })}
                  onkeydown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      (e.currentTarget as HTMLInputElement).blur();
                    }
                  }}
                  aria-label={t('dbViews.form.button')}
                />
              </label>
            {:else}
              <button type="submit" class="btn primary" disabled={busy}>{form.submit || t('dbViews.form.submit')}</button>
            {/if}
            <span class="note">{t('dbViews.form.addsRowTo', { database: dbTitle })}</span>
          </div>
        {/if}
      </form>

      <!-- What the web form's page says once someone has answered: only for a form that can go on the web. -->
      {#if editing && fields.length && publishAvailable()}
        <section class="after-web" aria-labelledby="aw-{view.id}">
          <h3 class="aw-title" id="aw-{view.id}"><Icon name="globe" size={13} />{t('dbViews.form.afterTitle')}</h3>
          <textarea
            class="input aw-thanks"
            rows="1"
            value={form.thanks ?? ''}
            use:autosize={form.thanks}
            placeholder={t('dbViews.form.thanksPlaceholder')}
            oninput={(e) => patch({ thanks: (e.currentTarget as HTMLTextAreaElement).value })}
            aria-label={t('dbViews.form.thanksLabel')}
          ></textarea>
          <div class="aw-row">
            <span>{t('dbViews.form.again')}</span>
            <Switch on={form.again !== false} label={t('dbViews.form.again')} onchange={() => patch({ again: form.again === false })} />
          </div>
        </section>
      {/if}
    {/if}
  </div>
</div>

{#if editing && settingsFor && settings}
  {@const s = settings}
  {@const p = s.prop}
  <Popover anchor={settingsFor.anchor} width={300} align="end" onclose={() => (settingsFor = null)} label={t('dbViews.form.questionSettings')}>
    <div class="qs">
      <label class="qs-field">
        <span>{t('dbViews.form.questionText')}</span>
        <input class="input" value={s.field.label ?? ''} placeholder={p.name} oninput={(e) => setField(s.index, { label: (e.currentTarget as HTMLInputElement).value })} />
      </label>
      <label class="qs-field">
        <span>{t('dbViews.form.helpText')}</span>
        <textarea
          class="input"
          rows="2"
          value={s.field.help ?? ''}
          placeholder={p.config.description || t('dbViews.form.helpPlaceholder')}
          oninput={(e) => setField(s.index, { help: (e.currentTarget as HTMLTextAreaElement).value })}
        ></textarea>
      </label>
      {#if TYPED.has(p.type)}
        <label class="qs-field">
          <span>{t('dbViews.form.placeholderText')}</span>
          <input class="input" value={s.field.placeholder ?? ''} placeholder={placeholder(p)} oninput={(e) => setField(s.index, { placeholder: (e.currentTarget as HTMLInputElement).value })} />
        </label>
      {/if}
      {#if p.type === 'number'}
        <div class="qs-pair">
          <label class="qs-field">
            <span>{t('dbViews.form.min')}</span>
            <input class="input" type="number" step="any" value={s.field.min ?? ''} placeholder={t('dbViews.form.noLimit')} oninput={(e) => setLimit(s.index, 'min', e.currentTarget as HTMLInputElement)} />
          </label>
          <label class="qs-field">
            <span>{t('dbViews.form.max')}</span>
            <input class="input" type="number" step="any" value={s.field.max ?? ''} placeholder={t('dbViews.form.noLimit')} oninput={(e) => setLimit(s.index, 'max', e.currentTarget as HTMLInputElement)} />
          </label>
        </div>
        {#if crossed(s.field)}<p class="qs-error" role="alert">{t('dbViews.form.limitsCrossed')}</p>{/if}
      {/if}
      <p class="qs-note"><Icon name={typeInfo(p.type).icon} size={12} /><span>{t('dbViews.form.asksFor', { property: p.name, type: typeInfo(p.type).label })}</span></p>
    </div>
  </Popover>
{/if}

{#if picker}
  {@const p = picker.prop}
  <Popover anchor={picker.anchor} width={p.type === 'date' ? 268 : 300} onclose={() => (picker = null)} label={p.name}>
    {#if p.type === 'date'}
      <DatePicker
        value={(values[p.id] as DateValue | null) ?? null}
        onchange={(v) => {
          values[p.id] = v;
          delete errors[p.id];
        }}
      />
    {:else}
      <RelationPicker
        row={draft}
        prop={p}
        onchange={(ids) => {
          values[p.id] = p.config.parent ? ids.slice(-1) : ids;
          delete errors[p.id];
        }}
      />
    {/if}
  </Popover>
{/if}

<style>
  /* The card runs between the page's margins, under the view tabs like the other views, up to
     the width the app's own views stop at (.view in app.css); the public form keeps its narrow page. */
  .form-wrap {
    padding: 4px 0 24px;
  }
  .form {
    max-width: 1040px;
    padding: 28px 32px 24px;
    border-radius: var(--r-lg);
    background: var(--bg-elevated);
    box-shadow:
      0 0 0 1px var(--separator),
      0 2px 10px rgb(0 0 0 / 0.04);
  }
  .top {
    display: flex;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 24px;
  }
  .heading {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  /* 28px controls centred on the title's 34px first line. */
  .top-actions {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 3px;
  }
  /* Shown and edited, the title and note sit in exactly the same place: the
     fields' padding hangs out into the margin. */
  .f-title,
  .f-title-input {
    margin: 0;
    padding: 2px 0;
    font-size: 24px;
    line-height: 30px;
    font-weight: var(--fw-700);
    letter-spacing: -0.018em;
    color: var(--text);
    overflow-wrap: anywhere;
  }
  .f-intro,
  .f-intro-input {
    margin: 0;
    padding: 2px 0;
    font-size: var(--fs-body-ui);
    line-height: 20px;
    color: var(--text-2);
    white-space: pre-wrap;
  }
  .f-title-input,
  .f-intro-input {
    display: block;
    width: calc(100% + 16px);
    margin: 0 -8px;
    padding: 2px 8px;
    border: none;
    border-radius: var(--r-sm);
    background: transparent;
    font-family: inherit;
    outline: none;
    resize: none;
    transition:
      background-color var(--dur-fast) var(--ease),
      box-shadow var(--dur-fast) var(--ease);
  }
  .f-intro-input {
    overflow: hidden;
  }
  .f-title-input:hover,
  .f-intro-input:hover {
    background: var(--fill);
  }
  .f-title-input:focus,
  .f-intro-input:focus {
    background: var(--fill);
    box-shadow: 0 0 0 2px var(--focus);
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .q {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  /* The handle hangs in the card's margin, so the question's words stay where they are when shown;
     it appears with the question's hover. */
  .grip {
    position: absolute;
    top: 8px;
    left: -17px;
    display: grid;
    place-items: center;
    width: 16px;
    height: 24px;
    border-radius: var(--r-xs);
    color: var(--text-3);
    cursor: grab;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease);
  }
  .grip:hover {
    color: var(--text);
  }
  .grip:active {
    cursor: grabbing;
  }
  .form.editing .q:hover .grip,
  .form.editing .q:focus-within .grip {
    opacity: 1;
  }
  .form.editing .q.dragging {
    opacity: 0.4;
  }
  /* Where a dragged question would land: a line in the gap above or below. */
  .q.drop-before::before,
  .q.drop-after::after {
    content: '';
    position: absolute;
    left: 12px;
    right: 12px;
    height: 2px;
    border-radius: 1px;
    background: var(--accent);
    pointer-events: none;
  }
  .q.drop-before::before {
    top: -2px;
  }
  .q.drop-after::after {
    bottom: -2px;
  }
  .badge {
    display: inline-block;
    margin-left: 8px;
    padding: 0 6px;
    border-radius: var(--r-xs);
    box-shadow: inset 0 0 0 1px var(--separator);
    font-size: 11px;
    line-height: 17px;
    font-weight: var(--fw-500);
    color: var(--text-3);
    vertical-align: 1px;
  }
  .tools .icon-btn.on {
    background: var(--fill);
    color: var(--text);
  }
  /* Edited, a question is a flat block that lights up under the pointer, in the
     place it has when shown: no box inside the card. */
  .form.editing .q {
    margin: -8px -12px;
    padding: 8px 12px;
    border-radius: var(--r-md);
    transition: background-color var(--dur-fast) var(--ease);
  }
  .form.editing .q:hover,
  .form.editing .q:focus-within {
    background: var(--fill);
  }
  .q-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 24px;
  }
  .q-label {
    flex: 1;
    font-size: var(--fs-body-ui);
    font-weight: var(--fw-600);
    color: var(--text);
  }
  .req {
    margin-left: 3px;
    color: var(--danger);
  }
  .tools {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .tools .icon-btn {
    width: 26px;
    height: 26px;
  }
  .req-switch {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-right: 6px;
    font-size: var(--fs-footnote);
    color: var(--text-2);
  }
  .hint {
    margin: -2px 0 0;
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  .input {
    width: 100%;
    min-height: 36px;
    padding: 7px 10px;
    border: none;
    border-radius: var(--r-sm);
    background: var(--bg);
    box-shadow: inset 0 0 0 1px var(--separator);
    font: inherit;
    font-size: var(--fs-body-ui);
    color: var(--text);
    outline: none;
    resize: vertical;
    transition: box-shadow var(--dur-fast) var(--ease);
  }
  .input:focus,
  .input:focus-visible {
    box-shadow: 0 0 0 2px var(--accent);
  }
  .q.bad .input {
    box-shadow: inset 0 0 0 1.5px var(--danger);
  }
  .pick {
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
    cursor: pointer;
  }
  .pick :global(.icon) {
    flex: none;
    color: var(--text-3);
  }
  .ph {
    color: var(--text-3);
  }
  .linked {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .choice {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px 0 6px;
    border-radius: var(--r-sm);
    box-shadow: inset 0 0 0 1px var(--separator);
    font-size: var(--fs-ui);
    color: var(--text);
    transition:
      background-color var(--dur-fast) var(--ease),
      box-shadow var(--dur-fast) var(--ease);
  }
  .choice:hover {
    background: var(--fill);
  }
  .choice.on {
    box-shadow: inset 0 0 0 1.5px var(--accent);
    background: color-mix(in srgb, var(--accent) 6%, transparent);
  }
  .dot {
    width: 8px;
    height: 8px;
    margin-left: 4px;
    border-radius: 50%;
    --corner-shape: round;
    background: var(--dot);
  }
  .check-row {
    display: flex;
    align-items: center;
    gap: 10px;
    font-size: var(--fs-ui);
    color: var(--text-2);
  }
  .files {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .file {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 4px 0 8px;
    border-radius: var(--r-xs);
    background: var(--fill);
    font-size: var(--fs-footnote);
  }
  .x {
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    border-radius: 3px;
    color: var(--text-3);
  }
  .x:hover {
    background: var(--fill-3);
    color: var(--text);
  }
  .none {
    margin: 0;
    font-size: var(--fs-ui);
    color: var(--text-3);
  }
  .error {
    margin: 0;
    font-size: var(--fs-footnote);
    color: var(--danger);
  }
  /* Another question: a quiet text action under the last one, like a toolbar's. */
  .add-q {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: var(--h-sm);
    margin: -6px 0 0 -8px;
    padding: 0 10px 0 8px;
    border-radius: var(--r-sm);
    font-size: var(--fs-ui);
    font-weight: var(--fw-500);
    color: var(--text-2);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .add-q:hover {
    background: var(--fill);
    color: var(--text);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    margin-top: 6px;
  }
  .note {
    min-width: 0;
    font-size: var(--fs-footnote);
    color: var(--text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* Edited, the send button is where its words are typed: the input is as wide
     as its text (the hidden copy in ::after sizes the grid cell). */
  .submit-edit {
    display: inline-grid;
    align-items: center;
    justify-items: stretch;
    max-width: 100%;
    overflow: hidden;
    cursor: text;
  }
  .submit-edit:active {
    transform: none;
  }
  .submit-edit::after,
  .submit-edit input {
    grid-area: 1 / 1;
    min-width: 2ch;
    font: inherit;
    letter-spacing: inherit;
  }
  .submit-edit::after {
    content: attr(data-value);
    visibility: hidden;
    white-space: pre;
  }
  .submit-edit input {
    width: 100%;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    text-align: center;
    outline: none;
  }
  /* The default words look exactly as people will see them, not like a dimmed (disabled) button. */
  .submit-edit input::placeholder {
    color: inherit;
    opacity: 1;
  }
  /* What says it can be typed on: a text cursor, and a ring under the pointer that becomes the focus ring. */
  .submit-edit:hover {
    opacity: 1;
    box-shadow:
      0 0 0 2px var(--bg-elevated),
      0 0 0 3px var(--separator);
  }
  .submit-edit:focus-within {
    opacity: 1;
    box-shadow:
      0 0 0 2px var(--bg-elevated),
      0 0 0 4px var(--focus);
  }
  /* After sending, on the web: a quiet section under the button, a hairline above. */
  .after-web {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-top: 24px;
    padding-top: 18px;
    box-shadow: inset 0 1px 0 var(--hairline);
  }
  .aw-title {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: var(--fs-footnote);
    font-weight: var(--fw-600);
    color: var(--text-2);
  }
  .aw-title :global(.icon) {
    color: var(--text-3);
  }
  .aw-thanks {
    resize: none;
    overflow: hidden;
    line-height: 20px;
  }
  .aw-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 28px;
    font-size: var(--fs-ui);
    color: var(--text-2);
  }
  /* A question's settings, in its popover. */
  .qs {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 10px 10px 8px;
  }
  .qs-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
  }
  .qs-field > span {
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-2);
  }
  .qs textarea.input {
    resize: none;
    line-height: 20px;
  }
  .qs-pair {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .qs input[type='number'] {
    appearance: textfield;
  }
  .qs input[type='number']::-webkit-inner-spin-button,
  .qs input[type='number']::-webkit-outer-spin-button {
    -webkit-appearance: none;
    margin: 0;
  }
  .qs-error {
    margin: -4px 0 0;
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--danger);
  }
  .qs-note {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    padding-top: 10px;
    box-shadow: inset 0 1px 0 var(--hairline);
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-3);
  }
  .qs-note :global(.icon) {
    flex: none;
  }
  .sent {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding: 24px 0 12px;
    text-align: center;
  }
  .sent h3 {
    margin: 0;
    font-size: 17px;
    font-weight: var(--fw-650);
  }
  .sent-icon {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    --corner-shape: round;
    background: color-mix(in srgb, var(--c-green, #34c759) 16%, transparent);
    color: var(--c-green, #34c759);
  }
  .sent-actions {
    display: flex;
    gap: 8px;
    margin-top: 6px;
  }
</style>
