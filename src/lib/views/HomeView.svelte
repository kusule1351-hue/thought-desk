<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import AssignmentRow from '../ui/AssignmentRow.svelte';
  import CaptureBox from '../ui/CaptureBox.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import MiniBars, { type Bar } from '../ui/MiniBars.svelte';
  import SetupCard from '../ui/SetupCard.svelte';
  import SponsorGoal from '../ui/SponsorGoal.svelte';
  import { itemsByDay } from '../calendar.svelte';
  import { clock } from '../clock.svelte';
  import { addDays, dueState, formatDate, parseDate, startOfWeek, toISODate } from '../dates';
  import { isPhone } from '../platform';
  import { planner } from '../planner.svelte';
  import { prefs } from '../prefs.svelte';
  import { store } from '../store.svelte';
  import { todos } from '../todos.svelte';
  import { cards } from '../cards.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';

  /** How far each graph looks: days of work ahead, weeks of work done. */
  const DAYS = 14;
  const WEEKS = 8;

  // To-dos are only counted here (the line under the greeting).
  onMount(() => void todos.load());

  const greeting = $derived.by(() => {
    const h = Number(clock.time.slice(0, 2));
    // A greeting uses the first name only.
    const name = prefs.name.trim().split(/\s+/)[0] ?? '';
    if (h < 5) return name ? t('planner.home.greeting.lateName', { name }) : t('planner.home.greeting.late');
    if (h < 12) return name ? t('planner.home.greeting.morningName', { name }) : t('planner.home.greeting.morning');
    if (h < 18) return name ? t('planner.home.greeting.afternoonName', { name }) : t('planner.home.greeting.afternoon');
    return name ? t('planner.home.greeting.eveningName', { name }) : t('planner.home.greeting.evening');
  });
  const dateLine = $derived(fmt.date(parseDate(clock.today), { weekday: 'long', month: 'long', day: 'numeric' }));

  /** Assignments still to do that have a due date, soonest first. */
  const open = $derived(planner.live.filter((a) => a.status !== 'done' && a.dueDate));
  const late = $derived(open.filter((a) => dueState(a, clock.today, clock.time) === 'overdue'));
  const dueThisWeek = $derived(open.filter((a) => a.dueDate! <= addDays(clock.today, 7)).length);
  const openTodos = $derived(todos.items.length - Object.values(todos.done).filter(Boolean).length);

  const longDay = (day: string) => (day === clock.today ? t('common.today') : fmt.date(parseDate(day), { weekday: 'long', month: 'long', day: 'numeric' }));
  const tip = (label: string, items: string[]) => t('planner.home.graphTip', { label, items: items.join(' · ') });

  /** Each of the next two weeks: assignments due that day, and events on it. */
  const workload = $derived.by(() => {
    const to = addDays(clock.today, DAYS - 1);
    const byDay = itemsByDay(clock.today, to);
    const lateIds = new Set(late.map((a) => a.id));
    const due = new Map<string, number>();
    for (const a of open) {
      if (a.dueDate! <= to && !lateIds.has(a.id)) due.set(a.dueDate!, (due.get(a.dueDate!) ?? 0) + 1);
    }
    const days = Array.from({ length: DAYS }, (_, i) => {
      const day = addDays(clock.today, i);
      const items = byDay.get(day);
      return { day, assignments: due.get(day) ?? 0, events: items ? items.allDay.length + items.timed.length : 0 };
    });
    return { days, assignments: days.reduce((n, d) => n + d.assignments, 0), events: days.reduce((n, d) => n + d.events, 0) };
  });
  const workloadBars = $derived.by(() => {
    const bars: Bar[] = workload.days.map((d) => {
      const items: string[] = [];
      if (d.assignments) items.push(t('planner.home.nAssignments', { count: d.assignments }));
      if (d.events) items.push(t('planner.home.nEvents', { count: d.events }));
      if (!items.length) items.push(t('planner.home.nothingThatDay'));
      return {
        key: d.day,
        label: fmt.date(parseDate(d.day), { weekday: 'narrow' }),
        tip: tip(longDay(d.day), items),
        parts: [d.assignments, d.events],
        now: d.day === clock.today,
      };
    });
    // What's already late stands apart from the days, before them.
    if (late.length) {
      const label = t('planner.assignments.group.overdue');
      bars.unshift({ key: 'late', label, tip: tip(label, [t('planner.home.nAssignments', { count: late.length })]), parts: [late.length], warn: true, fit: true });
    }
    return bars;
  });

  const summary = $derived.by(() => {
    const parts: string[] = [];
    parts.push(t('planner.home.eventsToday', { count: workload.days[0].events }));
    if (dueThisWeek) parts.push(late.length ? t('planner.home.dueThisWeekOverdue', { count: dueThisWeek, overdue: late.length }) : t('planner.dueThisWeek', { count: dueThisWeek }));
    if (openTodos) parts.push(t('planner.home.todos', { count: openTodos }));
    if (cards.dueCount) parts.push(t('planner.home.flashcardsToStudy', { count: cards.dueCount }));
    return parts.join(' · ');
  });

  /** Assignments finished in each of the last eight weeks, this week last. */
  const finished = $derived.by(() => {
    const first = addDays(startOfWeek(clock.today, prefs.weekStart), -7 * (WEEKS - 1));
    const weeks = Array.from({ length: WEEKS }, (_, i) => ({ start: addDays(first, 7 * i), count: 0 }));
    for (const a of planner.live) {
      if (a.status !== 'done' || !a.completedAt) continue;
      const day = toISODate(new Date(a.completedAt));
      if (day < first) continue;
      for (let i = WEEKS - 1; i >= 0; i--) {
        if (day >= weeks[i].start) {
          weeks[i].count++;
          break;
        }
      }
    }
    return weeks;
  });
  const finishedBars = $derived(
    finished.map((w, i): Bar => {
      const last = i === WEEKS - 1;
      const name = last ? t('planner.home.thisWeek') : t('planner.home.weekOf', { date: formatDate(w.start) });
      return {
        key: w.start,
        // Only the ends are named: the first week by its date, the last as now.
        label: last ? t('planner.home.thisWeek') : i === 0 ? formatDate(w.start) : '',
        tip: tip(name, [t('planner.home.nFinished', { count: w.count })]),
        parts: [w.count],
        now: last,
        align: last ? 'end' : i === 0 ? 'start' : undefined,
      };
    }),
  );
  const finishedAny = $derived(finished.some((w) => w.count));

  /** Cards to study today, then the ones coming due on each day after. */
  const cardDays = $derived([cards.dueCount, ...cards.ahead]);
  const cardBars = $derived(
    cardDays.map((count, i): Bar => {
      const day = addDays(clock.today, i);
      return {
        key: day,
        label: i === 0 ? t('common.today') : fmt.date(parseDate(day), { weekday: 'short' }),
        tip: tip(longDay(day), [t('planner.home.nCards', { count })]),
        parts: [count],
        now: i === 0,
      };
    }),
  );

  /** The three things due soonest (anything late comes first). */
  const next = $derived(open.slice(0, 3));
