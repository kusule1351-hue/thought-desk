<script lang="ts">
  /**
   * One column of a Plan board: a header (its name and count, dragged to move
   * the column, a menu), its cards in a well that scrolls, and a quick-add
   * field at the bottom. While a card is dragged over it, a gap as tall as
   * the card opens where it would land and the cards slide apart
   * (plan-drag.svelte.ts). A Done column shows its latest cards first, and
   * hides them all with "Hide done". Folded, it's a narrow rail.
   */
  import { tick } from 'svelte';
  import { flip } from 'svelte/animate';
  import { cubicOut } from 'svelte/easing';
  import Icon from '../components/Icon.svelte';
  import PlanCard from './PlanCard.svelte';
  import { fmt } from '../i18n/format';
  import { t, type TextKey } from '../i18n';
  import { DONE_SHOWN, plan, type Lane, type PlanItem } from '../plan.svelte';
  import { planDrag, pressColumn, still } from '../plan-drag.svelte';
  import { prefs } from '../prefs.svelte';
  import { ui } from '../ui.svelte';
  import type { AssignmentStatus } from '../types';

  let { lane, board, index, count }: { lane: Lane; board: HTMLElement | undefined; index: number; count: number } = $props();

  const column = $derived(lane.column);
  const name = $derived(lane.name);
  const isDone = $derived(column.kind === 'done');
  const hiding = $derived(isDone && prefs.planHideDone);
  const dragged = $derived(planDrag.kind === 'card' ? planDrag.id : null);
  const shown = $derived(hiding ? [] : lane.items.filter((i) => i.card.id !== dragged));
  /** The card being dragged, while it's this column's: it stays (hidden), as its own gap. */
  const own = $derived(dragged ? (lane.items.find((i) => i.card.id === dragged) ?? null) : null);
  const expanded = $derived(!!plan.expanded[column.id]);
  const composing = $derived(plan.composing === column.id);
  // All of Done while typing into it, so what's added is seen.
  const truncate = $derived(isDone && !expanded && !composing && !plan.filtering && shown.length > DONE_SHOWN);
  const visible = $derived(truncate ? shown.slice(0, DONE_SHOWN) : shown);
  const more = $derived(shown.length - visible.length);
  /** Dropped past the cards shown, a card goes before the first one hidden. */
  const endBefore = $derived(truncate ? (shown[DONE_SHOWN]?.card.id ?? '') : '');
  const over = $derived(planDrag.kind === 'card' && planDrag.column === column.id);
  const ms = still() ? 0 : 180;

  /**
   * `gap`: where the dragged card would land. In its own column that's the
   * card itself, hidden and moved there (never taken out, so nothing jumps
   * when it's picked up); `away` while the pointer is over another column (it
   * folds to nothing, at the end). Anywhere else a `slot` stands in for it.
   */
  type Entry = { key: string; item: PlanItem | null; gap: boolean; away: boolean };
  const entries = $derived.by((): Entry[] => {
    const list: Entry[] = visible.map((item) => ({ key: item.card.id, item, gap: false, away: false }));
    if (over || own) {
      const entry: Entry = own ? { key: own.card.id, item: own, gap: true, away: !over } : { key: 'slot', item: null, gap: true, away: false };
      let at = over && planDrag.before ? list.findIndex((e) => e.key === planDrag.before) : -1;
      if (at < 0) at = list.length;
      list.splice(at, 0, entry);
    }
    return list;
  });

  /**
   * A slot opening as a dragged card comes over, and closing as it leaves (at
   * once when the card is let go there: the card takes its place). Cards
   * themselves don't grow in or out.
   */
  function grow(node: HTMLElement, { skip }: { skip: boolean }) {
    if (skip || planDrag.dropping || still()) return { duration: 0 };
    const h = node.offsetHeight;
    return { duration: 160, easing: cubicOut, css: (u: number) => `height: ${u * h}px; margin-bottom: ${(u - 1) * 8}px; overflow: hidden;` };
  }

  // ----------------------------------------------------------- quick add

  let list = $state<HTMLElement>();
  let field = $state<HTMLTextAreaElement>();
  let draft = $state('');

  $effect(() => {
    if (composing && field) {
      field.focus();
      void tick().then(() => list && (list.scrollTop = list.scrollHeight));
    }
  });

  function close() {
    if (plan.composing === column.id) plan.composing = null;
    draft = '';
  }

  function add() {
    if (!draft.trim()) return;
    plan.addCard(column.id, draft);
    draft = '';
    void tick().then(() => list && (list.scrollTop = list.scrollHeight));
  }

  function onfieldkey(e: KeyboardEvent) {
    // A character still being put together (Chinese, Japanese, Korean input): Enter picks it.
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      add();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  }

  // --------------------------------------------------------------- header

  const KINDS: [AssignmentStatus, TextKey][] = [
    ['todo', 'plan.kinds.todo'],
    ['doing', 'plan.kinds.doing'],
    ['done', 'plan.kinds.done'],
  ];

  function menu(anchor: Element) {
    const last = plan.lastOfKind(column);
    ui.openMenuAt(
      anchor,
      [
        { label: t('plan.column.rename'), icon: 'pencil', action: () => void plan.renameColumn(column.id) },
        { label: t('plan.column.moveLeft'), icon: 'arrow-left', disabled: index === 0, action: () => plan.moveColumn(column.id, index - 1) },
        { label: t('plan.column.moveRight'), icon: 'arrow-right', disabled: index >= count - 1, action: () => plan.moveColumn(column.id, index + 1) },
        { label: t('plan.column.collapse'), icon: 'chevrons-left', action: () => plan.toggleCollapsed(column.id) },
        { separator: true },
        { header: t('plan.column.countsAs') },
        ...KINDS.map(([kind, key]) => ({
          label: t(key),
          checked: column.kind === kind,
          disabled: column.kind !== kind && last,
          action: () => plan.setKind(column.id, kind),
        })),
        { separator: true },
        { label: t('plan.column.delete'), icon: 'trash', danger: true, disabled: last, action: () => plan.deleteColumn(column.id) },
      ],
      { alignRight: true },
    );
  }

  let head = $state<HTMLElement>();

  async function refocus(id: string) {
    await tick();
    board?.querySelector<HTMLElement>(`[data-lane="${CSS.escape(id)}"] .head`)?.focus();
  }

  function onheadkey(e: KeyboardEvent) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const more = head?.querySelector('.more');
      if (more) menu(more);
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    e.stopPropagation();
    const to = e.key === 'ArrowLeft' ? index - 1 : index + 1;
    if (to < 0 || to >= count) return;
    plan.moveColumn(column.id, to);
    void refocus(column.id);
  }
