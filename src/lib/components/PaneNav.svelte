<script lang="ts">
  /**
   * The main pane's nav row, under its tabs: Back and Forward, how sync is
   * doing, and the page's own buttons: a live session's chip, when it was
   * edited, Study, Favorite and More. (The page's name is its tab's, right
   * above: the row doesn't say it again.)
   */
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import NavRow from './NavRow.svelte';
  import PhoneTools from './PhoneTools.svelte';
  import { phone } from '../phone.svelte';
  import SyncStatus from '../ui/SyncStatus.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';
  import { relativeWhen } from '../time';
  import { pageMenuItems } from '../page-actions';
  import { cards } from '../cards.svelte';
  import { shortcuts } from '../shortcuts.svelte';
  import { databases } from '../databases.svelte';
  import { cowork } from '../cowork.svelte';
  import { t, type MessageKey } from '../i18n';

  let { words = 0, scrolled = false }: { words?: number; scrolled?: boolean } = $props();

  let now = $state(Date.now());
  onMount(() => {
    const timer = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(timer);
  });

  const page = $derived(store.view === 'page' ? store.current : null);
  /** The open page's live session, while it's on. */
  const live = $derived(page && cowork.isLive(page.id) ? cowork.sessions[page.id] : undefined);
  const liveRow = $derived(page && live ? cowork.liveFor(page.id) : undefined);
  /** Whether the other person is here now. */
  const together = $derived(!!live && live.people.some((p) => !p.me));
  const deck = $derived(page ? cards.deck(page.id) : undefined);

  // A page nobody has typed in yet reads "Created", not "Edited".
  const status = $derived.by(() => {
    if (!page) return '';
    if (page.kind === 'database') return t('shell.rowCount', { count: databases.rowCount(page.id) });
    const untouched = page.updatedAt - page.createdAt < 1500;
    const when = relativeWhen(untouched ? page.createdAt : page.updatedAt, now);
    if (when.kind === 'now') return t(untouched ? 'shell.titleBar.created.now' : 'shell.titleBar.edited.now');
    if (when.kind === 'relative') return t(untouched ? 'shell.titleBar.created.relative' : 'shell.titleBar.edited.relative', { when: when.text });
    return t(untouched ? 'shell.titleBar.created.date' : 'shell.titleBar.edited.date', { date: when.text });
  });

  // The live chip: how the session is going, and with whom. A sentence for each state, since other languages word them differently.
  const LIVE_WITH = { here: 'shell.titleBar.live.with', paused: 'shell.titleBar.live.withPaused', away: 'shell.titleBar.live.withAway' } as const satisfies Record<string, MessageKey>;
  /** No session row yet: "a friend". */
  const LIVE_WITH_FRIEND = { here: 'shell.titleBar.live.withFriend', paused: 'shell.titleBar.live.withFriendPaused', away: 'shell.titleBar.live.withFriendAway' } as const satisfies Record<string, MessageKey>;
  /** A row, but the other person is no longer a friend: "Your friend" (cowork.aboutOther). */
  const LIVE_WITH_YOUR_FRIEND = { here: 'shell.titleBar.live.withYourFriend', paused: 'shell.titleBar.live.withYourFriendPaused', away: 'shell.titleBar.live.withYourFriendAway' } as const satisfies Record<string, MessageKey>;
  const liveText = $derived.by(() => {
    if (!live) return '';
    if (live.status === 'offline') return t('shell.titleBar.live.offline');
    if (live.status === 'connecting') return t('shell.titleBar.live.connecting');
    const state = live.status === 'paused' ? 'paused' : together ? 'here' : 'away';
    return liveRow ? cowork.aboutOther(liveRow, LIVE_WITH[state], LIVE_WITH_YOUR_FRIEND[state]) : t(LIVE_WITH_FRIEND[state]);
  });

  let moreOpen = $state(false);
  function openMore(e: MouseEvent) {
    if (!page) return;
    moreOpen = true;
    ui.openMenuAt(e.currentTarget as Element, pageMenuItems(page.id, { words }), {
      alignRight: true,
      onClose: () => (moreOpen = false),
    });
  }
</script>

<NavRow {scrolled}>
  {#snippet start()}
    <button class="icon-btn" disabled={!store.canGoBack} onclick={() => store.back()} data-tip={t('shell.titleBar.back')} data-tip-key={shortcuts.label('back')}>
      <Icon name="arrow-left" />
    </button>
    <button class="icon-btn" disabled={!store.canGoForward} onclick={() => store.forward()} data-tip={t('shell.titleBar.forward')} data-tip-key={shortcuts.label('forward')}>
      <Icon name="arrow-right" />
    </button>
  {/snippet}

  <SyncStatus />

  {#snippet end()}
    {#if page}
      {#if live}
        <button class="live-chip" class:offline={live.status === 'offline'} class:alone={(live.status === 'live' && !together) || live.status === 'paused'} onclick={() => (ui.liveSheet = page.id)} data-tip={t('shell.titleBar.live.tip')}>
          <span class="live-dot"></span>
          {liveText}
        </button>
      {/if}
      <span class="status" data-tauri-drag-region>
        {store.saving ? t('shell.titleBar.saving') : status}
      </span>
      {#if deck}
        <button class="btn small study" onclick={() => cards.study([deck.pageId], page.title || t('common.untitled'))} data-tip={t('shell.titleBar.studyTip', { count: deck.count })}>
          <Icon name="cards" size={14} stroke={2} /> {t('shell.titleBar.study', { count: deck.due + deck.fresh })}
        </button>
      {/if}
      <button
        class="icon-btn"
        class:on={!!page.favorite}
        onclick={() => store.toggleFavorite(page.id)}
        data-tip={page.favorite ? t('shell.titleBar.removeFavorite') : t('shell.titleBar.addFavorite')}
      >
        <Icon name="star" size={15} stroke={page.favorite ? 1.6 : 1.9} filled={!!page.favorite} />
      </button>
      <button class="icon-btn" class:open={moreOpen} onclick={openMore} data-tip={t('common.actions.more')}>
        <Icon name="more" />
      </button>
    {/if}
    {#if phone.wide}<PhoneTools />{/if}
  {/snippet}
</NavRow>

<style>
  .status {
    margin-right: 8px;
    font-size: var(--fs-footnote);
    color: var(--text-3);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  /* In a narrow pane the page's buttons matter more than "Edited just now". */
  @container (max-width: 560px) {
    .status {
      display: none;
    }
  }
  .live-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: var(--h-xs);
    margin-right: 8px;
    padding: 0 9px;
    border-radius: var(--r-full);
    --corner-shape: round;
    background: var(--fill);
    font-size: var(--fs-footnote);
    color: var(--text-2);
    white-space: nowrap;
  }
  .live-chip:hover {
    background: var(--fill-2);
    color: var(--text);
  }
  .live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    --corner-shape: round;
    background: var(--c-green);
  }
  .live-chip.alone .live-dot {
    background: var(--text-3);
  }
  .live-chip.offline .live-dot {
    background: var(--c-orange);
  }
  .study {
    gap: 6px;
    margin-right: 4px;
  }
  .icon-btn.on {
    color: var(--text);
  }
  .icon-btn.open {
    background: var(--fill-2);
    color: var(--text);
  }
</style>
