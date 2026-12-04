<script lang="ts">
  /**
   * The title bar's app-wide part, at the window's top right: the assistant,
   * split view, appearance, Trash and Settings, then (on Windows and Linux)
   * the window's own buttons. It sits over the top row, where each pane has
   * its tabs; the rightmost strip keeps this much room free (App.svelte),
   * and the space between the buttons drags the window.
   */
  import { split } from '../split.svelte';
  import { assistantAvailable } from '../assistant/flag';
  import { face } from '../assistant/face.svelte';
  import Face from '../assistant/ui/Face.svelte';
  import Icon from './Icon.svelte';
  import WindowControls from './WindowControls.svelte';
  import { isMac } from '../platform';
  import { changeLook } from '../look-transition';
  import { drag } from './TreeItem.svelte';
  import { prefs, type Theme } from '../prefs.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';
  import { planner } from '../planner.svelte';
  import { library } from '../library.svelte';
  import { shortcuts } from '../shortcuts.svelte';
  import { t, type MessageKey } from '../i18n';
  import { fmt } from '../i18n/format';

  /** How wide it is, so the tabs under it can keep clear. */
  let { width = $bindable(0) }: { width?: number } = $props();

  const themeIcon = $derived(prefs.theme === 'system' ? 'monitor' : prefs.theme === 'dark' ? 'moon' : 'sun');
  const THEME_TIPS = { system: 'shell.titleBar.appearance.system', dark: 'shell.titleBar.appearance.dark', light: 'shell.titleBar.appearance.light' } as const satisfies Record<Theme, MessageKey>;
  const themeTip = $derived(t(THEME_TIPS[prefs.theme] ?? THEME_TIPS.light));
  function cycleTheme() {
    changeLook(() => (prefs.theme = prefs.theme === 'system' ? 'light' : prefs.theme === 'light' ? 'dark' : 'system'));
  }
  const trashCount = $derived(
    store.trash.length +
      planner.assignments.filter((a) => a.deletedAt).length +
      planner.events.filter((e) => e.deletedAt).length +
      library.files.filter((f) => f.deletedAt).length,
  );

  // Drag a page from the sidebar onto Trash to delete it (with Undo, as
  // from its menu). While a page is dragged, the button shows it's a target
  // (not for a tab dragged off its row: that only goes to the other pane).
  let trashHover = $state(false);
  function onTrashDragOver(e: DragEvent) {
    if (!drag.id) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    trashHover = true;
  }
  function onTrashDrop(e: DragEvent) {
    const id = drag.id;
    trashHover = false;
    if (!id) return;
    e.preventDefault();
    drag.id = null;
    void store.trashPage(id);
  }
</script>

<header class="titlebar" data-tauri-drag-region bind:clientWidth={width}>
  <div class="app-tools" data-tauri-drag-region>
    {#if assistantAvailable() && prefs.assistantShown}
      <!-- The panel and the page are one conversation: while the page shows, the panel stays away, and so does this. -->
      <button class="icon-btn assistant-btn" class:on={prefs.assistantOpen && store.view !== 'assistant'} disabled={store.view === 'assistant'} onclick={() => (prefs.assistantOpen = !prefs.assistantOpen)} data-tip={t('assistant.open')} aria-label={t('assistant.open')} aria-pressed={prefs.assistantOpen && store.view !== 'assistant'}>
        <Face mood={face.mood} size={17} />
      </button>
    {/if}
    <button class="icon-btn" class:on={split.open} onclick={() => split.toggle()} data-tip={split.open ? t('shell.closeSplitView') : t('shell.splitView')} data-tip-key={shortcuts.label('split')} aria-label={t('shell.splitView')} aria-pressed={split.open}>
      <Icon name="split" size={15} />
    </button>
    <button class="icon-btn" onclick={cycleTheme} data-tip={themeTip} data-tip-key={shortcuts.label('theme')} aria-label={themeTip}>
      <Icon name={themeIcon} size={15} />
    </button>
    <button
      class="icon-btn trash"
      class:open={ui.trashOpen}
      class:armed={!!drag.id && !drag.from}
      class:target={trashHover}
      onclick={() => (ui.trashOpen = true)}
      ondragover={onTrashDragOver}
      ondragleave={() => (trashHover = false)}
      ondrop={onTrashDrop}
      data-tip={t('shell.titleBar.trashTip', { count: trashCount })}
      aria-label={t('common.views.trash')}
    >
      <Icon name="trash" />
      {#if trashCount}<span class="badge">{trashCount > 99 ? t('shell.titleBar.badgeOverflow', { max: 99 }) : fmt.number(trashCount)}</span>{/if}
    </button>
    <button class="icon-btn" class:open={ui.settingsOpen} onclick={() => (ui.settingsOpen = true)} data-tip={t('common.views.settings')} aria-label={t('common.views.settings')}>
      <Icon name="settings" />
    </button>
  </div>
  {#if !isMac}
    <span class="divider"></span>
    <WindowControls />
  {/if}
</header>

<style>
  /* Above the panes' top row (and a page being dragged over them, so Trash
     still takes it), the strip's full height. */
  .titlebar {
    position: absolute;
    top: 0;
    right: 0;
    z-index: 25;
    height: var(--titlebar-h);
    display: flex;
    align-items: center;
    padding-left: 8px;
    user-select: none;
  }
  .icon-btn.on {
    color: var(--text);
  }
  .icon-btn.open {
    background: var(--fill-2);
    color: var(--text);
  }
  .app-tools {
    flex: none;
    display: flex;
    align-items: center;
    gap: 2px;
    margin-right: 4px;
  }
  /* The Trash count sits on the can's shoulder, like a Dock badge. */
  .trash {
    position: relative;
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease),
      transform var(--dur-fast) var(--ease);
  }
  /* A page is being dragged: Trash is a place to drop it. */
  .trash.armed {
    background: var(--fill);
    color: var(--text);
  }
  .trash.target {
    background: color-mix(in srgb, var(--danger) 16%, transparent);
    color: var(--danger);
    transform: scale(1.12);
  }
  .badge {
    position: absolute;
    top: -1px;
    right: -3px;
    min-width: 14px;
    height: 14px;
    padding: 0 4px;
    border-radius: var(--r-full);
    --corner-shape: round;
    background: var(--text-3);
    color: var(--tab-strip-bg);
    font-size: 9.5px;
    font-weight: var(--fw-600);
    line-height: 14px;
    text-align: center;
    font-variant-numeric: tabular-nums;
    box-shadow: 0 0 0 1.5px var(--tab-strip-bg);
    pointer-events: none;
  }
  .divider {
    flex: none;
    width: 1px;
    height: 16px;
    background: var(--separator-strong);
    margin: 0 4px 0 0;
  }
</style>
