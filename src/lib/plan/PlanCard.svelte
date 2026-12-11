<script lang="ts">
  /**
   * One card on a Plan board: its round check, its title (three lines at
   * most), then a quiet row of what it has: its key, whether it's an
   * assignment, course, due date, priority, estimate, points, checklist,
   * attachments, a notes page. Pressed and moved, it's dragged
   * (plan-drag.svelte.ts); clicked, it opens in the inspector.
   */
  import { tick } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import StatusCheck from '../ui/StatusCheck.svelte';
  import Priority from './Priority.svelte';
  import { colorVar } from '../colors';
  import { formatDate, relativeDay } from '../dates';
  import { clock } from '../clock.svelte';
  import { fmt } from '../i18n/format';
  import { t } from '../i18n';
  import { plan, type PlanItem } from '../plan.svelte';
  import { planner } from '../planner.svelte';
  import { pressCard, tookClick } from '../plan-drag.svelte';

  let { item, board }: { item: PlanItem; board: HTMLElement | undefined } = $props();

  const done = $derived(item.status === 'done');
  const course = $derived(item.courseId ? planner.courseById.get(item.courseId) : undefined);
  const days = $derived(item.dueDate ? plan.daysUntil(item.dueDate) : null);
  const overdue = $derived(!done && days !== null && days < 0);
  const today = $derived(!done && days === 0);
  /** Due within two days: a step darker than later dates. */
  const soon = $derived(!done && days !== null && days > 0 && days <= 2);
  const points = $derived(!item.assignment && item.card.points !== null ? t('plan.card.points', { n: fmt.number(item.card.points) }) : '');
  const due = $derived.by(() => {
    if (!item.dueDate || days === null) return '';
    if (overdue && days < -1) return t('plan.card.daysAgo', { count: -days });
    return days > 6 || days < -1 ? formatDate(item.dueDate) : relativeDay(item.dueDate, clock.today);
  });
  const checked = $derived(item.assignment ? 0 : item.card.checklist.filter((c) => c.done).length);
  const listed = $derived(item.assignment ? 0 : item.card.checklist.length);
  const estimate = $derived.by(() => {
    const m = item.card.estimateMin;
    if (!m) return '';
    if (m < 60) return t('plan.card.minutes', { n: fmt.number(m) });
    const h = Math.floor(m / 60);
    const rest = m % 60;
    return rest ? t('plan.card.hoursMinutes', { h: fmt.number(h), m: fmt.number(rest) }) : t('plan.card.hours', { n: fmt.number(h) });
  });
  const title = $derived(item.title || t('plan.card.untitled'));
  const selected = $derived(plan.inspecting === item.card.id);

  function open() {
    if (tookClick()) return;
    plan.inspecting = item.card.id;
  }

  /** Back on the card once the board has redrawn (it may be a new element now). */
  async function refocus(id: string) {
    await tick();
    board?.querySelector<HTMLElement>(`[data-card="${CSS.escape(id)}"] .card`)?.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      plan.inspecting = item.card.id;
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const dir = e.key === 'ArrowUp' ? 'up' : e.key === 'ArrowDown' ? 'down' : e.key === 'ArrowLeft' ? 'left' : e.key === 'ArrowRight' ? 'right' : null;
    if (!dir) return;
    // Alt+Left and Right are Back and Forward elsewhere: here they move the card.
    e.preventDefault();
    e.stopPropagation();
    const id = item.card.id;
    if (plan.nudge(id, dir)) void refocus(id);
  }
</script>

<div
  class="card"
  class:done
  class:selected
  role="button"
  tabindex="0"
  aria-roledescription={t('plan.card.role')}
  aria-label={title}
  onpointerdown={(e) => pressCard(e, board!, item.card.id)}
  onclick={open}
  {onkeydown}
