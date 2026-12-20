<script lang="ts">
  /**
   * The closed iPhone's Notes tab, in two halves. Pages: the last few in a
   * strip, then every page once, as a tree in one card. The tree folds with the
   * sidebar's own state, so it is the same on an opened Duo. Databases: all of them.
   */
  import PageIcon from './PageIcon.svelte';
  import Icon from './Icon.svelte';
  import PhoneDatabases from './PhoneDatabases.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import { phone } from '../phone.svelte';
  import { prefs, type NotesSegment } from '../prefs.svelte';
  import { Progressive } from '../progressive.svelte';
  import { store } from '../store.svelte';
  import { shortAge, shortAgo } from '../time';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import type { PageMeta } from '../types';

  const SEGMENTS: { value: NotesSegment; label: string }[] = [
    { value: 'pages', label: t('shell.phone.pages') },
    { value: 'databases', label: t('shell.phone.databases') },
  ];

  const recents = $derived(
    store.all
      .filter((p) => !p.deletedAt && p.kind !== 'database' && !store.isRow(p))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 6),
  );
  // Thousands of top-level pages render as you scroll to them.
  const lazy = new Progressive(100, 200);
  const roots = $derived(store.roots.slice(0, lazy.limit));

  /** The line icon of a page without one of its own: a folder when there are pages in it, else a sheet of paper. */
  function glyph(page: PageMeta): string {
    const own = store.defaultIcon(page);
    return own === 'page-tree' ? 'folder' : own;
  }
  /** What a recent page is in, under its title: its parent's name (nothing for a page on its own). */
  const place = (page: PageMeta) => (page.parentId ? (store.byId.get(page.parentId)?.title ?? '') : '');
</script>

