<script lang="ts">
  /**
   * The closed iPhone's Calendar tab: a small month that stays at the top (its
   * name, and Today, are in the bar over it: MobileChrome), and the chosen day
   * under it, in one card, by time. The dock's + puts an event on that day.
   */
  import { calendar, itemsByDay } from '../calendar.svelte';
  import { clock } from '../clock.svelte';
  import { addDays, addMonths, dueState, dueTonight, formatTime, parseDate, startOfMonth, startOfWeek, weekdayNames, type Occurrence } from '../dates';
  import { planner } from '../planner.svelte';
  import { prefs } from '../prefs.svelte';
  import { store } from '../store.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import type { Assignment } from '../types';

  const first = $derived(startOfMonth(calendar.cursor));
  const names = $derived(weekdayNames(prefs.weekStart, 'narrow'));
  /** Whole weeks, as many as the month needs (4 to 6). */
  const days = $derived.by(() => {
    const end = addMonths(first, 1);
    const out: string[] = [];
    for (let day = startOfWeek(first, prefs.weekStart); day < end || out.length % 7; day = addDays(day, 1)) out.push(day);
    return out;
  });
  const items = $derived(itemsByDay(days[0], days[days.length - 1]));

  /** A day's dots: the colours of what's on it, each once, three at most. */
  function dots(day: string): string[] {
    const d = items.get(day);
    if (!d) return [];
    const colors = [...d.allDay, ...d.timed].map((o) => planner.eventColor(o.event));
    for (const a of d.due) if (a.status !== 'done') colors.push(planner.courseColor(a.courseId));
    for (const r of d.rows) colors.push(r.color);
    return [...new Set(colors)].slice(0, 3);
  }

  function pick(day: string) {
    calendar.selected = day;
    if (!day.startsWith(first.slice(0, 7))) calendar.cursor = day;
  }

  // ------------------------------------------------------- the chosen day

  interface Entry {
    key: string;
    color: string;
    /** "HH:MM", or none: it has the whole day. */
    time: string | null;
    title: string;
    sub: string;
    done?: boolean;
    /** Late, or due tonight. */
    pressing?: boolean;
    run: () => void;
  }

  const courseName = (id: string | null) => (id ? (planner.courseById.get(id)?.name ?? '') : '');

  function eventEntry(occ: Occurrence, timed: boolean): Entry {
    const e = occ.event;
    const until = e.startTime && e.endTime && e.endTime !== e.startTime && occ.end === calendar.selected ? t('planner.dates.untilTime', { time: formatTime(e.endTime) }) : '';
    return {
      key: `e:${occ.key}`,
      color: planner.eventColor(e),
      time: timed ? e.startTime : null,
      title: e.title || t('planner.untitledEvent'),
      // One that began on an earlier day has no time beside it, so when it ends comes first.
      sub: (!timed && until) || e.location || courseName(e.courseId) || until,
      run: () => planner.openEvent(e.id, occ.start),
    };
  }
  function dueEntry(a: Assignment): Entry {
    const state = dueState(a, clock.today, clock.time);
    const kind = t('planner.capture.kind.assignment');
    const course = courseName(a.courseId);
    return {
      key: `a:${a.id}`,
      color: planner.courseColor(a.courseId),
      time: a.dueTime,
      title: t('shell.phone.titleDue', { title: a.title || t('common.untitled') }),
      sub: course ? `${course} · ${kind}` : kind,
      done: a.status === 'done',
      pressing: state === 'overdue' || (state === 'today' && dueTonight(a.dueDate, a.dueTime, clock.today)),
      run: () => planner.openAssignment(a.id),
    };
  }

  const agenda = $derived.by<Entry[]>(() => {
    const d = itemsByDay(calendar.selected, calendar.selected).get(calendar.selected);
    if (!d) return [];
    const list = [
      ...d.allDay.map((o) => eventEntry(o, false)),
      ...d.timed.map((o) => eventEntry(o, true)),
      ...d.due.map(dueEntry),
      ...d.rows.map(
        (r): Entry => ({
          key: `r:${r.key}`,
          color: r.color,
          time: r.time,
          title: store.byId.get(r.row.id)?.title || t('common.untitled'),
          sub: store.byId.get(r.dbId)?.title || t('common.untitledDatabase'),
          run: () => store.open(r.row.id),
        }),
      ),
    ];
    return list.sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''));
  });

  // --------------------------------------- a swipe turns to the next month

  let from: { x: number; y: number } | null = null;
  function touchstart(e: TouchEvent) {
    const p = e.touches[0];
    from = e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : null;
  }
  function touchend(e: TouchEvent) {
    if (!from) return;
    const p = e.changedTouches[0];
    const dx = p.clientX - from.x;
    const dy = p.clientY - from.y;
    from = null;
    if (Math.abs(dx) < 48 || Math.abs(dx) < 2 * Math.abs(dy)) return;
    const back = getComputedStyle(e.currentTarget as Element).direction === 'rtl' ? dx < 0 : dx > 0;
    calendar.turnTo(addMonths(first, back ? -1 : 1));
  }