>
  <div class="keyrow">
    <span class="key" class:struck={done}>{item.key}</span>
    {#if item.assignment}
      <span class="badge" data-tip={t('plan.card.assignmentTip')}><Icon name="assignment" size={12} stroke={1.8} />{t('plan.card.assignment')}</span>
    {/if}
  </div>
  <div class="top">
    <span class="check">
      <StatusCheck done={done} size={18} label={done ? t('plan.card.markOpen') : t('plan.card.markDone')} ontoggle={() => plan.toggleDone(item.card.id)} />
    </span>
    <span class="title" class:untitled={!item.title}>{title}</span>
  </div>
  {#if course}
    <div class="pillrow"><span class="course"><i style:background={colorVar(course.color)}></i><span>{course.name}</span></span></div>
  {/if}
  {#if (due && !done) || estimate || points || listed || item.priority > 0 || item.attachments || item.pageId}
    <div class="meta">
      {#if due && !done}
        <span class="due" class:today class:overdue class:soon data-tip={overdue ? t('plan.card.overdue') : t('plan.card.due')}>
          {#if overdue}<Icon name="alert" size={12} stroke={2} />{/if}{due}
        </span>
      {/if}
      {#if points}<span class="points">{points}</span>{/if}
      {#if listed}
        <span class="fact" class:complete={checked === listed} data-tip={t('plan.card.checklist')}><Icon name="check-square" size={12} stroke={1.8} />{t('plan.card.checked', { done: fmt.number(checked), total: fmt.number(listed) })}</span>
      {/if}
      {#if estimate}<span class="fact" data-tip={t('plan.card.estimate')}><Icon name="clock" size={12} stroke={1.8} />{estimate}</span>{/if}
      <span class="spacer"></span>
      {#if item.priority > 0}<Priority level={item.priority} />{/if}
      {#if item.pageId}<span class="fact" data-tip={t('plan.card.notesPage')}><Icon name="note" size={14} stroke={1.8} /></span>{/if}
      {#if item.attachments}
        <span class="fact" data-tip={t('plan.card.attachments', { count: item.attachments })}><Icon name="paperclip" size={14} stroke={1.8} />{fmt.number(item.attachments)}</span>
      {/if}
    </div>
  {/if}
</div>

<style>
  /* The design spec's card (docs/plan.md): key row, check and title, course pill, meta row. */
  .card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
    border-radius: var(--r-sm);
    background: var(--bg-elevated);
    box-shadow: var(--shadow-card);
    cursor: default;
    user-select: none;
    -webkit-user-select: none;
    touch-action: none;
    transition:
      box-shadow var(--dur-fast) var(--ease),
      background-color var(--dur-fast) var(--ease);
  }
  .card:hover {
    box-shadow:
      0 0 0 0.5px var(--separator-strong),
      var(--shadow-card);
  }
  .card:focus-visible {
    outline: 2px solid var(--sel-ink);
    outline-offset: 2px;
  }
  .card.selected {
    box-shadow:
      0 0 0 1.5px var(--sel-ink),
      var(--shadow-card);
  }
  .keyrow {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 16px;
  }
  .top {
    display: flex;
    align-items: flex-start;
    gap: 8px;
  }
  .check {
    flex: none;
    display: grid;
    place-items: center;
    height: 20px;
  }
  .title {
    flex: 1;
    min-width: 0;
    font-size: 14px;
    line-height: 20px;
    font-weight: var(--fw-500);
    color: var(--text);
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    overflow: hidden;
  }
  .title.untitled {
    color: var(--text-3);
  }
  .done .title {
    color: var(--text-3);
    text-decoration: line-through;
  }
  .pillrow {
    display: flex;
    padding-left: 26px;
    min-width: 0;
  }
  .meta {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-left: 26px;
    height: 20px;
    font-size: 12px;
    font-weight: var(--fw-500);
    line-height: 20px;
    color: var(--text-3);
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
  }
  .key {
    font-family: var(--font-mono);
    font-size: 11px;
    font-weight: var(--fw-500);
    letter-spacing: 0.02em;
    color: var(--text-3);
  }
  .key.struck {
    color: var(--text-4);
    text-decoration: line-through;
  }
  .badge,
  .fact,
  .due {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    white-space: nowrap;
  }
  .badge {
    height: 18px;
    padding: 0 6px 0 4px;
    border-radius: var(--r-2xs);
    box-shadow: inset 0 0 0 0.5px var(--separator-strong);
    font-size: 11px;
    font-weight: var(--fw-600);
    color: var(--text-2);
  }
  .badge :global(svg) {
    color: var(--text-3);
  }
  .course {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 100%;
    height: 20px;
    font-size: 12px;
    padding: 0 8px 0 7px;
    border-radius: var(--r-full);
    --corner-shape: round;
    background: var(--fill);
    color: var(--text-2);
    font-weight: var(--fw-500);
    overflow: hidden;
  }
  .course > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .course i {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    --corner-shape: round;
  }
  .due.soon {
    color: var(--text-2);
  }
  .due.today {
    color: var(--text);
    font-weight: var(--fw-600);
  }
  .due.overdue {
    color: var(--danger-text);
  }
  .points {
    display: inline-flex;
    align-items: center;
    height: 18px;
    padding: 0 6px;
    border-radius: var(--r-full);
    --corner-shape: round;
    background: var(--fill);
    color: var(--text-2);
    font-size: 11px;
    font-weight: var(--fw-500);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .fact.complete {
    color: var(--text-2);
  }
</style>
