<script lang="ts">
  import PageIcon from './PageIcon.svelte';
  import Icon from './Icon.svelte';
  import { store } from '../store.svelte';
  import { clock } from '../clock.svelte';
  import { addDays, toISODate } from '../dates';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import type { PageMeta } from '../types';

  const live = $derived(store.pages.filter((p) => !p.deletedAt && p.kind !== 'database' && !store.isRow(p)));
  const recents = $derived([...live].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 8));
  const roots = $derived(store.roots.filter((p) => p.kind !== 'database'));

  const groups = $derived.by(() => {
    const today = clock.today;
    const yesterday = addDays(today, -1);
    const week = addDays(today, -7);
    const month = addDays(today, -30);
    const buckets: { id: string; label: string; pages: PageMeta[] }[] = [
      { id: 'today', label: t('common.today'), pages: [] },
      { id: 'yesterday', label: t('common.yesterday'), pages: [] },
      { id: 'week', label: t('shell.phone.previousWeek'), pages: [] },
      { id: 'month', label: t('shell.phone.previousMonth'), pages: [] },
      { id: 'older', label: t('shell.phone.older'), pages: [] },
    ];
    for (const page of [...live].sort((a, b) => b.updatedAt - a.updatedAt)) {
      const day = toISODate(new Date(page.updatedAt));
      if (day === today) buckets[0].pages.push(page);
      else if (day === yesterday) buckets[1].pages.push(page);
      else if (day >= week) buckets[2].pages.push(page);
      else if (day >= month) buckets[3].pages.push(page);
      else buckets[4].pages.push(page);
    }
    return buckets.filter((g) => g.pages.length);
  });

  let openIds = $state<Record<string, boolean>>({});

  function open(page: PageMeta) {
    store.open(page.id);
  }

  function when(ms: number) {
    return fmt.date(ms, { month: 'short', day: 'numeric' });
  }

  function kids(page: PageMeta) {
    return store.children(page.id).filter((p) => p.kind !== 'database' && !p.deletedAt);
  }
</script>

{#snippet row(page: PageMeta, depth: number, dated: boolean)}
  {@const nested = kids(page)}
  <li>
    <div class="row" style:padding-left="{14 + depth * 16}px">
      {#if nested.length}
        <button
          type="button"
          class="twist"
          aria-expanded={!!openIds[page.id]}
          aria-label={page.title || t('common.untitled')}
          onclick={() => (openIds[page.id] = !openIds[page.id])}
        >
          <Icon name={openIds[page.id] ? 'chevron-down' : 'chevron-right'} size={16} />
        </button>
      {:else}
        <span class="twist"></span>
      {/if}
      <button type="button" class="open" onclick={() => open(page)}>
        <span class="icon"><PageIcon icon={page.icon} /></span>
        <span class="text">
          <span class="title">{page.title || t('common.untitled')}</span>
          {#if dated}<span class="meta">{when(page.updatedAt)}</span>{/if}
        </span>
      </button>
    </div>
    {#if nested.length && openIds[page.id]}
      <ul class="nested">
        {#each nested as child (child.id)}
          {@render row(child, depth + 1, false)}
        {/each}
      </ul>
    {/if}
  </li>
{/snippet}

<div class="phone-home">
  <h1>{t('common.views.home')}</h1>

  {#if recents.length}
    <section>
      <h2>{t('shell.phone.recents')}</h2>
      <ul>
        {#each recents as page (page.id)}
          <li>
            <button type="button" class="open solo" onclick={() => open(page)}>
              <span class="icon"><PageIcon icon={page.icon} /></span>
              <span class="text">
                <span class="title">{page.title || t('common.untitled')}</span>
                <span class="meta">{when(page.updatedAt)}</span>
              </span>
            </button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  {#if groups.length}
    <section>
      <h2>{t('shell.phone.notes')}</h2>
      {#each groups as group (group.id)}
        <h3>{group.label}</h3>
        <ul>
          {#each group.pages as page (page.id)}
            <li>
              <button type="button" class="open solo" onclick={() => open(page)}>
                <span class="icon"><PageIcon icon={page.icon} /></span>
                <span class="text">
                  <span class="title">{page.title || t('common.untitled')}</span>
                  <span class="meta">{when(page.updatedAt)}</span>
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/each}
    </section>
  {/if}

  <section>
    <h2>{t('shell.phone.pages')}</h2>
    {#if roots.length}
      <ul>
        {#each roots as page (page.id)}
          {@render row(page, 0, false)}
        {/each}
      </ul>
    {:else}
      <p class="empty">{t('shell.phone.emptyPages')}</p>
    {/if}
  </section>
</div>

<style>
  .phone-home {
    padding: 8px 16px 24px;
  }
  h1 {
    margin: 4px 0 18px;
    font-size: 32px;
    letter-spacing: -0.03em;
  }
  h2 {
    margin: 18px 0 8px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-3);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  h3 {
    margin: 14px 2px 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--text-2);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    background: var(--panel, var(--bg));
    border-radius: 14px;
    overflow: hidden;
  }
  ul.nested {
    background: transparent;
    border-radius: 0;
  }
  li + li .row,
  li + li .solo {
    border-top: 1px solid var(--hairline);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .twist {
    width: 28px;
    height: 44px;
    border: 0;
    background: transparent;
    color: var(--text-3);
    display: grid;
    place-items: center;
    flex: none;
  }
  button.open {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 12px 14px 12px 0;
    border: 0;
    background: transparent;
    color: inherit;
    text-align: left;
    font: inherit;
  }
  button.solo {
    padding-left: 14px;
  }
  .icon {
    width: 22px;
    display: grid;
    place-items: center;
    flex: none;
  }
  .text {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 560;
  }
  .meta {
    color: var(--text-3);
    font-size: 13px;
  }
  .empty {
    color: var(--text-3);
    margin: 8px 2px;
  }
</style>
