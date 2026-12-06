<script lang="ts">
  /**
   * The Study Hub: Assignments, Flashcards and Courses in one place, under a
   * segmented control. Each tab is the view it always was; the hub only picks
   * which one shows. The tab is part of the place (store.openStudy), so each
   * of the window's tabs keeps its own, and the last one chosen is where the
   * sidebar opens the hub next time.
   */
  import Segmented from '../ui/Segmented.svelte';
  import AssignmentsView from './AssignmentsView.svelte';
  import FlashcardsView from './FlashcardsView.svelte';
  import CoursesView from './CoursesView.svelte';
  import { cards } from '../cards.svelte';
  import { clock } from '../clock.svelte';
  import { dueState } from '../dates';
  import { planner } from '../planner.svelte';
  import { store, type StudyTab } from '../store.svelte';
  import { t } from '../i18n';

  let { tab }: { tab: StudyTab } = $props();

  const overdue = $derived(planner.dueSoon.some((a) => dueState(a, clock.today, clock.time) === 'overdue'));

  /** Each tab with what's waiting in it: assignments due within a week, cards due today, and how many courses. */
  const tabs = $derived<{ value: StudyTab; label: string; count: number; countTip: string }[]>([
    {
      value: 'assignments',
      label: t('common.views.assignments'),
      count: planner.dueSoon.length,
      countTip: t(overdue ? 'shell.sidebar.dueSoonOverdue' : 'shell.sidebar.dueSoon', { count: planner.dueSoon.length }),
    },
    { value: 'cards', label: t('common.views.flashcards'), count: cards.dueCount, countTip: t('shell.sidebar.cardsToStudy', { count: cards.dueCount }) },
    { value: 'courses', label: t('common.views.courses'), count: planner.courses.length, countTip: t('planner.courses.summary', { count: planner.courses.length }) },
  ]);
</script>

<div class="hub">
  <div class="hub-bar">
    <Segmented options={tabs} value={tab} onchange={(v) => store.openStudy(v)} label={t('common.views.studyHub')} />
  </div>
  <!-- Keyed, so a tab arrives the way a view does (a short fade). -->
  {#key tab}
    <div class="hub-body" data-tab={tab}>
      {#if tab === 'assignments'}
        <AssignmentsView />
      {:else if tab === 'cards'}
        <FlashcardsView />
      {:else}
        <CoursesView />
      {/if}
    </div>
  {/key}
</div>

<style>
  /* The bar keeps the views' column (app.css .view), so the control sits
     right above each tab's large title. A row, so the control is as wide as
     its segments, like the ones inside the views. */
  .hub-bar {
    display: flex;
    width: 100%;
    max-width: calc(1040px + 2 * var(--page-pad));
    margin: 0 auto;
    padding: 32px var(--page-pad) 0;
  }
  /* The tab's own view, closer under the bar than under a nav row. */
  .hub-body > :global(.view) {
    padding-top: 24px;
  }
  .hub-body {
    animation: hub-tab 160ms var(--ease-out) backwards;
  }
  @keyframes hub-tab {
    from {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .hub-body {
      animation: none;
    }
  }
</style>