</script>

{#if column.collapsed}
  <section class="lane rail" class:over data-lane={column.id} data-end-before="" aria-label={name}>
    <button class="rail-open" onclick={() => plan.toggleCollapsed(column.id)} aria-expanded="false" aria-label={t('plan.column.expand', { name })} data-tip={t('plan.column.expand', { name })}>
      <Icon name="chevron-right" size={16} />
      <span class="rail-name">{name}</span>
      <span class="count">{fmt.number(lane.total, { useGrouping: false })}</span>
    </button>
  </section>
{:else}
  <section class="lane" class:over data-lane={column.id} data-end-before={endBefore} aria-label={name}>
    <div
      class="head"
      bind:this={head}
      role="button"
      tabindex="0"
      aria-roledescription={t('plan.column.handle')}
      aria-label={t('plan.column.headLabel', { name, count: lane.total })}
      onpointerdown={(e) => board && pressColumn(e, board, column.id)}
      onkeydown={onheadkey}
    >
      <h2 class="name">{name}</h2>
      <span class="count">{fmt.number(lane.total, { useGrouping: false })}</span>
      <button class="icon-btn more" onclick={(e) => menu(e.currentTarget)} aria-label={t('plan.column.menu', { name })} data-tip={t('plan.column.menuTip')}>
        <Icon name="more" size={16} />
      </button>
    </div>

    <div class="cards" data-cards bind:this={list}>
      {#each entries as entry (entry.key)}
        <div
          class="entry"
          class:gap={entry.gap}
          class:away={entry.away}
          data-card={entry.item && !entry.gap ? entry.key : undefined}
          data-gap={entry.item && entry.gap ? entry.key : undefined}
          data-slot={entry.gap && !entry.away ? '' : undefined}
          aria-hidden={entry.gap || undefined}
          style:height={entry.gap ? `${entry.away ? 0 : planDrag.size}px` : undefined}
          animate:flip={{ duration: ms }}
          transition:grow={{ skip: !!entry.item }}
        >
          {#if entry.item}<PlanCard item={entry.item} {board} />{/if}
        </div>
      {/each}
      {#if !entries.length}
        {#if hiding && lane.total}
          <button class="note" onclick={() => (prefs.planHideDone = false)}>{t('plan.column.doneHidden', { count: lane.total })}</button>
        {:else}
          <div class="empty">{plan.filtering && lane.total ? t('plan.column.noneMatch') : t('plan.column.empty')}</div>
        {/if}
      {/if}
      {#if more}
        <button class="note" onclick={() => (plan.expanded[column.id] = true)}><Icon name="chevron-down" size={14} />{t('plan.column.showMore', { count: more })}</button>
      {:else if isDone && expanded && !hiding && shown.length > DONE_SHOWN}
        <button class="note" onclick={() => (plan.expanded[column.id] = false)}>{t('plan.column.showLess')}</button>
      {/if}
    </div>

    <div class="foot">
      {#if composing}
        <div class="composer">
          <textarea
            bind:this={field}
            bind:value={draft}
            rows="2"
            placeholder={t('plan.add.placeholder')}
            aria-label={t('plan.add.label', { name })}
            onkeydown={onfieldkey}
            onblur={() => !draft.trim() && close()}
          ></textarea>
          <div class="composer-row">
            <span class="hint">{t('plan.add.hint')}</span>
            <button class="btn small primary" onmousedown={(e) => e.preventDefault()} onclick={add} disabled={!draft.trim()}>{t('plan.add.button')}</button>
          </div>
        </div>
      {:else}
        <button class="add" onclick={() => (plan.composing = column.id)}>
          <Icon name="plus" size={14} stroke={2} />
          <span>{t('plan.add.open')}</span>
        </button>
      {/if}
    </div>
  </section>
{/if}

<style>
  .lane {
    position: relative;
    display: flex;
    flex-direction: column;
    width: var(--lane-w, 280px);
    max-height: 100%;
    border-radius: var(--r-xl);
    background: var(--plan-well);
    transition: background-color var(--dur) var(--ease);
  }
  .lane.over {
    background: var(--plan-well-over);
  }
  .head {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 8px 0 16px;
    border-radius: var(--r-xl) var(--r-xl) 0 0;
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .head:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 2px var(--sel-ink);
  }
  .name {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    font-weight: var(--fw-600);
    color: var(--text-2);
  }
  .count {
    flex: none;
    font-size: 12px;
    font-weight: var(--fw-500);
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .more {
    margin-left: auto;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease);
  }
  .head:hover .more,
  .head:focus-within .more,
  .more:focus-visible {
    opacity: 1;
  }
  /*
   * 4px more above and below than the well shows (taken back by the margins):
   * a card's focus ring (2px, 2px out) and its chosen ring reach past it, and
   * a scroller cuts at its padding edge, so the first and last card's rings
   * would be cut off.
   */
  .cards {
    position: relative;
    flex: 0 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin: -4px 0;
    padding: 4px 8px;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
  }
  .entry {
    flex: none;
  }
  /* Where the dragged card will land: as tall as it, with the card's corners. */
  .gap {
    overflow: clip;
    border-radius: var(--r-sm);
    background: var(--fill-2);
    box-shadow: inset 0 0 0 1px var(--text-4);
    transition:
      height var(--dur) var(--ease-out),
      margin-bottom var(--dur) var(--ease-out),
      opacity var(--dur) var(--ease-out);
  }
  .gap > :global(*) {
    visibility: hidden;
  }
  /* The dragged card's own place while it's over another column: folded away (the 8px gap with it). */
  .gap.away {
    margin-bottom: -8px;
    opacity: 0;
  }
  .empty {
    display: grid;
    place-items: center;
    min-height: 72px;
    padding: 8px;
    border-radius: var(--r-sm);
    border: 1px dashed var(--separator-strong);
    font-size: var(--fs-footnote);
    color: var(--text-3);
    text-align: center;
  }
  .note {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--h-xs);
    padding: 0 8px;
    border-radius: var(--r-xs);
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-2);
  }
  .note:hover {
    background: var(--fill);
    color: var(--text);
  }
  .foot {
    flex: none;
    padding: 8px 8px 8px;
  }
  .add {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: 32px;
    padding: 0 8px;
    border-radius: var(--r-sm);
    font-size: var(--fs-ui);
    font-weight: var(--fw-500);
    color: var(--text-3);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .add:hover {
    background: var(--fill);
    color: var(--text);
  }
  .composer {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 12px;
    border-radius: var(--r-sm);
    background: var(--bg-elevated);
    box-shadow:
      0 0 0 1.5px var(--sel-ink),
      var(--shadow-card);
  }
  textarea {
    width: 100%;
    resize: none;
    border: none;
    outline: none;
    background: none;
    font: inherit;
    font-size: 14px;
    line-height: 20px;
    color: var(--text);
  }
  textarea::placeholder {
    color: var(--text-4);
  }
  .composer-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .hint {
    font-size: var(--fs-caption);
    color: var(--text-3);
  }

  /* Folded: a rail as tall as the column would be, its name running down it. */
  .rail {
    width: 44px;
  }
  .rail-open {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 160px;
    padding: 14px 0;
    border-radius: var(--r-xl);
    color: var(--text-2);
  }
  .rail-open:hover {
    background: var(--fill);
    color: var(--text);
  }
  .rail-name {
    writing-mode: vertical-rl;
    font-size: 13px;
    font-weight: var(--fw-600);
    color: var(--text-2);
    white-space: nowrap;
  }
</style>
