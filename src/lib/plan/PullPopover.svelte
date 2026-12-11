<script lang="ts">
  /**
   * "Pull assignments": the Study Hub's open assignments that aren't on this
   * board yet, to tick and add. Course chips narrow the list. Each lands in
   * the first column of its status, linked: the assignment stays the Study
   * Hub's, the card shows it.
   */
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { colorVar } from '../colors';
  import { formatDue } from '../dates';
  import { clock } from '../clock.svelte';
  import { t } from '../i18n';
  import { plan } from '../plan.svelte';
  import { planner } from '../planner.svelte';

  let { anchor, onclose }: { anchor: HTMLElement; onclose: () => void } = $props();

  let course = $state<string | null>(null);
  let chosen = $state<Record<string, boolean>>({});
  let box = $state<HTMLElement>();

  /** Soonest due first, then those with no date. */
  const all = $derived(
    [...plan.pullable].sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')),
  );
  /** Courses with something to pull, in the Study Hub's order; then "No course" if any has none. */
  const courses = $derived(planner.courses.filter((c) => all.some((a) => a.courseId === c.id)));
  const loose = $derived(all.some((a) => !a.courseId || !planner.courseById.has(a.courseId)));
  const list = $derived(
    course === null ? all : all.filter((a) => (course === '' ? !a.courseId || !planner.courseById.has(a.courseId) : a.courseId === course)),
  );
  const picked = $derived(all.filter((a) => chosen[a.id]));
  const allPicked = $derived(list.length > 0 && list.every((a) => chosen[a.id]));

  // Right under its button, its right edge on the button's, kept on screen.
  const place = $derived.by(() => {
    const r = anchor.getBoundingClientRect();
    return { top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) };
  });

  /** The column an assignment will land in: the first one of its status (as `plan.pull` does). */
  function landing(status: string): string {
    const cols = plan.boardColumns;
    const c = cols.find((x) => x.kind === status) ?? cols[0];
    return c ? plan.columnName(c) : '';
  }

  function toggleAll() {
    const to = !allPicked;
    for (const a of list) chosen[a.id] = to;
  }

  function add() {
    if (!picked.length) return;
    plan.pull(picked.map((a) => a.id));
    onclose();
  }

  onMount(() => {
    box?.querySelector<HTMLElement>('input, button')?.focus();
    const down = (e: PointerEvent) => {
      const el = e.target as Node;
      if (box?.contains(el) || anchor.contains(el)) return;
      onclose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onclose();
      anchor.focus();
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  });
</script>

<div class="pull popover" bind:this={box} role="dialog" aria-modal="false" aria-labelledby="plan-pull-title" style:top="{place.top}px" style:right="{place.right}px">
  <div class="head">
    <h2 id="plan-pull-title">{t('plan.pull.title')}</h2>
    <p>{t('plan.pull.text')}</p>
    {#if all.length}
      <button class="select" onclick={toggleAll}>{allPicked ? t('plan.pull.selectNone') : t('plan.pull.selectAll')}</button>
    {/if}
  </div>

  {#if all.length}
    {#if courses.length > 1 || (courses.length && loose)}
      <div class="chips" role="group" aria-label={t('plan.pull.courses')}>
        <button class="chip" class:on={course === null} aria-pressed={course === null} onclick={() => (course = null)}>{t('plan.pull.allCourses')}</button>
        {#each courses as c (c.id)}
          <button class="chip" class:on={course === c.id} aria-pressed={course === c.id} onclick={() => (course = c.id)}>
            <i class="dot" style:background={colorVar(c.color)}></i>{c.name}
          </button>
        {/each}
        {#if loose}
          <button class="chip" class:on={course === ''} aria-pressed={course === ''} onclick={() => (course = '')}>{t('plan.pull.noCourse')}</button>
        {/if}
      </div>
    {/if}

    <ul class="list" aria-label={t('plan.pull.listLabel')}>
      {#each list as a (a.id)}
        {@const c = a.courseId ? planner.courseById.get(a.courseId) : undefined}
        <li>
          <label class="row">
            <input type="checkbox" class="plan-check" bind:checked={chosen[a.id]} />
            <span class="what">
              <span class="title">{a.title || t('plan.card.untitled')}</span>
              {#if c || a.dueDate}
                <span class="sub">
                  {#if c}<span class="course"><i class="dot" style:background={colorVar(c.color)}></i>{c.name}</span>{/if}
                  {#if a.dueDate}<span class:late={a.dueDate < clock.today}>{formatDue(a.dueDate, a.dueTime, clock.today)}</span>{/if}
                </span>
              {/if}
            </span>
            <span class="lands">{landing(a.status)}</span>
          </label>
        </li>
      {/each}
    </ul>

    <div class="foot">
      <span class="hint">{t('plan.pull.lands')}</span>
      <button class="btn small primary" onclick={add} disabled={!picked.length}>
        {picked.length ? t('plan.pull.add', { count: picked.length }) : t('plan.pull.addNone')}
      </button>
    </div>
  {:else}
    <div class="none">
      <Icon name="check-circle" size={18} />
      <span>{planner.live.some((a) => a.status !== 'done') ? t('plan.pull.allOn') : t('plan.pull.noneOpen')}</span>
    </div>
  {/if}
</div>

<style>
  .pull {
    position: fixed;
    z-index: 60;
    width: 400px;
    max-width: calc(100vw - 16px);
    display: flex;
    flex-direction: column;
    padding: 14px 0 12px;
  }
  .head {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 0 16px 10px;
  }
  h2 {
    margin: 0;
    font-size: var(--fs-callout);
    font-weight: var(--fw-600);
    color: var(--text);
  }
  p {
    flex: 1;
    margin: 0;
    font-size: var(--fs-footnote);
    color: var(--text-3);
    text-align: right;
  }
  .select {
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-2);
  }
  .select:hover {
    color: var(--text);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 0 16px 10px;
  }
  .chip {
    height: var(--h-xs);
    padding: 0 10px;
    font-size: var(--fs-footnote);
  }
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    --corner-shape: round;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0 6px;
    max-height: 320px;
    overflow-y: auto;
    border-top: 0.5px solid var(--separator);
    border-bottom: 0.5px solid var(--separator);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 4px 10px;
    border-radius: var(--r-sm);
  }
  .row:hover {
    background: var(--fill);
  }
  .lands {
    flex: none;
    max-width: 110px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  .late {
    color: var(--danger-text);
  }
  .what {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .title {
    font-size: var(--fs-body-ui);
    line-height: 20px;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .sub {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 10px;
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  .course {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 16px 0;
  }
  .hint {
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  .none {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 16px 6px;
    font-size: var(--fs-ui);
    color: var(--text-2);
  }
</style>
