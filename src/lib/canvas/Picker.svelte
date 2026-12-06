<script lang="ts">
  /**
   * Picking a page (shown as a preview card) or a database (shown as a link
   * card) to put on the canvas: a search field over the most recently edited
   * ones, like the search palette. ↑/↓ move, Enter picks, Esc closes.
   */
  import Popover from '../db/Popover.svelte';
  import Icon from '../components/Icon.svelte';
  import PageIcon from '../components/PageIcon.svelte';
  import { t } from '../i18n';
  import { store } from '../store.svelte';
  import type { PageMeta } from '../types';

  let {
    anchor,
    kind,
    exclude,
    onpick,
    onclose,
  }: {
    anchor: Element | DOMRect;
    kind: 'page' | 'database';
    /** The canvas itself (it can't hold itself). */
    exclude: string;
    onpick: (id: string) => void;
    onclose: () => void;
  } = $props();

  let query = $state('');
  let active = $state(0);
  let list = $state<HTMLDivElement>();

  const candidates = $derived.by(() => {
    const all = store.all;
    const databases = new Set(all.filter((p) => p.kind === 'database').map((p) => p.id));
    const fits = (p: PageMeta) =>
      !p.deletedAt && p.id !== exclude && (kind === 'database' ? p.kind === 'database' : p.kind !== 'database' && !(p.parentId && databases.has(p.parentId)));
    const q = query.trim().toLowerCase();
    return all
      .filter((p) => fits(p) && (!q || (p.title || '').toLowerCase().includes(q)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 50);
  });

  $effect(() => {
    void query;
    active = 0;
  });

  function onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const n = candidates.length;
      if (!n) return;
      active = (active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
      list?.querySelectorAll('[role=option]')[active]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const p = candidates[active];
      if (p) onpick(p.id);
    }
  }

  const untitled = () => (kind === 'database' ? t('common.untitledDatabase') : t('common.untitled'));
</script>

<Popover {anchor} {onclose} width={300} label={kind === 'database' ? t('canvas.pick.database') : t('canvas.pick.page')}>
  <div class="picker">
    <div class="field">
      <Icon name="search" size={15} />
      <!-- svelte-ignore a11y_autofocus -->
      <input
        type="text"
        bind:value={query}
        placeholder={kind === 'database' ? t('canvas.pick.findDatabase') : t('canvas.pick.findPage')}
        aria-label={kind === 'database' ? t('canvas.pick.findDatabase') : t('canvas.pick.findPage')}
        role="combobox"
        aria-expanded="true"
        aria-controls="canvas-picker-list"
        aria-activedescendant={candidates[active] ? `canvas-pick-${candidates[active].id}` : undefined}
        autofocus
        onkeydown={onKey}
      />
    </div>
    <div class="list" id="canvas-picker-list" role="listbox" bind:this={list}>
      {#each candidates as p, i (p.id)}
        <div
          class="row"
          class:active={i === active}
          id="canvas-pick-{p.id}"
          role="option"
          aria-selected={i === active}
          tabindex="-1"
          onpointerenter={() => (active = i)}
          onclick={() => onpick(p.id)}
          onkeydown={() => {}}
        >
          <span class="icon">{#if p.icon}<PageIcon icon={p.icon} />{:else}<Icon name={store.defaultIcon(p)} size={15} />{/if}</span>
          <span class="title">{p.title || untitled()}</span>
        </div>
      {:else}
        <p class="none">{kind === 'database' ? t('canvas.pick.noDatabases') : t('canvas.pick.noPages')}</p>
      {/each}
    </div>
  </div>
</Popover>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .field {
    color: var(--text-3);
  }
  .field input {
    color: var(--text);
  }
  .list {
    max-height: 280px;
    overflow-y: auto;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    height: var(--h-md);
    padding: 0 8px;
    border-radius: var(--r-pop-item);
    font-size: var(--fs-body-ui);
    cursor: default;
  }
  .row.active {
    background: var(--fill-2);
  }
  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 18px;
    color: var(--text-2);
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .none {
    margin: 0;
    padding: 8px;
    font-size: var(--fs-ui);
    color: var(--text-3);
  }
</style>
