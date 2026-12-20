<script lang="ts">
  /**
   * The closed iPhone's top bar. Over a tab: its large title and Settings (what
   * makes something new is in the dock, PhoneTabBar); over the calendar, the
   * month in its place, which opens a menu of months, and Today. Over a pushed
   * screen: Back, named after the tab it came from, the title in the middle,
   * and the page's own buttons (a database's are its + and its … menu).
   */
  import Icon from './Icon.svelte';
  import { assistantName } from '../assistant/face.svelte';
  import { calendar } from '../calendar.svelte';
  import { clock } from '../clock.svelte';
  import { addMonths, parseDate, startOfMonth } from '../dates';
  import { pageMenuItems } from '../page-actions';
  import { phone, type PhoneTab } from '../phone.svelte';
  import { planner } from '../planner.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';

  let { words = 0 }: { words?: number } = $props();

  const TAB_NAMES: Record<PhoneTab, string> = {
    notes: t('shell.phone.notes'),
    study: t('shell.phone.study'),
    calendar: t('common.views.calendar'),
    search: t('shell.phone.search'),
  };

  const page = $derived(store.view === 'page' ? store.current : null);
  const title = $derived.by(() => {
    if (page) {
      if (page.kind === 'database') return page.title || t('common.untitledDatabase');
      // A note has its own title under the bar, so the bar names what it's in.
      const parent = page.kind !== 'canvas' && page.parentId ? store.byId.get(page.parentId) : undefined;
      return parent?.title || page.title || t('common.untitled');
    }
    switch (store.view) {
      case 'tag':
        return `#${store.tag ?? ''}`;
      case 'course':
        return (store.courseId && planner.courseById.get(store.courseId)?.name) || t('common.untitled');
      case 'plan':
        return t('plan.title');
      case 'files':
        return t('common.views.files');
      case 'friends':
        return t('common.views.friends');
      case 'assistant':
        return assistantName();
      default:
        return '';
    }
  });
  /** The database on screen's own buttons. */
  const database = $derived(page?.kind === 'database' ? phone.database : null);

  function more(e: MouseEvent) {
    if (!page) return;
    const anchor = e.currentTarget as Element;
    const own = pageMenuItems(page.id, { words });
    ui.openMenuAt(anchor, database ? [...database.items(anchor), { separator: true }, ...own] : own, { alignRight: true });
  }

  // ------------------------------------------------------------- the month

  const month = $derived(startOfMonth(calendar.cursor));
  const monthTitle = $derived(fmt.date(parseDate(month), { month: 'long', year: 'numeric' }));

  /** The year's months, with the year before and the year after at either end. */
  function months(e: MouseEvent) {
    const year = Number(month.slice(0, 4));
    const january = `${month.slice(0, 4)}-01-01`;
    const go = (first: string) => () => calendar.turnTo(first);
    ui.openMenuAt(e.currentTarget as Element, [
      { label: String(year - 1), icon: 'chevron-left', action: go(addMonths(month, -12)) },
      { separator: true },
      ...fmt.monthNames().map((label, i) => {
        const first = addMonths(january, i);
        return { label, checked: first === month, action: go(first) };
      }),
      { separator: true },
      { label: String(year + 1), icon: 'chevron-right', action: go(addMonths(month, 12)) },
    ]);
  }
</script>

{#snippet settings()}
  <button class="act" type="button" onclick={() => (ui.settingsOpen = true)} aria-label={t('common.views.settings')}><Icon name="settings" size={20} stroke={1.6} /></button>
{/snippet}

{#if phone.detail}
  <header class="phone-top pushed">
    <button class="back" type="button" onclick={() => phone.back()} aria-label={t('shell.titleBar.back')}>
      <Icon name="chevron-left" size={22} stroke={2.2} />
      <span>{TAB_NAMES[phone.tab]}</span>
    </button>
    <strong>{title}</strong>
    <div class="actions">
      {#if database?.add}
        <button class="act ink" type="button" onclick={database.add} aria-label={t('dbTable.newRow')}><Icon name="plus" size={21} stroke={2} /></button>
      {/if}
      {#if page}
        {#if page.kind !== 'database'}
          <button
            class="act"
            type="button"
            onclick={() => store.toggleFavorite(page.id)}
            aria-pressed={!!page.favorite}
            aria-label={page.favorite ? t('shell.titleBar.removeFavorite') : t('shell.titleBar.addFavorite')}
          >
            <Icon name="star" size={18} filled={!!page.favorite} />
          </button>
        {/if}
        <button class="act ink" type="button" onclick={more} aria-label={t('common.actions.more')}><Icon name="more" size={20} stroke={2} /></button>
      {/if}
    </div>
  </header>
{:else if phone.tab === 'calendar'}
  <header class="phone-top">
    <h1 class="month">
      <button type="button" onclick={months} aria-haspopup="menu">
        {monthTitle}
        <Icon name="chevron-down" size={15} stroke={2} />
      </button>
    </h1>
    <div class="actions">
      <button class="today" type="button" onclick={() => calendar.turnTo(clock.today)}>{t('planner.calendar.today')}</button>
      {@render settings()}
    </div>
  </header>
{:else}
  <header class="phone-top">
    <h1>{TAB_NAMES[phone.tab]}</h1>
    <div class="actions">{@render settings()}</div>
  </header>
{/if}

<style>
  .phone-top {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 44px;
    padding: calc(env(safe-area-inset-top) + 4px) 5px 0 16px;
    box-sizing: content-box;
    user-select: none;
  }
  h1 {
    min-width: 0;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 28px;
    line-height: 34px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .month {
    overflow: visible;
    font-size: 18px;
    line-height: 24px;
    font-weight: 600;
    letter-spacing: -0.014em;
  }
  .month button {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 44px;
  }
  .month :global(.icon) {
    margin-top: 1px;
    color: var(--text-3);
  }
  .today {
    height: 44px;
    padding: 0 8px;
    font-size: 15px;
    color: var(--text-2);
  }
  /* Over a pushed screen: a bar of its own, lifted off the page, with a line
     along its foot. The status bar above it stays the page's colour. Equal
     sides, so the title stays in the middle whatever they hold. */
  .pushed {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(0, 1fr);
    padding: env(safe-area-inset-top) 5px 0 4px;
    background: linear-gradient(var(--bg), var(--bg)) top / 100% env(safe-area-inset-top) no-repeat var(--panel);
    box-shadow: inset 0 -1px 0 var(--row-line);
  }
  .back {
    justify-self: start;
    display: flex;
    align-items: center;
    gap: 1px;
    max-width: 100%;
    min-width: 44px;
    height: 44px;
    padding-right: 8px;
    font-size: 16px;
    color: var(--text);
  }
  .back span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .back :global(.icon) {
    flex: none;
  }
  strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 16px;
    font-weight: 600;
    letter-spacing: -0.01em;
    text-align: center;
  }
  .actions {
    flex: none;
    justify-self: end;
    display: flex;
  }
  .act {
    display: grid;
    place-items: center;
    width: 42px;
    height: 44px;
    color: var(--text-2);
  }
  .act.ink {
    color: var(--text);
  }
  .back:active,
  .today:active,
  .month button:active,
  .act:active {
    opacity: 0.5;
  }
</style>
