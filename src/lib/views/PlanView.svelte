<script lang="ts">
  /**
   * Plan: a board of columns and cards (docs/plan.md). The board's name is
   * its switcher; Pull assignments brings Study Hub assignments onto it; New
   * card makes one and opens it beside the board. A row of filters narrows
   * what shows. Cards and columns are dragged with the pointer
   * (plan-drag.svelte.ts), or moved with Alt and the arrow keys.
   *
   * Keys while the board has focus: N adds a card (in the column of the card
   * focused, else the first To do one), / goes to the filter.
   */
  import { onMount } from 'svelte';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import Icon from '../components/Icon.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import SearchField from '../ui/SearchField.svelte';
  import PlanColumn from '../plan/PlanColumn.svelte';
  import PlanInspector from '../plan/PlanInspector.svelte';
  import PullPopover from '../plan/PullPopover.svelte';
  import { colorVar } from '../colors';
  import { t } from '../i18n';
  import { MAX_COLUMNS, plan, type Lane } from '../plan.svelte';
  import { planDrag, still } from '../plan-drag.svelte';
  import { planner } from '../planner.svelte';
  import { prefs } from '../prefs.svelte';
  import { ui, type MenuItem } from '../ui.svelte';

  let board = $state<HTMLElement>();
  let search = $state<HTMLElement>();
  let pullButton = $state<HTMLButtonElement>();
  let pullOpen = $state(false);
  /** "Add first task" was chosen: the empty board's columns show, to type in. */
  let started = $state(false);

  onMount(() => {
    void plan.load();
    return () => void plan.flushTyping();
  });

  const name = $derived(plan.board ? plan.boardName(plan.board) : '');
  /** Under the name: "3 in progress · 1 overdue" (only the parts that aren't 0). */
  const summary = $derived.by(() => {
    const open = plan.items.filter((i) => i.status !== 'done');
    const doing = open.filter((i) => i.status === 'doing').length;
    const late = open.filter((i) => i.dueDate !== null && plan.daysUntil(i.dueDate) < 0).length;
    const parts: string[] = [];
    if (doing) parts.push(t('plan.summary.doing', { count: doing }));
    if (late) parts.push(t('plan.summary.overdue', { count: late }));
    return parts.join(' · ');
  });
  const empty = $derived(plan.loaded && !plan.items.length && !plan.filtering && !started && !plan.composing);
  const ms = still() ? 0 : 200;

  /** Columns hidden past an edge: that edge fades (the design spec's edge affordance). */
  let edges = $state({ start: false, end: false });
  function measureEdges() {
    const b = board;
    if (!b) return;
    const max = b.scrollWidth - b.clientWidth;
    const start = b.scrollLeft > 1;
    const end = max - b.scrollLeft > 1;
    if (start !== edges.start || end !== edges.end) edges = { start, end };
  }
  $effect(() => {
    const b = board;
    // Again once the columns are there, or other ones.
    void [plan.loaded, empty, cells.length];
    if (!b) return;
    // The board narrows (the inspector), columns grow or fold, the window resizes.
    const ro = new ResizeObserver(measureEdges);
    ro.observe(b);
    const track = b.querySelector('.track');
    if (track) ro.observe(track);
    return () => ro.disconnect();
  });

  /** The inspector: in from the right edge, out the same way (only moved and faded, nothing laid out again meanwhile). */
  function dock(_node: HTMLElement) {
    if (still()) return { duration: 0 };
    return { duration: 180, easing: cubicOut, css: (u: number) => `opacity: ${u}; transform: translateX(${(1 - u) * 32}px);` };
  }

  type Cell = { key: string; lane: Lane; gap: boolean };
  /**
   * The columns. One being dragged stays (hidden, the gap where it would land)
   * and moves to that place: never taken out and put back, so it keeps its
   * scroll, and letting go changes nothing on the page but showing it.
   */
  const cells = $derived.by((): Cell[] => {
    const dragged = planDrag.kind === 'column' ? planDrag.id : null;
    const own = dragged ? plan.lanes.find((l) => l.column.id === dragged) : undefined;
    const list: Cell[] = plan.lanes.filter((l) => l !== own).map((lane) => ({ key: lane.column.id, lane, gap: false }));
    if (own) list.splice(Math.min(planDrag.index, list.length), 0, { key: own.column.id, lane: own, gap: true });
    return list;
  });
  const indexOf = (id: string) => plan.boardColumns.findIndex((c) => c.id === id);

  // ---------------------------------------------------------------- menus

  function boardMenu(anchor: Element) {
    const current = plan.board;
    const items: MenuItem[] = [
      { header: t('plan.board.boards') },
      ...plan.ordered.map((b) => ({ label: plan.boardName(b), icon: 'board', checked: b.id === current?.id, action: () => plan.switchBoard(b.id) })),
      { separator: true },
      { label: t('plan.board.new'), icon: 'plus', action: () => void plan.newBoard() },
      { label: t('plan.board.rename'), icon: 'pencil', disabled: !current, action: () => current && void plan.renameBoard(current.id) },
      {
        label: t('plan.board.delete'),
        icon: 'trash',
        danger: true,
        disabled: !current || plan.boards.length <= 1,
        action: () => current && plan.deleteBoard(current.id),
      },
    ];
    ui.openMenuAt(anchor, items);
  }

  const courseLabel = $derived.by(() => {
    const f = plan.filter.course;
    if (f === null) return t('plan.filter.course');
    if (f === '') return t('plan.filter.noCourse');
    return planner.courseById.get(f)?.name ?? t('plan.filter.course');
  });

  function courseMenu(anchor: Element) {
    const f = plan.filter.course;
    ui.openMenuAt(anchor, [
      { label: t('plan.filter.anyCourse'), checked: f === null, action: () => (plan.filter.course = null) },
      { label: t('plan.filter.noCourse'), checked: f === '', action: () => (plan.filter.course = '') },
      ...planner.courses.map((c) => ({ label: c.name, dot: colorVar(c.color), checked: f === c.id, action: () => (plan.filter.course = c.id) })),
    ]);
  }

  const PRIORITY_LABELS = [t('plan.filter.priority'), t('plan.priority.low'), t('plan.priority.medium'), t('plan.priority.high')];

  function priorityMenu(anchor: Element) {
    const p = plan.filter.priority;
    ui.openMenuAt(anchor, [
      { label: t('plan.filter.anyPriority'), checked: p === 0, action: () => (plan.filter.priority = 0) },
      { label: t('plan.priority.high'), checked: p === 3, action: () => (plan.filter.priority = 3) },
      { label: t('plan.priority.medium'), checked: p === 2, action: () => (plan.filter.priority = 2) },
      { label: t('plan.priority.low'), checked: p === 1, action: () => (plan.filter.priority = 1) },
    ]);
  }

  function clearFilters() {
    Object.assign(plan.filter, { text: '', course: null, priority: 0, week: false });
  }

  // ------------------------------------------------------------- keyboard

  function addInto(columnId: string | null) {
    const column = (columnId && plan.boardColumns.find((c) => c.id === columnId)) || plan.boardColumns.find((c) => c.kind === 'todo') || plan.boardColumns[0];
    if (!column) return;
    started = true;
    if (column.collapsed) plan.toggleCollapsed(column.id);
    plan.composing = column.id;
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || ui.anyModalOpen || ui.menu || planDrag.kind) return;
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea, select, [contenteditable="true"], [contenteditable="plaintext-only"], .inspector')) return;
    if ((e.key === 'n' || e.key === 'N') && !e.shiftKey) {
      e.preventDefault();
      const lane = el.closest<HTMLElement>('[data-lane]');
      addInto(lane?.dataset.lane ?? null);
    } else if (e.key === '/') {
      e.preventDefault();
      search?.querySelector('input')?.focus();
    } else if (e.key === 'Escape' && plan.inspecting && !pullOpen) {
      e.preventDefault();
      plan.inspecting = null;
    }
  }
