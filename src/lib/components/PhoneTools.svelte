<script lang="ts">
  /**
   * The title bar's app tools (split view, appearance, Trash, Settings) at the
   * end of the nav row on an opened iPhone Duo, which has no title bar.
   */
  import Icon from './Icon.svelte';
  import { changeLook } from '../look-transition';
  import { prefs, type Theme } from '../prefs.svelte';
  import { split } from '../split.svelte';
  import { ui } from '../ui.svelte';
  import { t, type MessageKey } from '../i18n';

  const THEME_NAMES = { system: 'shell.titleBar.appearance.system', dark: 'shell.titleBar.appearance.dark', light: 'shell.titleBar.appearance.light' } as const satisfies Record<Theme, MessageKey>;
  const themeIcon = $derived(prefs.theme === 'system' ? 'monitor' : prefs.theme === 'dark' ? 'moon' : 'sun');

  /** Two pages only fit beside each other without the sidebar. */
  function toggleSplit() {
    if (!split.open) prefs.sidebarOpen = false;
    split.toggle();
  }
  function cycleTheme() {
    changeLook(() => (prefs.theme = prefs.theme === 'system' ? 'light' : prefs.theme === 'light' ? 'dark' : 'system'));
  }
</script>

<button class="icon-btn" class:on={split.open} onclick={toggleSplit} aria-label={t('shell.splitView')} aria-pressed={split.open}><Icon name="split" size={16} /></button>
<button class="icon-btn" onclick={cycleTheme} aria-label={t(THEME_NAMES[prefs.theme])}><Icon name={themeIcon} size={16} /></button>
<button class="icon-btn" onclick={() => (ui.trashOpen = true)} aria-label={t('common.views.trash')}><Icon name="trash" /></button>
<button class="icon-btn" onclick={() => (ui.settingsOpen = true)} aria-label={t('common.views.settings')}><Icon name="settings" /></button>

<style>
  .on {
    background: var(--fill-2);
    color: var(--text);
  }
</style>