</script>

<div class="view home">
  <header class="view-head">
    <div>
      <div class="eyebrow date">{dateLine}</div>
      <h1 class="view-title">{greeting}</h1>
      <p class="view-sub">{summary}</p>
      {#if !isPhone}<SponsorGoal />{/if}
    </div>
  </header>

  <SetupCard />

  <div class="group capture-card">
    <CaptureBox inline onsaved={() => void todos.load()} />
  </div>

  <div class="columns">
    <div class="col">
      <section>
        <h2 class="group-title">
          <span>{t('planner.home.workload')}</span>
          <button class="see-all" onclick={() => store.go('calendar')}>{t('common.views.calendar')} <Icon name="chevron-right" size={12} stroke={2.2} /></button>
        </h2>
        {#if workload.assignments || workload.events || late.length}
          <div class="group graph">
            <div class="graph-head">
              <div class="hero">
                <span class="hero-value">{fmt.number(workload.assignments)}</span>
                <span class="hero-label">{t('planner.home.workloadDue', { count: workload.assignments })}</span>
              </div>
              <div class="legend" aria-hidden="true">
                <span><i></i>{t('common.views.assignments')}</span>
                <span><i class="second"></i>{t('planner.home.events')}</span>
              </div>
            </div>
            <MiniBars bars={workloadBars} name={t('planner.home.workload')} />
          </div>
        {:else}
          <div class="group"><EmptyState compact icon="calendar" title={t('planner.home.workloadEmpty')} text={t('planner.home.workloadEmptyText')} /></div>
        {/if}
      </section>

      <section>
        <h2 class="group-title">
          <span>{t('planner.home.nextUp')}</span>
          <button class="see-all" onclick={() => store.openStudy('assignments')}>{t('common.views.assignments')} <Icon name="chevron-right" size={12} stroke={2.2} /></button>
        </h2>
        {#if next.length}
          <div class="group">
            {#each next as a (a.id)}
              <AssignmentRow {a} />
            {/each}
          </div>
        {:else}
          <div class="group"><EmptyState compact icon="assignment" title={t('planner.home.nothingNext')} text={t('planner.home.nothingNextText')} /></div>
        {/if}
      </section>
    </div>

    <div class="col">
      <section>
        <h2 class="group-title"><span>{t('planner.home.finished')}</span></h2>
        {#if finishedAny}
          <div class="group graph">
            <div class="graph-head">
              <div class="hero">
                <span class="hero-value">{fmt.number(finished[WEEKS - 1].count)}</span>
                <span class="hero-label">{t('planner.home.finishedThisWeek', { count: finished[WEEKS - 1].count })}</span>
              </div>
            </div>
            <MiniBars bars={finishedBars} name={t('planner.home.finished')} />
          </div>
        {:else}
          <div class="group"><EmptyState compact icon="assignment" title={t('planner.home.finishedEmpty')} text={t('planner.home.finishedEmptyText')} /></div>
        {/if}
      </section>

      <section>
        <h2 class="group-title">
          <span>{t('planner.home.cardsAhead')}</span>
          <button class="see-all" onclick={() => store.openStudy('cards')}>{t('common.views.flashcards')} <Icon name="chevron-right" size={12} stroke={2.2} /></button>
        </h2>
        {#if cardDays.some(Boolean)}
          <div class="group graph">
            <div class="graph-head">
              <div class="hero">
                <span class="hero-value">{fmt.number(cards.dueCount)}</span>
                <span class="hero-label">{t('planner.home.cardsToday', { count: cards.dueCount })}</span>
              </div>
            </div>
            <MiniBars bars={cardBars} name={t('planner.home.cardsAhead')} />
          </div>
        {:else if cards.total}
          <div class="group"><EmptyState compact icon="cards" title={t('planner.home.cardsClear')} text={t('planner.home.cardsClearText')} /></div>
        {:else}
          <div class="group"><EmptyState compact icon="cards" title={t('planner.home.cardsEmpty')} text={t('planner.home.cardsEmptyText')} /></div>
        {/if}
      </section>
    </div>
  </div>
</div>

<style>
  .date {
    margin-bottom: 4px;
    font-size: var(--fs-ui);
  }
  .capture-card {
    padding: 16px;
    margin-bottom: 24px;
  }
  /* Sections keep the grouped-list rhythm: 24px between them. */
  .col > section + section {
    margin-top: 24px;
  }
  .columns {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
    gap: 0 32px;
    align-items: start;
  }
  .see-all {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    height: var(--h-xs);
    padding: 0 6px 0 8px;
    margin-right: -6px;
    border-radius: var(--r-xs);
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-3);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .see-all:hover {
    background: var(--fill);
    color: var(--text);
  }

  /* A graph: its one number, said in words, then the bars. */
  .graph {
    padding: 16px 12px 8px;
  }
  .graph-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 16px;
    padding: 0 4px;
    margin-bottom: 4px;
  }
  .hero {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .hero-value {
    font-size: 28px;
    line-height: 34px;
    font-weight: var(--fw-700);
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }
  .hero-label {
    font-size: var(--fs-ui);
    color: var(--text-2);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px 12px;
    padding-top: 2px;
    font-size: var(--fs-caption);
    line-height: 16px;
    color: var(--text-3);
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
  }
  .legend i {
    width: 8px;
    height: 8px;
    border-radius: var(--r-2xs);
    background: var(--accent);
  }
  .legend i.second {
    background: var(--text-4);
  }

  /* One column when the pane is narrow (pane-size.ts). */
  :global([data-below-720]) .columns {
    grid-template-columns: minmax(0, 1fr);
    /* With the 4px a column's first heading keeps above it: 24px, as between sections. */
    row-gap: 20px;
  }
</style>