{#snippet icon(page: PageMeta, size: number)}
  {#if page.icon}<PageIcon icon={page.icon} />{:else}<Icon name={glyph(page)} {size} stroke={1.75} />{/if}
{/snippet}

{#snippet row(page: PageMeta, depth: number)}
  {@const kids = store.hasChildren(page.id) ? store.children(page.id) : []}
  {@const open = !!kids.length && !!prefs.expanded[page.id]}
  <li style:--in="{Math.min(depth, 6) * 22}px">
    <div class="row">
      {#if kids.length}
        <button
          type="button"
          class="twist"
          class:open
          aria-expanded={open}
          aria-label={open ? t('shell.tree.collapse') : t('shell.tree.expand')}
          onclick={() => (prefs.expanded[page.id] = !open)}
        >
          <Icon name="chevron-right" size={14} stroke={2} />
        </button>
      {/if}
      <button type="button" class="page" onclick={() => store.open(page.id)}>
        <span class="icon">{@render icon(page, 16)}</span>
        <span class="title">{page.title || t('common.untitled')}</span>
        {#if kids.length}
          <span class="end">{fmt.number(kids.length)}</span>
        {:else}
          <span class="end">{shortAge(page.updatedAt)}</span>
          <Icon name="chevron-right" size={14} stroke={2} />
        {/if}
      </button>
    </div>
    {#if open}
      <ul class="kids">
        {#each kids as child (child.id)}
          {@render row(child, depth + 1)}
        {/each}
      </ul>
    {/if}
  </li>
{/snippet}

<div class="phone-home">
  <Segmented options={SEGMENTS} value={phone.notesSegment} onchange={(v) => (phone.notesSegment = v)} label={t('shell.phone.notes')} fill />

  {#if phone.notesSegment === 'databases'}
    <PhoneDatabases />
  {:else}
    {#if recents.length}
      <h2 class="phone-heading first">{t('shell.phone.recents')}</h2>
      <div class="recents">
        {#each recents as page (page.id)}
          <button type="button" class="recent" onclick={() => store.open(page.id)}>
            <span class="top">
              <span class="icon">{@render icon(page, 14)}</span>
              <span class="when">{shortAgo(page.updatedAt)}</span>
            </span>
            <span class="recent-title">{page.title || t('common.untitled')}</span>
            <span class="place">{place(page)}</span>
          </button>
        {/each}
      </div>
    {/if}

    {#if roots.length}
      <h2 class="phone-heading">{t('shell.phone.pages')}</h2>
      <ul class="phone-card">
        {#each roots as page (page.id)}
          {@render row(page, 0)}
        {/each}
      </ul>
      {#if roots.length < store.roots.length}<div {@attach lazy.more}></div>{/if}
    {:else if store.loaded}
      <p class="empty">{t('shell.phone.emptyPages')}</p>
    {/if}
  {/if}
</div>

<style>
  .phone-home {
    padding: 5px 16px 8px;
  }
  .first {
    margin-top: 16px;
  }
  /* The strip runs to the screen's edges, its first card on the page's margin. */
  .recents {
    display: flex;
    gap: 9px;
    margin: 0 -16px -4px;
    padding: 0 16px 4px;
    overflow-x: auto;
    scroll-padding-inline: 16px;
    scroll-snap-type: x proximity;
    scrollbar-width: none;
  }
  .recents::-webkit-scrollbar {
    display: none;
  }
  .recent {
    flex: none;
    display: flex;
    flex-direction: column;
    width: 138px;
    min-height: 68px;
    padding: 10px 12px;
    border: 1px solid var(--panel-line);
    border-radius: 12px;
    background: var(--panel);
    box-shadow: var(--panel-shadow);
    text-align: left;
    scroll-snap-align: start;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 14px;
  }
  .recent .icon {
    width: 14px;
    height: 14px;
    font-size: 13px;
  }
  .when,
  .place {
    font-size: 11px;
    line-height: 14px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .recent-title,
  .place {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recent-title {
    margin-top: 7px;
    font-size: 13px;
    line-height: 17px;
    font-weight: 600;
    letter-spacing: -0.006em;
  }
  /* A page on its own has nothing under its title; the line keeps the cards one height. */
  .place {
    min-height: 14px;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .kids {
    position: relative;
  }
  /* What's inside a page hangs from a thin line down from its icon's middle. */
  .kids::before {
    content: '';
    position: absolute;
    z-index: 1;
    top: 0;
    bottom: 0;
    left: calc(51px + var(--in, 0px));
    width: 1px;
    background: var(--row-line);
  }
  /* 44px in, an icon, then the title: a page's arrow stands in the 44px, so
     icons line up whether or not there are pages inside. */
  .row {
    position: relative;
    display: flex;
    align-items: center;
    padding-left: var(--in);
  }
  li + li > .row::before,
  .kids .row::before {
    content: '';
    position: absolute;
    top: 0;
    left: calc(44px + var(--in));
    right: 0;
    height: 1px;
    background: var(--row-line);
  }
  .page {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 44px;
    padding: 0 12px 0 44px;
    text-align: left;
    color: var(--text-4);
  }
  .twist + .page {
    padding: 0 14px 0 0;
  }
  .page:active,
  .recent:active {
    background: var(--fill);
  }
  .twist {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    color: var(--text-3);
  }
  .twist :global(.icon) {
    transition: transform var(--dur) var(--ease-out);
  }
  .twist.open :global(.icon) {
    transform: rotate(90deg);
  }
  .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
    font-size: 15px;
    line-height: 1;
    color: var(--glyph);
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14.5px;
    font-weight: 500;
    letter-spacing: -0.008em;
    color: var(--text);
  }
  .end {
    flex: none;
    margin-right: -4px;
    font-size: 12.5px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .twist + .page .end {
    margin: 0;
  }
  .empty {
    margin: 20px 4px 8px;
    color: var(--text-3);
  }
  @media (prefers-reduced-motion: reduce) {
    .twist :global(.icon) {
      transition: none;
    }
  }
</style>