</script>

<div class="phone-cal">
  <div class="month" class:six={days.length > 35} ontouchstart={touchstart} ontouchend={touchend} ontouchcancel={() => (from = null)}>
    <div class="names" aria-hidden="true">{#each names as n, i (i)}<span>{n}</span>{/each}</div>
    <div class="days">
      {#each days as day (day)}
        <button
          type="button"
          class:out={!day.startsWith(first.slice(0, 7))}
          class:now={day === clock.today}
          class:on={day === calendar.selected}
          aria-pressed={day === calendar.selected}
          aria-label={fmt.date(parseDate(day), { weekday: 'long', month: 'long', day: 'numeric' })}
          onclick={() => pick(day)}
        >
          <span class="num">{fmt.number(parseDate(day).getDate())}</span>
          <span class="dots">{#each dots(day) as color (color)}<i style:background={color}></i>{/each}</span>
        </button>
      {/each}
    </div>
  </div>

  <section aria-label={t('planner.calendar.selectedDay')}>
    <h2 class="phone-heading">
      {t('shell.phone.dayItems', { count: agenda.length, date: fmt.date(parseDate(calendar.selected), { weekday: 'long', month: 'short', day: 'numeric' }) })}
    </h2>
    <div class="phone-card">
      {#each agenda as item (item.key)}
        <button type="button" class="item" class:done={item.done} onclick={item.run}>
          <span class="bar" style:background={item.color}></span>
          <span class="time" class:pressing={item.pressing}>{item.time ? formatTime(item.time) : t('planner.dates.allDay')}</span>
          <span class="text">
            <span class="title">{item.title}</span>
            {#if item.sub}<span class="sub">{item.sub}</span>{/if}
          </span>
        </button>
      {:else}
        <p>{t('planner.calendar.nothingScheduled')}</p>
      {/each}
    </div>
  </section>
</div>

<style>
  .phone-cal {
    padding: 0 16px 8px;
  }
  .month {
    position: sticky;
    top: 0;
    z-index: 2;
    margin: 0 -16px;
    padding: 4px 14px 6px;
    background: var(--bg);
    box-shadow: inset 0 -1px 0 var(--row-line);
    touch-action: pan-y;
  }
  .names,
  .days {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
  }
  .names span {
    padding-bottom: 4px;
    font-size: 11px;
    line-height: 16px;
    font-weight: 600;
    text-align: center;
    color: var(--text-3);
  }
  /* About 250px in all: a month that runs over six weeks has them a little closer. */
  .days button {
    display: flex;
    flex-direction: column;
    align-items: center;
    height: 44px;
    padding-top: 3px;
  }
  .six .days button {
    height: 38px;
    padding-top: 1px;
  }
  .num {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    font-size: 15px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }
  .out .num {
    font-weight: 400;
    color: var(--text-4);
  }
  .now .num {
    background: var(--fill-2);
    font-weight: 600;
  }
  .on .num {
    background: var(--text);
    color: var(--bg);
    font-weight: 600;
  }
  .days button:active:not(.on) .num {
    background: var(--fill-2);
  }
  .dots {
    display: flex;
    gap: 2px;
    height: 4px;
    margin-top: 1px;
  }
  .dots i {
    width: 4px;
    height: 4px;
    border-radius: 50%;
  }

  .item {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 54px;
    padding: 9px 14px;
    text-align: left;
  }
  .item + .item::before {
    content: '';
    position: absolute;
    top: 0;
    left: 44px;
    right: 0;
    height: 1px;
    background: var(--row-line);
  }
  .item:active {
    background: var(--fill);
  }
  .bar {
    flex: none;
    width: 3px;
    height: 34px;
    border-radius: 1.5px;
  }
  .time {
    flex: none;
    width: 70px;
    margin-left: 11px;
    font-size: 13px;
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .time.pressing {
    color: var(--due);
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .title,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-size: 14.5px;
    line-height: 19px;
    font-weight: 600;
    letter-spacing: -0.008em;
  }
  .sub {
    font-size: 12px;
    line-height: 15px;
    color: var(--text-3);
  }
  .done .title {
    font-weight: 500;
    color: var(--text-3);
    text-decoration: line-through;
  }
  p {
    margin: 0;
    padding: 17px 14px;
    font-size: 13.5px;
    line-height: 20px;
    text-align: center;
    color: var(--text-3);
  }
</style>
