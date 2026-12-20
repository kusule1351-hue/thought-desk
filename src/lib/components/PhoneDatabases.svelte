<script lang="ts">
  /** The databases half of the closed iPhone's Notes tab (MobileHome): every one, each opening full screen. */
  import Icon from './Icon.svelte';
  import PageIcon from './PageIcon.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import { databases } from '../databases.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
</script>

{#if databases.list.length}
  <h2 class="phone-heading">{t('shell.phone.databases')} · {fmt.number(databases.list.length)}</h2>
  <ul class="phone-card">
    {#each databases.list as db (db.id)}
      <li>
        <button type="button" onclick={() => store.open(db.id)}>
          <span class="icon">{#if db.icon}<PageIcon icon={db.icon} />{:else}<Icon name="database" size={16} stroke={1.75} />{/if}</span>
          <span class="title">{db.title || t('common.untitledDatabase')}</span>
          <span class="count">{t('shell.rowCount', { count: databases.rowCount(db.id) })}</span>
          <Icon name="chevron-right" size={14} stroke={2} />
        </button>
      </li>
    {/each}
  </ul>
{:else if databases.loaded}
  <div class="none">
    <EmptyState icon="database" title={t('shell.phone.emptyDatabases')}>
      <button class="btn primary" onclick={() => (ui.newDatabase = { parentId: null })}>
        <Icon name="plus" size={15} stroke={2.2} /> {t('shell.sidebar.newDatabase')}
      </button>
    </EmptyState>
  </div>
{/if}

<style>
  h2 {
    margin-top: 16px;
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li {
    position: relative;
  }
  li + li::before {
    content: '';
    position: absolute;
    top: 0;
    left: 44px;
    right: 0;
    height: 1px;
    background: var(--row-line);
  }
  li button {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 44px;
    padding: 0 12px 0 16px;
    text-align: left;
    color: var(--text-4);
  }
  li button:active {
    background: var(--fill);
  }
  .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 16px;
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
  .count {
    flex: none;
    margin-right: -6px;
    font-size: 12.5px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .none {
    margin-top: 24px;
  }
</style>
