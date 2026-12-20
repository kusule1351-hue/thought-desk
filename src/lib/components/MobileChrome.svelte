<script lang="ts">
  import Icon from './Icon.svelte';
  import PageIcon from './PageIcon.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';

  let { wide = false }: { wide?: boolean } = $props();

  const title = $derived.by(() => {
    if (store.view === 'page') return store.current?.title || t('common.untitled');
    if (store.view === 'study') return t('common.views.studyHub');
    if (store.view === 'calendar') return t('common.views.calendar');
    if (store.view === 'home') return '';
    return t('common.views.home');
  });

  const showBack = $derived(store.view !== 'home' || !!store.currentId);
  const pageOpen = $derived(store.view === 'page');
  const showPlaces = $derived(wide || !pageOpen);
  const dbs = $derived(store.pages.filter((p) => !p.deletedAt && p.kind === 'database'));
  let dbList = $state(false);

  function goHome() {
    dbList = false;
    store.go('home');
  }
</script>

<header class="phone-top">
  {#if showBack}
    <button class="icon-btn" type="button" onclick={() => (store.canGoBack ? store.back() : goHome())} aria-label={t('shell.titleBar.back')}>
      <Icon name="arrow-left" />
    </button>
  {:else}
    <span class="spacer"></span>
  {/if}
  <strong>{title}</strong>
  <button class="icon-btn" type="button" onclick={() => (ui.settingsOpen = true)} aria-label={t('common.views.settings')}>
    <Icon name="settings" />
  </button>
</header>

{#if wide}
  <aside class="phone-side">
    <button type="button" class:on={store.view === 'home'} onclick={goHome}>{t('common.views.home')}</button>
    {#each store.roots as page (page.id)}
      <button type="button" class:on={store.currentId === page.id} onclick={() => store.open(page.id)}>
        <PageIcon icon={page.icon} />
        <span>{page.title || t('common.untitled')}</span>
      </button>
    {/each}
  </aside>
{/if}

{#if dbList}
  <div class="phone-sheet" role="dialog" aria-label={t('shell.phone.databases')}>
    <div class="sheet-head">
      <strong>{t('shell.phone.databases')}</strong>
      <button type="button" onclick={() => (dbList = false)} aria-label={t('common.actions.close')}><Icon name="x" /></button>
    </div>
    {#if dbs.length}
      <ul>
        {#each dbs as db (db.id)}
          <li>
            <button
              type="button"
              onclick={() => {
                dbList = false;
                store.open(db.id);
              }}
            >
              <PageIcon icon={db.icon} />
              <span>{db.title || t('common.untitledDatabase')}</span>
            </button>
          </li>
        {/each}
      </ul>
    {:else}
      <p>{t('shell.phone.emptyDatabases')}</p>
    {/if}
    <button class="new-db" type="button" onclick={() => { dbList = false; ui.newDatabase = { parentId: null }; }}>
      {t('shell.sidebar.newDatabase')}
    </button>
  </div>
{/if}

{#if showPlaces}
<nav class="phone-bar" aria-label={t('shell.phone.places')}>
  <button type="button" class:on={store.view === 'home' && !dbList} onclick={goHome}>
    <Icon name="home" />
    <span>{t('common.views.home')}</span>
  </button>
  <button type="button" class:on={store.view === 'study'} onclick={() => { dbList = false; store.go('study'); }}>
    <Icon name="graduation-cap" />
    <span>{t('shell.phone.study')}</span>
  </button>
  <button type="button" class:on={store.view === 'calendar'} onclick={() => { dbList = false; store.go('calendar'); }}>
    <Icon name="calendar" />
    <span>{t('common.views.calendar')}</span>
  </button>
  <button type="button" class:on={dbList} onclick={() => (dbList = !dbList)}>
    <Icon name="database" />
    <span>{t('shell.phone.databases')}</span>
  </button>
</nav>
{/if}

{#if showPlaces}
<div class="phone-actions">
  <button type="button" class="search" onclick={() => (ui.searchOpen = true)}>
    <Icon name="search" />
    <span>{t('shell.phone.search')}</span>
  </button>
  <button type="button" class="new" onclick={() => void store.create(null)} aria-label={t('shell.phone.newPage')}>
    <Icon name="page-plus" />
  </button>
</div>
{/if}

<style>
  .phone-top {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: calc(10px + env(safe-area-inset-top)) 12px 8px;
    min-height: 48px;
  }
  .phone-top strong {
    flex: 1;
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 16px;
  }
  .spacer {
    width: 36px;
  }
  .icon-btn {
    width: 36px;
    height: 36px;
    border: 0;
    border-radius: 18px;
    background: var(--panel, rgb(127 127 127 / 0.12));
    color: inherit;
    display: grid;
    place-items: center;
  }
  .phone-bar {
    position: fixed;
    left: calc(12px + env(safe-area-inset-left));
    right: calc(12px + env(safe-area-inset-right));
    bottom: calc(64px + env(safe-area-inset-bottom));
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 4px;
    padding: 6px;
    border-radius: 18px;
    background: color-mix(in srgb, var(--bg) 82%, transparent);
    backdrop-filter: blur(18px);
    box-shadow: 0 0 0 1px var(--hairline);
    z-index: 40;
  }
  .phone-bar button,
  .phone-actions button {
    border: 0;
    background: transparent;
    color: var(--text-3);
    font: inherit;
  }
  .phone-bar button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 6px 2px;
    font-size: 11px;
    border-radius: 12px;
  }
  .phone-bar button.on {
    color: var(--text);
    background: rgb(127 127 127 / 0.12);
  }
  .phone-actions {
    position: fixed;
    left: calc(12px + env(safe-area-inset-left));
    right: calc(12px + env(safe-area-inset-right));
    bottom: calc(10px + env(safe-area-inset-bottom));
    display: flex;
    gap: 10px;
    z-index: 41;
  }
  .phone-actions .search {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    height: 46px;
    padding: 0 14px;
    border-radius: 23px;
    background: var(--panel, rgb(127 127 127 / 0.14));
    color: var(--text-3);
  }
  .phone-actions .new {
    width: 46px;
    height: 46px;
    border-radius: 23px;
    background: var(--text);
    color: var(--bg);
    display: grid;
    place-items: center;
  }
  .phone-side {
    display: none;
  }
  .phone-sheet {
    position: fixed;
    left: calc(12px + env(safe-area-inset-left));
    right: calc(12px + env(safe-area-inset-right));
    bottom: calc(124px + env(safe-area-inset-bottom));
    max-height: 50vh;
    overflow: auto;
    padding: 12px;
    border-radius: 18px;
    background: var(--bg);
    box-shadow: 0 12px 40px rgb(0 0 0 / 0.28), 0 0 0 1px var(--hairline);
    z-index: 42;
  }
  .sheet-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 8px;
  }
  .sheet-head button,
  .phone-sheet li button,
  .new-db {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
  }
  .phone-sheet ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .phone-sheet li button {
    display: flex;
    gap: 10px;
    width: 100%;
    padding: 10px 4px;
    text-align: left;
  }
  :global(html.phone-wide) .phone-side {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 280px;
    flex: none;
    align-self: stretch;
    min-height: 0;
    overflow: auto;
    padding: 8px;
    border-right: 1px solid var(--hairline);
  }
  :global(html.phone-wide) .phone-side button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 10px;
    border: 0;
    border-radius: 10px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
  }
  :global(html.phone-wide) .phone-side button.on {
    background: rgb(127 127 127 / 0.12);
  }
</style>