</script>

<svelte:window {onkeydown} />

<div class="plan">
  <div class="main">
  <header class="top">
    <div class="heading">
      <button class="board-name" onclick={(e) => boardMenu(e.currentTarget)} aria-haspopup="menu" aria-label={t('plan.board.switch', { name })} data-tip={t('plan.board.switchTip')}>
        <h1>{name}</h1>
        <Icon name="chevron-down" size={18} stroke={2} />
      </button>
      {#if summary}<p class="view-sub">{summary}</p>{/if}
    </div>
    <div class="actions">
      <button class="btn" bind:this={pullButton} onclick={() => (pullOpen = !pullOpen)} aria-haspopup="dialog" aria-expanded={pullOpen}>
        <Icon name="assignment" size={15} stroke={1.8} />
        {t('plan.pull.button')}
      </button>
      <button class="btn primary" onclick={() => plan.newCard()}>
        <Icon name="plus" size={15} stroke={2} />
        {t('plan.newCard')}
      </button>
    </div>
  </header>

  <div class="filters" role="toolbar" aria-label={t('plan.filter.label')}>
    <div class="search" bind:this={search}>
      <SearchField bind:value={plan.filter.text} placeholder={t('plan.filter.search')} small />
    </div>
    <button class="chip" class:on={plan.filter.course !== null} onclick={(e) => courseMenu(e.currentTarget)} aria-haspopup="menu">
      {courseLabel}<Icon name="chevron-down" size={12} stroke={2} />
    </button>
    <button class="chip" class:on={plan.filter.priority > 0} onclick={(e) => priorityMenu(e.currentTarget)} aria-haspopup="menu">
      {PRIORITY_LABELS[plan.filter.priority]}<Icon name="chevron-down" size={12} stroke={2} />
    </button>
    <button class="chip" class:on={plan.filter.week} aria-pressed={plan.filter.week} onclick={() => (plan.filter.week = !plan.filter.week)}>
      {t('plan.filter.week')}
    </button>
    {#if plan.filtering}
      <button class="clear" onclick={clearFilters}>{t('plan.filter.clear')}</button>
    {/if}
    <span class="grow"></span>
    <button class="chip" class:on={prefs.planHideDone} aria-pressed={prefs.planHideDone} onclick={() => (prefs.planHideDone = !prefs.planHideDone)}>
      <Icon name="eye-off" size={14} stroke={1.8} />{t('plan.filter.hideDone')}
    </button>
  </div>

    <div
      class="board"
      class:dragging={!!planDrag.kind}
      class:fade-start={edges.start}
      class:fade-end={edges.end}
      bind:this={board}
      onscroll={measureEdges}
    >
      {#if !plan.loaded}
        <!-- Loading: nothing yet (it's quick). -->
      {:else if empty}
        <div class="first">
          <!-- A ghost of the four columns behind the words. -->
          <div class="ghost-cols" aria-hidden="true"><i></i><i></i><i></i><i></i></div>
          <EmptyState icon="board" title={t('plan.empty.title')} text={t('plan.empty.text')}>
            <button class="btn primary" onclick={() => addInto(null)}>{t('plan.newCard')}</button>
            <button class="btn" onclick={() => pullButton?.click()}>{t('plan.pull.button')}</button>
          </EmptyState>
          <p class="first-hint">{t('plan.empty.hint')}</p>
          <button class="sample" onclick={() => plan.loadSample()}>{t('plan.empty.sample')}</button>
        </div>
      {:else}
        <div class="track">
          {#each cells as cell (cell.key)}
            <div class="cell" class:gap={cell.gap} data-col-slot={cell.gap ? '' : undefined} aria-hidden={cell.gap || undefined} animate:flip={{ duration: ms }}>
              <PlanColumn lane={cell.lane} {board} index={indexOf(cell.lane.column.id)} count={plan.boardColumns.length} />
            </div>
          {/each}
          {#if plan.boardColumns.length < MAX_COLUMNS}
            <button class="add-column" onclick={() => void plan.addColumn()} aria-label={t('plan.column.add')} data-tip={t('plan.column.add')}>
              <Icon name="plus" size={16} stroke={2} />
            </button>
          {/if}
        </div>
      {/if}
    </div>
  </div>

  <!-- Beside the whole view (its header and filters end where the board does); the board narrows and stays usable. -->
  {#if plan.inspecting && plan.itemById.has(plan.inspecting)}
    <div class="dock" transition:dock>
      <PlanInspector id={plan.inspecting} {board} />
    </div>
  {/if}

  {#if pullOpen && pullButton}
    <PullPopover anchor={pullButton} onclose={() => (pullOpen = false)} />
  {/if}
</div>

<style>
  .plan {
    display: flex;
    height: 100%;
    min-height: 0;
    /* Full width (a board wants it), the left edge on --page-pad like other views' titles. */
    --plan-pad: var(--page-pad);
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  /* The inspector's place: as tall as the view, its own width from the first frame. */
  .dock {
    flex: none;
    display: flex;
    width: 380px;
    max-width: 45%;
    min-height: 0;
  }
  .top {
    flex: none;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 32px var(--plan-pad) 16px;
  }
  .heading {
    min-width: 0;
  }
  .board-name {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    /* Its hover fill reaches 8px past the text, so it's 8px wider than the heading. */
    max-width: calc(100% + 8px);
    min-width: 0;
    height: 44px;
    margin-left: -8px;
    padding: 0 8px;
    border-radius: var(--r-md);
    color: var(--text-3);
    transition: background-color var(--dur-fast) var(--ease);
  }
  .board-name:hover {
    background: var(--fill);
  }
  h1 {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 32px;
    line-height: 40px;
    font-weight: var(--fw-700);
    letter-spacing: -0.026em;
    color: var(--text);
  }
  .view-sub {
    margin: 0;
  }
  .actions {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }
  .filters {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 0 var(--plan-pad) 16px;
  }
  /*
   * 220px where there's room, down to 132px before the row wraps (a narrow
   * window, or the inspector open). Lines break on the flex basis, so the
   * basis is the small size; the outsized grow takes the spare room up to
   * 220px before the spacer gets any. The set min-width stands in for the
   * automatic one, which is the input's own ~200px.
   */
  .search {
    flex: 100 1 132px;
    min-width: 132px;
    max-width: 220px;
    margin-right: 4px;
  }
  .chip {
    gap: 4px;
  }
  .grow {
    flex: 1;
  }
  .clear {
    height: var(--h-sm);
    padding: 0 8px;
    border-radius: var(--r-sm);
    font-size: var(--fs-ui);
    font-weight: var(--fw-500);
    color: var(--text-2);
  }
  .clear:hover {
    background: var(--fill);
    color: var(--text);
  }
  .board {
    position: relative;
    flex: 1;
    min-height: 0;
    min-width: 0;
    overflow-x: auto;
    overflow-y: hidden;
    container-type: inline-size;
    scroll-snap-type: x proximity;
    scroll-padding-inline: var(--plan-pad);
    overscroll-behavior-x: contain;
    scrollbar-width: thin;
    --fade: 32px;
  }
  /*
   * A drag (and its settling) scrolls the board itself near its edges:
   * snapping would fight that, and snap the board sideways on the frame the
   * card or column lands. Back on only once it has.
   */
  .board.dragging {
    scroll-snap-type: none;
  }
  /* Columns hidden past an edge: a 32px fade there (none when there's nothing more to see). */
  .board.fade-start {
    mask-image: linear-gradient(to right, transparent, #000 var(--fade));
  }
  .board.fade-end {
    mask-image: linear-gradient(to left, transparent, #000 var(--fade));
  }
  .board.fade-start.fade-end {
    mask-image: linear-gradient(to right, transparent, #000 var(--fade), #000 calc(100% - var(--fade)), transparent);
  }
  /* Room on both sides: the first column on the page's edge, the same after the last (the + tile). */
  .track {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    width: max-content;
    height: 100%;
    padding: 0 var(--plan-pad) 24px;
    /* Four columns across where there's room, each between 248 and 320px. */
    --lane-w: clamp(248px, calc((100cqi - 2 * var(--plan-pad) - 36px) / 4), 320px);
  }
  .cell {
    position: relative;
    display: flex;
    max-height: 100%;
    scroll-snap-align: start;
  }
  /* A column being dragged: still laid out (its gap is exactly its size), drawn as the gap. */
  .cell.gap > :global(*) {
    visibility: hidden;
  }
  .cell.gap::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--r-xl);
    background: var(--fill-2);
    box-shadow: inset 0 0 0 1px var(--text-4);
    pointer-events: none;
  }
  .add-column {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--r-xl);
    background: var(--plan-well);
    color: var(--text-3);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .add-column:hover {
    background: var(--plan-well-over);
    color: var(--text);
  }
  .first {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 100%;
    padding: 0 var(--plan-pad) 64px;
  }
  .first > :global(:not(.ghost-cols)) {
    position: relative;
  }
  .ghost-cols {
    position: absolute;
    inset: 0 var(--plan-pad) 24px;
    display: flex;
    gap: 12px;
    opacity: 0.55;
    pointer-events: none;
    mask-image: linear-gradient(to bottom, #000 0%, transparent 85%);
  }
  .ghost-cols i {
    flex: 1 0 0;
    max-width: 320px;
    border-radius: var(--r-xl);
    background: var(--plan-well);
  }
  .first-hint {
    margin: 0;
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  .sample {
    height: var(--h-sm);
    padding: 0 10px;
    border-radius: var(--r-sm);
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-2);
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-color: var(--separator-strong);
  }
  .sample:hover {
    color: var(--text);
  }
</style>
