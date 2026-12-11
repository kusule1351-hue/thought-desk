<script lang="ts">
  /**
   * The card open beside the board (not over it: the board stays to use).
   * A card of the board's own shows and edits its fields here. A card that
   * stands for an assignment says so, and what's changed here changes the
   * assignment; Open shows it as the Study Hub does.
   */
  import { onDestroy, tick } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import { colorVar } from '../colors';
  import { fmt } from '../i18n/format';
  import { t } from '../i18n';
  import { plan } from '../plan.svelte';
  import { planner } from '../planner.svelte';
  import { ui, type MenuItem } from '../ui.svelte';
  import type { ChecklistItem } from '../types';

  let { id, board }: { id: string; board: HTMLElement | undefined } = $props();

  const item = $derived(plan.itemById.get(id));
  const a = $derived(item?.assignment ?? null);
  const course = $derived(item?.courseId ? planner.courseById.get(item.courseId) : undefined);
  const column = $derived(item ? plan.boardColumns.find((c) => c.id === item.columnId) : undefined);
  const notes = $derived(a ? a.notes : (item?.card.notes ?? ''));

  const PRIORITIES = [
    { value: 0, label: t('plan.priority.none') },
    { value: 1, label: t('plan.priority.low') },
    { value: 2, label: t('plan.priority.medium') },
    { value: 3, label: t('plan.priority.high') },
  ];
  const ESTIMATES = [15, 30, 45, 60, 90, 120, 180, 240];

  function minutes(m: number): string {
    if (m < 60) return t('plan.card.minutes', { n: fmt.number(m) });
    const h = Math.floor(m / 60);
    return m % 60 ? t('plan.card.hoursMinutes', { h: fmt.number(h), m: fmt.number(m % 60) }) : t('plan.card.hours', { n: fmt.number(h) });
  }

  function close() {
    plan.inspecting = null;
    void tick().then(() => board?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"] .card`)?.focus());
  }

  onDestroy(() => void plan.flushTyping());

  /** Grows with its text. */
  function autosize(el: HTMLTextAreaElement) {
    const fit = () => {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    el.addEventListener('input', fit);
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return { destroy: () => (el.removeEventListener('input', fit), ro.disconnect()) };
  }

  // --------------------------------------------------------------- fields

  function setTitle(value: string) {
    if (!item) return;
    if (a) planner.updateAssignment(a.id, { title: value });
    else plan.updateCard(id, { title: value }, { typing: true });
  }

  function setNotes(value: string) {
    if (!item) return;
    if (a) planner.updateAssignment(a.id, { notes: value });
    else plan.updateCard(id, { notes: value }, { typing: true });
  }

  function setDue(value: string) {
    const due = value || null;
    if (a) planner.updateAssignment(a.id, { dueDate: due }, { immediate: true });
    else plan.updateCard(id, { dueDate: due });
  }

  function setPriority(value: number) {
    if (a) planner.updateAssignment(a.id, { priority: value }, { immediate: true });
    else plan.updateCard(id, { priority: value });
  }

  function setCourse(courseId: string | null) {
    if (a) planner.updateAssignment(a.id, { courseId }, { immediate: true });
    else plan.updateCard(id, { courseId });
  }

  function setPoints(value: string) {
    const n = value.trim() === '' ? null : Math.max(0, Math.min(999, Math.round(Number(value))));
    if (n !== null && !Number.isFinite(n)) return;
    plan.updateCard(id, { points: n });
  }

  function columnMenu(anchor: Element) {
    if (!item) return;
    ui.openMenuAt(
      anchor,
      plan.boardColumns.map((c) => ({
        label: plan.columnName(c),
        checked: c.id === item.columnId,
        action: () => c.id !== item.columnId && plan.moveCard(id, c.id, null),
      })),
    );
  }

  function courseMenu(anchor: Element) {
    const items: MenuItem[] = [
      { label: t('plan.inspector.noCourse'), checked: !item?.courseId, action: () => setCourse(null) },
      ...planner.courses.map((c) => ({ label: c.name, dot: colorVar(c.color), checked: c.id === item?.courseId, action: () => setCourse(c.id) })),
    ];
    ui.openMenuAt(anchor, items);
  }

  function estimateMenu(anchor: Element) {
    const now = item?.card.estimateMin ?? null;
    ui.openMenuAt(anchor, [
      { label: t('plan.inspector.noEstimate'), checked: !now, action: () => plan.updateCard(id, { estimateMin: null }) },
      ...ESTIMATES.map((m) => ({ label: minutes(m), checked: now === m, action: () => plan.updateCard(id, { estimateMin: m }) })),
    ]);
  }

  function moreMenu(anchor: Element) {
    if (!item) return;
    const items: MenuItem[] = a
      ? [
          { label: t('plan.inspector.openAssignment'), icon: 'external', action: () => planner.openAssignment(a.id) },
          { separator: true },
          { label: t('plan.inspector.remove'), icon: 'x', danger: true, action: () => plan.deleteCard(id) },
        ]
      : [{ label: t('plan.inspector.delete'), icon: 'trash', danger: true, action: () => plan.deleteCard(id) }];
    ui.openMenuAt(anchor, items, { alignRight: true });
  }

  // ------------------------------------------------------------ checklist

  let newItem = $state('');
  const checklist = $derived(item?.card.checklist ?? []);
  const checkedCount = $derived(checklist.filter((c) => c.done).length);

  function setList(list: ChecklistItem[], typing = false) {
    if (typing) plan.updateCard(id, { checklist: list }, { typing: true });
    else plan.setChecklist(id, list);
  }

  function addItem() {
    const text = newItem.trim();
    if (!text) return;
    setList([...$state.snapshot(checklist), { id: crypto.randomUUID(), text, done: false }]);
    newItem = '';
  }

  function onkey(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      addItem();
    }
  }

  function onaside(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
    e.preventDefault();
    close();
  }
</script>

{#if item}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <aside class="inspector" aria-label={t('plan.inspector.label')} onkeydown={onaside}>
    <header>
      <span class="key">{item.key}</span>
      {#if item.assignment}<span class="badge"><Icon name="assignment" size={12} />{t('plan.card.assignment')}</span>{/if}
      <span class="spacer"></span>
      <button class="icon-btn" onclick={(e) => moreMenu(e.currentTarget)} aria-label={t('plan.inspector.more')} data-tip={t('plan.inspector.more')}><Icon name="more" size={16} /></button>
      <button class="icon-btn" onclick={close} aria-label={t('common.actions.close')} data-tip={t('common.actions.close')}><Icon name="x" size={16} /></button>
    </header>

    <div class="body">
      {#if a}
        <div class="linked" role="note">
          <span class="linked-icon"><Icon name="assignment" size={16} stroke={1.8} /></span>
          <span class="linked-text">
            <strong>{t('plan.inspector.linked')}</strong>
            <span>{t('plan.inspector.linkedText')}</span>
          </span>
          <button class="btn small" onclick={() => planner.openAssignment(a.id)}>{t('common.actions.open')}</button>
        </div>
      {/if}

      {#key id}
        <textarea
          class="title"
          rows="1"
          value={item.title}
          placeholder={t('plan.inspector.titlePlaceholder')}
          aria-label={t('plan.inspector.title')}
          oninput={(e) => setTitle(e.currentTarget.value)}
          onkeydown={(e) => e.key === 'Enter' && !e.isComposing && e.preventDefault()}
          use:autosize
        ></textarea>
      {/key}

      <div class="fields">
        <span class="label">{t('plan.inspector.status')}</span>
        <button class="pick" onclick={(e) => columnMenu(e.currentTarget)}>
          <span>{column ? plan.columnName(column) : ''}</span><Icon name="chevron-down" size={14} />
        </button>

        <span class="label">{t('common.course')}</span>
        <button class="pick" onclick={(e) => courseMenu(e.currentTarget)}>
          {#if course}<i class="dot" style:background={colorVar(course.color)}></i><span>{course.name}</span>{:else}<span class="quiet">{t('plan.inspector.noCourse')}</span>{/if}
          <Icon name="chevron-down" size={14} />
        </button>

        <label class="label" for="plan-due-{id}">{t('plan.inspector.due')}</label>
        <span class="due">
          <input id="plan-due-{id}" class="field small" type="date" value={item.dueDate ?? ''} onchange={(e) => setDue(e.currentTarget.value)} />
          {#if item.dueDate}
            <button class="icon-btn" onclick={() => setDue('')} aria-label={t('plan.inspector.clearDue')} data-tip={t('plan.inspector.clearDue')}><Icon name="x" size={14} /></button>
          {/if}
        </span>

        <span class="label">{t('plan.inspector.priority')}</span>
        <div class="segments"><Segmented options={PRIORITIES} value={item.priority} onchange={setPriority} label={t('plan.inspector.priority')} /></div>

        <span class="label">{t('plan.inspector.estimate')}</span>
        <button class="pick" onclick={(e) => estimateMenu(e.currentTarget)}>
          <span class:quiet={!item.card.estimateMin}>{item.card.estimateMin ? minutes(item.card.estimateMin) : t('plan.inspector.noEstimate')}</span>
          <Icon name="chevron-down" size={14} />
        </button>

        {#if !a}
          <label class="label" for="plan-points-{id}">{t('plan.inspector.points')}</label>
          <input
            id="plan-points-{id}"
            class="field small points"
            type="number"
            min="0"
            max="999"
            inputmode="numeric"
            placeholder="–"
            value={item.card.points ?? ''}
            onchange={(e) => setPoints(e.currentTarget.value)}
          />
        {/if}
      </div>

      {#if !a}
        <section class="checklist" aria-label={t('plan.inspector.checklist')}>
          <h3>
            {t('plan.inspector.checklist')}
            {#if checklist.length}<span class="tally">{t('plan.card.checked', { done: fmt.number(checkedCount), total: fmt.number(checklist.length) })}</span>{/if}
          </h3>
          <ul>
            {#each checklist as c, i (c.id)}
              <li>
                <input
                  type="checkbox"
                  class="plan-check"
                  checked={c.done}
                  aria-label={c.text || t('plan.inspector.checklistItem')}
                  onchange={(e) => setList(checklist.map((x, j) => (j === i ? { ...$state.snapshot(x), done: e.currentTarget.checked } : $state.snapshot(x))))}
                />
                <input
                  class="item-text"
                  class:done={c.done}
                  value={c.text}
                  aria-label={t('plan.inspector.checklistItem')}
                  oninput={(e) => setList(checklist.map((x, j) => (j === i ? { ...$state.snapshot(x), text: e.currentTarget.value } : $state.snapshot(x))), true)}
                />
                <button class="icon-btn remove" onclick={() => setList(checklist.filter((_, j) => j !== i).map((x) => $state.snapshot(x)))} aria-label={t('plan.inspector.removeItem')} data-tip={t('plan.inspector.removeItem')}>
                  <Icon name="x" size={13} />
                </button>
              </li>
            {/each}
          </ul>
          <label class="add-item">
            <Icon name="plus" size={14} stroke={2} />
            <input bind:value={newItem} placeholder={t('plan.inspector.addItem')} aria-label={t('plan.inspector.addItem')} onkeydown={onkey} />
          </label>
        </section>
      {/if}

      <section class="notes">
        <h3>{t('plan.inspector.notes')}</h3>
        {#key id}
          <textarea rows="4" value={notes} placeholder={t('plan.inspector.notesPlaceholder')} aria-label={t('plan.inspector.notes')} oninput={(e) => setNotes(e.currentTarget.value)} use:autosize></textarea>
        {/key}
      </section>
    </div>
  </aside>
{/if}

<style>
  /* Fills its dock beside the view (views/PlanView.svelte, which slides it in and out). */
  .inspector {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-left: 0.5px solid var(--separator);
    background: var(--bg-elevated);
  }
  header {
    flex: none;
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 60px;
    padding: 14px 12px 10px 20px;
  }
  .key {
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: var(--fw-500);
    letter-spacing: 0.02em;
    color: var(--text-3);
  }
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 18px;
    margin-left: 6px;
    padding: 0 6px;
    border-radius: var(--r-2xs);
    box-shadow: inset 0 0 0 0.5px var(--separator-strong);
    font-size: 11px;
    font-weight: var(--fw-600);
    color: var(--text-2);
  }
  .badge :global(svg) {
    color: var(--text-3);
  }
  .spacer {
    flex: 1;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 20px 24px;
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  /* A long card scrolls; nothing in it is squeezed (the title would shrink away). */
  .body > :global(*) {
    flex: none;
  }
  .linked {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 10px 10px 12px;
    border-radius: var(--r-md);
    background: var(--fill);
  }
  .linked-icon {
    flex: none;
    color: var(--text-2);
  }
  .linked-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  .linked-text strong {
    font-size: var(--fs-ui);
    font-weight: var(--fw-600);
    color: var(--text);
  }
  textarea {
    width: 100%;
    resize: none;
    border: none;
    outline: none;
    background: none;
    font: inherit;
    color: var(--text);
  }
  textarea::placeholder,
  input::placeholder {
    color: var(--text-4);
  }
  .title {
    font-size: 20px;
    line-height: 26px;
    font-weight: var(--fw-650);
    overflow: hidden;
  }
  .fields {
    display: grid;
    grid-template-columns: 80px 1fr;
    align-items: center;
    gap: 8px 12px;
  }
  .label {
    font-size: var(--fs-ui);
    color: var(--text-3);
  }
  .segments {
    justify-self: start;
    max-width: 100%;
  }
  /* Column, Course, Estimate: filled like the Due field beside them (.field.small), the chevron at the end. */
  .pick {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    justify-self: start;
    min-width: 140px;
    max-width: 100%;
    height: var(--h-sm);
    padding: 0 8px 0 10px;
    border-radius: var(--r-sm);
    background: var(--fill);
    font-size: var(--fs-ui);
    font-weight: var(--fw-500);
    color: var(--text);
    transition: background-color var(--dur-fast) var(--ease);
  }
  .pick:hover {
    background: var(--fill-2);
  }
  .pick:focus-visible {
    outline: none;
    box-shadow: 0 0 0 1.5px var(--focus);
  }
  .pick > span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: start;
  }
  .pick > :global(svg) {
    flex: none;
    color: var(--text-3);
  }
  .quiet {
    color: var(--text-3);
    font-weight: var(--fw-400);
  }
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    --corner-shape: round;
  }
  .due {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .field.small {
    height: var(--h-sm);
    padding: 0 8px 0 10px;
    font-size: var(--fs-ui);
  }
  .due .field {
    min-width: 140px;
  }
  .points {
    width: 88px;
  }
  h3 {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 0 6px;
    font-size: var(--fs-ui);
    font-weight: var(--fw-600);
    color: var(--text);
  }
  .tally {
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 32px;
  }
  .item-text {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: none;
    font: inherit;
    font-size: var(--fs-body-ui);
    color: var(--text);
  }
  .item-text.done {
    color: var(--text-3);
    text-decoration: line-through;
  }
  .remove {
    width: 24px;
    height: 24px;
    opacity: 0;
  }
  li:hover .remove,
  .remove:focus-visible {
    opacity: 1;
  }
  .add-item {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 32px;
    color: var(--text-3);
  }
  .add-item input {
    flex: 1;
    min-width: 0;
    border: none;
    outline: none;
    background: none;
    font: inherit;
    font-size: var(--fs-body-ui);
    color: var(--text);
  }
  .notes textarea {
    min-height: 80px;
    font-size: var(--fs-body-ui);
    line-height: 21px;
  }
</style>
