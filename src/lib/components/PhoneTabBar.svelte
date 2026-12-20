<script lang="ts">
  /**
   * The closed iPhone's dock: a floating glass pill with four tabs and, beside
   * it, a round + that makes something new in the tab showing. The page fades
   * out under it. Its size and glass are the --ios-glass tokens (app.css).
   */
  import Icon from './Icon.svelte';
  import { calendar } from '../calendar.svelte';
  import { t } from '../i18n';
  import { phone, type PhoneTab } from '../phone.svelte';
  import { planner } from '../planner.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';

  const TABS: { id: PhoneTab; icon: string; label: string }[] = [
    { id: 'notes', icon: 'page', label: t('shell.phone.notes') },
    { id: 'study', icon: 'layers', label: t('shell.phone.study') },
    { id: 'calendar', icon: 'calendar', label: t('common.views.calendar') },
    { id: 'search', icon: 'search', label: t('shell.phone.search') },
  ];

  /** What + makes here: a page, unless the tab is about something else. */
  const add = $derived.by<{ label: string; run: () => void }>(() => {
    switch (phone.tab) {
      case 'study':
        return { label: store.studyTab === 'cards' ? t('shell.phone.newFlashcard') : t('planner.newAssignment'), run: () => (phone.adding = true) };
      case 'calendar':
        return {
          label: t('planner.newEvent'),
          run: () => planner.newEvent({ startDate: calendar.selected, endDate: calendar.selected, startTime: '09:00', endTime: '10:00' }),
        };
      case 'notes':
        if (phone.notesSegment === 'databases') return { label: t('shell.sidebar.newDatabase'), run: () => (ui.newDatabase = { parentId: null }) };
    }
    return { label: t('shell.phone.newPage'), run: () => void store.create(null) };
  });
</script>

<div class="glass-scroll-edge" aria-hidden="true"></div>
<div class="dock">
  <nav class="glass tabs" aria-label={t('shell.phone.places')}>
    {#each TABS as tab (tab.id)}
      {@const on = phone.tab === tab.id}
      <button type="button" class:on aria-current={on ? 'page' : undefined} onclick={() => phone.show(tab.id)}>
        <Icon name={tab.icon} size={18} stroke={on ? 2 : 1.75} />
        <span>{tab.label}</span>
      </button>
    {/each}
  </nav>
  <button type="button" class="glass add" onclick={add.run} aria-label={add.label}><Icon name="plus" size={20} stroke={2} /></button>
</div>

<style>
  .dock {
    position: fixed;
    left: calc(16px + env(safe-area-inset-left));
    right: calc(16px + env(safe-area-inset-right));
    bottom: var(--ios-glass-tabbar-bottom);
    z-index: 40;
    display: flex;
    gap: 10px;
    user-select: none;
  }
  .glass {
    height: var(--ios-glass-tabbar-h);
    border-radius: 9999px;
    --corner-shape: round;
    background: var(--ios-glass-fill);
    -webkit-backdrop-filter: blur(24px) saturate(180%);
    backdrop-filter: blur(24px) saturate(180%);
    box-shadow:
      var(--ios-glass-rim-top),
      var(--ios-glass-rim-bottom),
      var(--ios-glass-border),
      var(--ios-glass-shadow);
  }
  .tabs {
    flex: 1;
    min-width: 0;
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    padding: 4px;
  }
  .tabs button {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    min-width: 0;
    border-radius: 9999px;
    --corner-shape: round;
    color: var(--text-2);
    transition:
      background-color var(--dur) var(--ease),
      color var(--dur) var(--ease);
  }
  .tabs button.on {
    background: var(--ios-glass-active-fill);
    box-shadow: var(--ios-glass-active-rim);
    color: var(--text);
  }
  .tabs button:active:not(.on) {
    color: var(--text);
  }
  /* A circle: as wide as the dock is tall. */
  .add {
    flex: 0 0 var(--ios-glass-tabbar-h);
    display: grid;
    place-items: center;
    color: var(--text);
    transition: transform var(--dur) var(--ease-out);
  }
  .add:active {
    transform: scale(0.94);
  }
  span {
    max-width: 100%;
    padding: 0 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 10px;
    line-height: 12px;
    font-weight: 500;
    letter-spacing: 0;
  }
  .on span {
    font-weight: 600;
  }
  .glass-scroll-edge {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 39;
    height: calc(var(--ios-glass-tabbar-h) + var(--ios-glass-tabbar-bottom) + 20px);
    background: linear-gradient(to top, var(--bg) 12%, transparent);
    pointer-events: none;
  }
  @media (prefers-reduced-transparency: reduce) {
    .glass {
      background: var(--bg-elevated);
      -webkit-backdrop-filter: none;
      backdrop-filter: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .tabs button,
    .add {
      transition: none;
    }
    .add:active {
      transform: none;
    }
  }
</style>
