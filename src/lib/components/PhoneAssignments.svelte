<script lang="ts" module>
  type Scope = 'upcoming' | 'overdue' | 'done';
  /** Kept while the app runs, so leaving the tab and coming back finds the same list. */
  const kept: { scope: Scope; course: string | null } = { scope: 'upcoming', course: null };
</script>

<script lang="ts">
  /** The closed iPhone's assignments: filter chips, then what's due, a card for each stretch of time. The dock's + opens the sheet for a new one. */
  import Icon from './Icon.svelte';
  import PhoneQuickAdd from './PhoneQuickAdd.svelte';
  import AssignmentRow from '../ui/AssignmentRow.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import { clock } from '../clock.svelte';
  import { colorVar } from '../colors';
  import { diffDays, dueState } from '../dates';
  import { phone } from '../phone.svelte';
  import { planner } from '../planner.svelte';
  import { Progressive, takeGrouped } from '../progressive.svelte';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import type { Assignment } from '../types';

  let scope = $state<Scope>(kept.scope);
  let courseId = $state<string | null>(kept.course);
  /** A course that was deleted can't stay chosen. */
  const course = $derived(courseId ? planner.courseById.get(courseId) : undefined);

  const lazy = new Progressive();
  $effect(() => {
    kept.scope = scope;
    kept.course = courseId;
    lazy.reset();
  });

  const inCourse = $derived(planner.live.filter((a) => !course || a.courseId === course.id));
  const isLate = (a: Assignment) => dueState(a, clock.today, clock.time) === 'overdue';
  const late = $derived(inCourse.filter((a) => a.status !== 'done' && isLate(a)));

  const groups = $derived.by(() => {
    if (scope === 'overdue') return late.length ? [{ key: 'overdue', label: t('planner.assignments.group.overdue'), items: late }] : [];
    if (scope === 'done') {
      const items = inCourse.filter((a) => a.status === 'done').sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
      return items.length ? [{ key: 'done', label: t('planner.assignments.group.done'), items }] : [];
    }
    const list: { key: string; label: string; items: Assignment[] }[] = [
      { key: 'today', label: t('shell.phone.dueToday'), items: [] },
      { key: 'week', label: t('planner.assignments.group.week'), items: [] },
      { key: 'later', label: t('planner.assignments.group.later'), items: [] },
      { key: 'none', label: t('planner.assignments.group.none'), items: [] },
    ];
    for (const a of inCourse) {
      if (a.status === 'done' || isLate(a)) continue;
      const days = a.dueDate ? diffDays(clock.today, a.dueDate) : null;
      list[days === null ? 3 : days <= 0 ? 0 : days < 7 ? 1 : 2].items.push(a);
    }
    return list.filter((g) => g.items.length);
  });
  const total = $derived(groups.reduce((n, g) => n + g.items.length, 0));
  const shown = $derived(takeGrouped(groups, (g) => g.items, lazy.limit));

  function courseMenu(e: MouseEvent) {
    ui.openMenuAt(
      e.currentTarget as Element,
      [
        { label: t('planner.assignments.allCourses'), checked: !course, action: () => (courseId = null) },
        ...planner.courses.map((c) => ({ label: c.name || t('common.untitled'), dot: colorVar(c.color), checked: course?.id === c.id, action: () => (courseId = c.id) })),
      ],
      { alignRight: true },
    );
  }
</script>

<div class="phone-pills">
  <button class="phone-pill" class:on={scope === 'upcoming'} aria-pressed={scope === 'upcoming'} onclick={() => (scope = 'upcoming')}>{t('planner.assignments.scope.upcoming')}</button>
  <button class="phone-pill" class:on={scope === 'overdue'} aria-pressed={scope === 'overdue'} onclick={() => (scope = 'overdue')}
    >{t('planner.assignments.group.overdue')}{#if late.length}<span class="count">· {fmt.number(late.length)}</span>{/if}</button
  >
  <button class="phone-pill" class:on={scope === 'done'} aria-pressed={scope === 'done'} onclick={() => (scope = 'done')}>{t('planner.assignments.group.done')}</button>
  {#if planner.courses.length}
    <button class="phone-pill" class:on={!!course} onclick={courseMenu} aria-haspopup="menu">
      {#if course}<span class="dot" style:--dot={colorVar(course.color)}></span>{course.name || t('common.untitled')}{:else}{t('common.course')}{/if}
      <Icon name="chevron-down" size={11} stroke={2.4} />
    </button>
  {/if}
</div>

{#each shown as { group: g, items } (g.key)}
  <h2 class="phone-heading">{g.label}</h2>
  <div class="group">
    {#each items as a (a.id)}<AssignmentRow {a} showCourse={!course} />{/each}
  </div>
{:else}
  <EmptyState
    icon="assignment"
    title={scope === 'done' ? t('planner.assignments.noneCompleted') : t('planner.assignments.noAssignments')}
    text={scope === 'done' ? t('planner.assignments.emptyDone') : planner.live.length ? t('planner.assignments.emptyUpcoming') : t('planner.assignments.emptyStart')}
  />
{/each}
{#if lazy.limit < total}<div {@attach lazy.more}></div>{/if}

{#if phone.adding}<PhoneQuickAdd kind="assignment" courseId={course?.id ?? null} onclose={() => (phone.adding = false)} />{/if}

<style>
  .count {
    font-variant-numeric: tabular-nums;
  }
</style>
