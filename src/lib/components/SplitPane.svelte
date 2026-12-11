<script lang="ts">
  import { cowork } from '../cowork.svelte';
  /**
   * The side of split view: one page or database next to the main one, with
   * its own tab strip (the page as its tab: × closes split view, + picks
   * another page) and nav row (swap sides, open it full).
   * Empty, it offers recent pages and a search to pick one.
   *
   * The side holds one page, so its strip has one tab. The strip takes a
   * list, so a side with several tabs would only need a model to feed it.
   */
  import { paneSize } from '../pane-size';
  import { scrollMemory } from '../scroll-memory';
  import { tick } from 'svelte';
  import Icon from './Icon.svelte';
  import PageIcon from './PageIcon.svelte';
  import PageView from './PageView.svelte';
  import TabStrip, { type StripTab } from './TabStrip.svelte';
  import NavRow from './NavRow.svelte';
  import DatabaseView from '../db/DatabaseView.svelte';
  import { canvasLoader } from '../canvas/lazy.svelte';
  import { api } from '../api';
  import { databases } from '../databases.svelte';
  import { split } from '../split.svelte';
  import { store } from '../store.svelte';
  import { tabs } from '../tabs.svelte';
  import { relativeTime } from '../time';
  import { ui } from '../ui.svelte';
  import { searchText, t } from '../i18n';
  import type { Page, PageMeta } from '../types';

  let {
    current = false,
    reserve = 0,
  }: {
    /** Whether this is the side in use (App.svelte). */
    current?: boolean;
    /** Room its strip keeps free at the right for the window's buttons, in px. */
    reserve?: number;
  } = $props();

  let page = $state<Page | null>(null);
  let scroller = $state<HTMLDivElement>();
  let scrolled = $state(false);
  let query = $state('');
  let searchEl = $state<HTMLInputElement>();

  const meta = $derived(split.pageId ? store.byId.get(split.pageId) : undefined);
  const showing = $derived(split.duplicate ? null : (meta ?? null));

  /** Its tab: the page it holds (also while that page is open on the left; dragged into the main pane, it goes there), or a new tab's picker. */
  const tab = $derived<StripTab>(meta ? { id: 'side', ...tabs.label({ view: 'page', id: meta.id }), pageId: meta.id } : { id: 'side', title: t('shell.newTab'), icon: 'split' });

  /** + : the picker, ready for typing a page's name. */
  function pickAnother() {
    split.clear();
    void tick().then(() => searchEl?.focus());
  }

  // Its id and kind, not the page object: that's new on every edit.
  const showingId = $derived(showing?.id);
  const showingKind = $derived(showing?.kind);
  const showingRoom = $derived(showing?.sharedRoom ?? null);

  /** Where each note was scrolled to, so it reopens there. */
  const place = scrollMemory(() => scroller);

  // Load the page (with its body) whenever what the pane shows changes.
  $effect(() => {
    const id = showingId;
    void showingRoom;
    place.leave();
    scrolled = false;
    if (!id || showingKind === 'database' || showingKind === 'canvas') {
      page = null;
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        await store.flush();
        const full = await api.getPage(id);
        if (cancelled) return;
        page = full;
        void place.show(id);
      } catch (e) {
        if (!cancelled) ui.error(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  // A canvas's view is loaded the first time one is shown (lib/canvas).
  $effect(() => {
    if (showingKind === 'canvas') canvasLoader.load();
  });

  // An empty pane is ready for typing a page's name.
  $effect(() => {
    if (!showing && !split.duplicate) void tick().then(() => searchEl?.focus());
  });

  /** Pages to pick from: matches for what's typed, else the most recently edited. */
  const choices = $derived.by(() => {
    const q = query.trim().toLowerCase();
    // An untitled page is found by the name it shows, in the interface's language or English.
    const untitled = searchText('common.untitled');
    const out: PageMeta[] = [];
    for (const p of store.all) {
      if (p.deletedAt || store.isRow(p) || (store.view === 'page' && p.id === store.currentId)) continue;
      if (q && !(p.title || untitled).toLowerCase().includes(q)) continue;
      out.push(p);
    }
    out.sort((a, b) => b.updatedAt - a.updatedAt);
    return out.slice(0, 12);
  });

  function onPickKey(e: KeyboardEvent) {
    if (e.key === 'Enter' && choices[0]) split.show(choices[0].id);
    if (e.key === 'Escape') split.close();
  }
</script>

<section class="pane" aria-label={t('shell.splitPane.label')}>
  <TabStrip
    pane="side"
    tabs={[tab]}
    activeId={tab.id}
    label={t('shell.tabs.sideLabel')}
    closeLabel={t('shell.closeSplitView')}
    addLabel={t('shell.splitPane.chooseAnother')}
    {reserve}
    dim={!current}
    onactivate={() => {}}
    onclose={() => split.close()}
    onadd={pickAnother}
  />

  <!-- Its page's name is its tab's; the row has the page's own buttons (sync's status shows in the main pane's). -->
  <NavRow {scrolled}>
    {#snippet end()}
      {#if showing}
        <button class="icon-btn" onclick={() => split.swap()} data-tip={t('shell.splitPane.swapSides')} aria-label={t('shell.splitPane.swapSides')}><Icon name="swap" size={15} /></button>
        <button class="icon-btn" onclick={() => split.expand()} data-tip={t('shell.splitPane.openInMain')} aria-label={t('shell.splitPane.openInMain')}><Icon name="expand" size={15} /></button>
      {/if}
    {/snippet}
  </NavRow>

  <div
    class="pane-scroller"
    class:fill={showingKind === 'canvas'}
    bind:this={scroller}
    use:paneSize
    onscroll={() => {
      scrolled = (scroller?.scrollTop ?? 0) > 2;
      place.scrolled();
    }}
  >
    {#if showing?.kind === 'database'}
      {#if databases.loaded}
        {#key showing.id}<DatabaseView id={showing.id} />{/key}
      {/if}
    {:else if showing?.kind === 'canvas'}
      {#if canvasLoader.view}
        {@const CanvasView = canvasLoader.view}
        {#key showing.id}<CanvasView page={showing} />{/key}
      {/if}
    {:else if showing && page && page.id === showing.id}
      {#key `${page.id}:${page.sharedRoom ?? ''}:${cowork.isLive(page.id)}`}<PageView {page} />{/key}
    {:else if split.duplicate}
      <div class="picker">
        <p class="hint">{t('shell.splitPane.openOnLeft')}</p>
        <button class="btn raised small" onclick={() => split.clear()}>{t('shell.splitPane.chooseAnother')}</button>
      </div>
    {:else if !showing}
      <div class="picker">
        <h2>{t('shell.splitPane.pickTitle')}</h2>
        <p class="hint">{t('shell.splitPane.pickHint')}</p>
        <label class="search">
          <Icon name="search" size={14} />
          <input bind:this={searchEl} bind:value={query} placeholder={t('shell.splitPane.findPage')} spellcheck="false" onkeydown={onPickKey} />
        </label>
        <ul class="choices">
          {#each choices as p (p.id)}
            <li>
              <button onclick={() => split.show(p.id)}>
                <span class="lead">{#if p.icon}<PageIcon icon={p.icon} />{:else}<Icon name={store.defaultIcon(p)} size={15} />{/if}</span>
                <span class="name">{p.title || t('common.untitled')}</span>
                <span class="when">{relativeTime(p.updatedAt)}</span>
              </button>
            </li>
          {:else}
            <li class="none">{t('shell.splitPane.noMatches')}</li>
          {/each}
        </ul>
      </div>
    {/if}
  </div>
</section>

<style>
  /* Its strip stands on the surface around the cards; the nav row and the page are on its card (App.svelte, .side::before). */
  .pane {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .lead {
    display: grid;
    place-items: center;
    flex: none;
    font-size: 16px;
    color: var(--text-2);
  }
  .name {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .pane-scroller {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    /* As the main pane: the same margin on both sides, scrolling or not. */
    scrollbar-gutter: stable both-edges;
    /* Inside the card's rounded foot. */
    border-radius: 0 0 var(--r-lg) var(--r-lg);
  }
  /* A canvas fills the pane and pans itself. */
  .pane-scroller.fill {
    overflow: hidden;
    scrollbar-gutter: auto;
  }
  .picker {
    display: flex;
    flex-direction: column;
    gap: 10px;
    max-width: 440px;
    margin: 0 auto;
    padding: 56px 24px 32px;
  }
  .picker h2 {
    margin: 0;
    font-size: 19px;
    font-weight: var(--fw-650, 650);
    letter-spacing: -0.01em;
  }
  .hint {
    margin: 0;
    font-size: var(--fs-footnote);
    line-height: 1.5;
    color: var(--text-3);
  }
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    height: var(--h-md);
    margin-top: 6px;
    padding: 0 10px;
    border-radius: var(--r-sm);
    background: var(--fill-2);
    color: var(--text-3);
  }
  .search:focus-within {
    box-shadow: inset 0 0 0 1.5px var(--accent);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    font-size: var(--fs-ui);
    color: var(--text);
    outline: none;
  }
  .choices {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .choices button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 34px;
    padding: 0 8px;
    border-radius: var(--r-sm);
    text-align: left;
    font-size: var(--fs-ui);
    color: var(--text);
  }
  .choices button:hover {
    background: var(--fill);
  }
  .choices .name {
    flex: 1;
  }
  .when {
    flex: none;
    font-size: var(--fs-caption);
    color: var(--text-3);
  }
  .none {
    padding: 8px;
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
</style>
