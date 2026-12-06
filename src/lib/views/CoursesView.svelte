<script lang="ts">
  /**
   * The Study Hub's Courses tab: every course, in the order you keep them
   * (drag one, or move it with its menu, which the keyboard reaches too), each
   * opening its own hub (CourseView). Courses used to be a sidebar section;
   * Settings → Courses still renames, recolours and deletes them.
   */
  import Icon from '../components/Icon.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import { colorVar } from '../colors';
  import { planner } from '../planner.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';

  /** Open assignments per course. */
  const openCount = $derived.by(() => {
    const map = new Map<string, number>();
    for (const a of planner.live) if (a.courseId && a.status !== 'done') map.set(a.courseId, (map.get(a.courseId) ?? 0) + 1);
    return map;
  });
  const openTotal = $derived([...openCount.values()].reduce((n, k) => n + k, 0));

  const summary = $derived(
    [t('planner.courses.summary', { count: planner.courses.length }), ...(openTotal ? [t('planner.courses.openAssignments', { count: openTotal })] : [])].join(' · '),
  );

  async function addCourse() {
    const c = await planner.promptCourse();
    if (c) store.openCourse(c.id);
  }

  let dragging = $state<string | null>(null);
  let drop = $state<{ id: string; after: boolean } | null>(null);

  function dragOver(e: DragEvent, id: string) {
    if (!dragging) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    drop = { id, after: e.clientY > r.top + r.height / 2 };
  }

  function dropped(e: DragEvent) {
    e.preventDefault();
    const [id, at] = [dragging, drop];
    dragging = drop = null;
    if (!id || !at || at.id === id) return;
    const i = planner.courses.filter((c) => c.id !== id).findIndex((c) => c.id === at.id);
    planner.moveCourse(id, i + (at.after ? 1 : 0));
  }

  function menu(e: MouseEvent, id: string) {
    e.preventDefault();
    const i = planner.courses.findIndex((c) => c.id === id);
    const items = [
      { label: t('planner.courses.moveUp'), icon: 'arrow-up', disabled: i <= 0, action: () => planner.moveCourse(id, i - 1) },
      { label: t('planner.courses.moveDown'), icon: 'arrow-down', disabled: i === planner.courses.length - 1, action: () => planner.moveCourse(id, i + 1) },
    ];
    // From the keyboard (the menu key) there's no pointer to open at.
    if (!e.clientX && !e.clientY) ui.openMenuAt(e.currentTarget as Element, items);
    else ui.openMenu({ x: e.clientX, y: e.clientY, items });
  }
</script>

<div class="view">
  <header class="view-head">
    <div>
      <h1 class="view-title">{t('common.views.courses')}</h1>
      {#if planner.courses.length}<p class="view-sub">{summary}</p>{/if}
    </div>
    <div class="view-actions">
      <button class="btn primary" onclick={addCourse}><Icon name="plus" size={15} stroke={2.2} /> {t('planner.courses.new')}</button>
    </div>
  </header>

  {#if planner.courses.length}
    <div class="group courses" role="list" aria-label={t('common.views.courses')}>
      {#each planner.courses as c (c.id)}
        {@const open = openCount.get(c.id) ?? 0}
        {@const about = [c.teacher, c.room].filter(Boolean).join(' · ')}
        <div
          class="group-row course"
          role="listitem"
          class:dragging={dragging === c.id}
          class:drop-before={drop?.id === c.id && !drop.after}
          class:drop-after={drop?.id === c.id && drop.after}
          ondragover={(e) => dragOver(e, c.id)}
          ondrop={dropped}
        >
          <button
            class="course-main"
            draggable="true"
            onclick={() => store.openCourse(c.id)}
            oncontextmenu={(e) => menu(e, c.id)}
            ondragstart={(e) => {
              dragging = c.id;
              if (e.dataTransfer) {
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', c.name || t('common.untitled'));
              }
            }}
            ondragend={() => (dragging = drop = null)}
          >
            <span class="dot" style:--dot={colorVar(c.color)}></span>
            <span class="row-label">
              <span class="name">{c.name || t('common.untitled')}</span>
              {#if about}<small>{about}</small>{/if}
            </span>
            {#if open}<span class="count" data-tip={t('planner.courses.openAssignments', { count: open })}>{fmt.number(open, { useGrouping: false })}</span>{/if}
            <span class="chevron"><Icon name="chevron-right" size={14} stroke={2} /></span>
          </button>
        </div>
      {/each}
    </div>
  {:else}
    <EmptyState icon="book" title={t('planner.courses.emptyTitle')} text={t('planner.courses.emptyText')}>
      <button class="btn primary" onclick={addCourse}><Icon name="plus" size={15} stroke={2.2} /> {t('planner.courses.new')}</button>
    </EmptyState>
  {/if}
</div>

<style>
  /* The whole row is the button: padding moves onto it, so all of it is a target. */
  .course {
    padding: 0;
  }
  .course-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 8px 12px 8px 16px;
    border-radius: inherit;
    text-align: left;
    transition: background-color var(--dur-fast) var(--ease);
  }
  .course-main:hover {
    background: var(--fill);
  }
  .course-main:active {
    background: var(--fill-2);
  }
  .course-main:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 1.5px var(--focus);
  }
  /* The group's rounded ends belong to its first and last rows. */
  .course:first-child .course-main {
    border-radius: var(--r-md) var(--r-md) 0 0;
  }
  .course:last-child .course-main {
    border-radius: 0 0 var(--r-md) var(--r-md);
  }
  .course:only-child .course-main {
    border-radius: var(--r-md);
  }
  .course .row-label {
    flex: 1;
  }
  .name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .row-label small {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .count {
    font-size: var(--fs-footnote);
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .chevron {
    display: grid;
    color: var(--text-4);
  }
  .dragging {
    opacity: 0.4;
  }
  /* Where a dragged course will go: a line above or below a row, as in the page tree. */
  .drop-before::after,
  .drop-after::after {
    content: '';
    position: absolute;
    left: 12px;
    right: 12px;
    height: 2px;
    border-radius: 2px;
    background: var(--text);
    pointer-events: none;
  }
  .drop-before::after {
    top: -1px;
  }
  .drop-after::after {
    bottom: -1px;
  }
</style>
