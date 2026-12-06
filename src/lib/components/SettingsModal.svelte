<script lang="ts" module>
  import type { SettingsPane } from '../ui.svelte';

  /** The panes: those ui.svelte.ts names, and the assistant's (shown only while the assistant exists). */
  type Pane = SettingsPane;

  /** The pane Settings opens on, within this run: the one it was last on. */
  let lastPane: Pane = 'general';
</script>

<script lang="ts">
  /**
   * Settings: a list of panes down the left (the account at its top, like
   * System Settings), and the chosen pane on the right under its own title.
   * Only the chosen pane is drawn, so each is short enough to take in at once.
   */
  import { MOD, isMac } from '../platform';
  import { onMount } from 'svelte';
  import Icon from './Icon.svelte';
  import Modal from './Modal.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import Swatches from '../ui/Swatches.svelte';
  import Switch from '../ui/Switch.svelte';
  import ColorWheel from '../ui/ColorWheel.svelte';
  import ShortcutsEditor from './ShortcutsEditor.svelte';
  import { oklchHex, parseHex, rgbToOklch } from '../color-math';
  import { shortcuts } from '../shortcuts.svelte';
  import { api } from '../api';
  import { ACCENTS, PALETTE, PALETTES, colorVar, type Accent } from '../colors';
  import { planner } from '../planner.svelte';
  import { prefs, type Font, type TextSize, type RemindAssignments, type RemindEvents, type Theme, type WeekStart } from '../prefs.svelte';
  import { importCalendar } from '../ics-import.svelte';
  import { exportWorkspace } from '../export-workspace';
  import { account } from '../account.svelte';
  import SyncMeter from '../ui/SyncMeter.svelte';
  import SyncSettings from '../ui/SyncSettings.svelte';
  import { syncAvailable } from '../sync/flag';
  import PublishedSettings from '../ui/PublishedSettings.svelte';
  import FormsWebSettings from '../ui/FormsWebSettings.svelte';
  import { publishAvailable } from '../publish-flag';
  import { assistantAvailable } from '../assistant/flag';
  import { assistantName } from '../assistant/face.svelte';
  import { leftToday, monthly, percentUsed } from '../assistant/allowance';
  import type { Allowance } from '../assistant/client';
  import Face from '../assistant/ui/Face.svelte';
  import Avatar from './Avatar.svelte';
  import { chooseDataFolder, useDefaultDataFolder } from '../data-folder';
  import { backupDate, restoreBackup } from '../backups';
  import { SIDEBAR_ITEMS, setShownInSidebar, shownInSidebar, type SidebarItem } from '../sidebar-items';
  import { changeLook } from '../look-transition';
  import { fade } from '../motion';
  import { ui } from '../ui.svelte';
  import { updates } from '../updates.svelte';
  import { MAX_ZOOM, MIN_ZOOM, zoomIn, zoomLabel, zoomOut, zoomReset } from '../zoom.svelte';
  import { formatBytes } from '../time';
  import { LANGUAGES, i18n, t, type MessageKey, type PluralKey } from '../i18n';
  import { fmt } from '../i18n/format';
  import Rich from '../i18n/Rich.svelte';
  import type { BackupStatus, DataInfo } from '../types';

  let info = $state<DataInfo | null>(null);
  let backups = $state<BackupStatus | null>(null);
  /** The backups are listed, to choose one to restore. */
  let choosingBackup = $state(false);

  // The assistant's name rules live with its logic, which is only loaded once something needs it.
  let named = $state.raw<Pick<typeof import('../assistant/assistant.svelte'), 'DEFAULT_NAME' | 'MAX_NAME' | 'cleanName'> | null>(null);
  if (assistantAvailable()) void import('../assistant/assistant.svelte').then((m) => (named = m));
  // The plan, likewise: asked of the server when the assistant's page of Settings is opened.
  let billing = $state.raw<typeof import('../assistant/plan.svelte') | null>(null);
  $effect(() => {
    if (pane !== 'assistant' || !assistantAvailable() || !account.signedIn) return;
    void import('../assistant/plan.svelte').then((m) => {
      billing = m;
      void m.refreshPlan(true);
    });
    void import('../assistant/client').then((m) => m.allowance()).then((a) => (allowance = a));
  });
  /** What is left of the allowance, said in questions (the server's money figures are never shown). */
  let allowance = $state.raw<Allowance | null>(null);
  const counted = $derived(allowance ? monthly(allowance) : null);
  const today = $derived(allowance ? leftToday(allowance) : null);
  // ---- deleting the account
  let deleting = $state(false);
  /** Asks once in plain words, proves the sign-in with a code from the person's email if it must, then deletes. */
  async function deleteAccount() {
    if (deleting) return;
    // It names the account: someone signed in to the wrong one sees it before it is gone.
    const who = account.user?.email || account.name;
    const sure = await ui.confirm({
      title: who ? t('settings.account.delete.titleFor', { who }) : t('settings.account.delete.title'),
      message: t('settings.account.delete.message'),
      confirmLabel: t('settings.account.delete.confirm'),
      danger: true,
    });
    if (!sure) return;
    deleting = true;
    try {
      const sentTo = await account.startDelete();
      // A wrong code asks again; leaving the box deletes nothing.
      while (sentTo !== null) {
        const typed = await ui.prompt({
          title: t('settings.account.delete.codeTitle'),
          message: t('settings.account.delete.codeMessage', { email: sentTo }),
          placeholder: t('settings.account.delete.codePlaceholder'),
          confirmLabel: t('settings.account.delete.confirm'),
          icon: 'trash',
        });
        if (!typed) return;
        try {
          await account.confirmDelete(typed.value);
          break;
        } catch (e) {
          ui.error(e);
        }
      }
      await account.deleteAccount();
      ui.toast(t('settings.account.delete.done'));
    } catch (e) {
      ui.error(e);
    } finally {
      deleting = false;
    }
  }

  async function toPolar(how: 'upgrade' | 'manage') {
    // Upgrading starts with a sheet of its own (what Pro is, and the terms), which opens the payment page.
    if (how === 'upgrade') return billing?.upgrade();
    const failed = await billing?.manage();
    if (failed === 'failed' || failed === 'none') ui.error(t('assistant.plan.failed'));
  }
  /** Cancelling asks once, in words that say what is kept. */
  async function cancelPro() {
    if (!billing) return;
    const until = billing.plan.until;
    const sure = await ui.confirm({
      title: t('assistant.plan.cancelTitle'),
      message: until ? t('assistant.plan.cancelMessage', { date: fmt.date(until) }) : t('assistant.plan.cancelMessageNoDate'),
      confirmLabel: t('assistant.plan.cancelConfirm'),
      cancelLabel: t('assistant.plan.keep'),
      danger: true,
      icon: 'x',
    });
    if (sure && (await billing.cancel())) ui.error(t('assistant.plan.cancelFailed'));
  }
  async function keepPro() {
    if (await billing?.resume()) ui.error(t('assistant.plan.cancelFailed'));
  }

  // ---- the panes

  /**
   * The panes in the list's order; the account is its own row above them.
   * `group` only spaces the list: the app itself, what you study, the machine.
   */
  const PANES: { id: Pane; label: string; icon: string; face?: boolean; group: number }[] = [
    { id: 'general', label: t('settings.general.title'), icon: 'settings', group: 0 },
    { id: 'appearance', label: t('settings.appearance.title'), icon: 'palette', group: 0 },
    { id: 'sidebar', label: t('settings.sidebar.title'), icon: 'sidebar', group: 0 },
    ...(assistantAvailable() ? [{ id: 'assistant' as const, label: t('assistant.settings.title'), icon: 'callout', face: true, group: 0 }] : []),
    { id: 'calendar', label: t('settings.calendar.title'), icon: 'calendar', group: 1 },
    { id: 'courses', label: t('settings.courses.title'), icon: 'book', group: 1 },
    { id: 'keyboard', label: t('settings.keyboard.title'), icon: 'keyboard', group: 2 },
    { id: 'storage', label: t('settings.storage.title'), icon: 'folder', group: 2 },
  ];
  const ORDER: Pane[] = ['account', ...PANES.map((p) => p.id)];

  /** The pane asked for from elsewhere (ShortcutsHelp's "Change Shortcuts", the sidebar's "Customize…"), else where it was last. */
  let pane = $state<Pane>(ui.settingsSection ?? (ORDER.includes(lastPane) ? lastPane : 'general'));
  const title = $derived(pane === 'account' ? t('settings.account.title') : (PANES.find((p) => p.id === pane)?.label ?? ''));

  function show(next: Pane) {
    pane = next;
    lastPane = next;
  }

  // A pane asked for while the sheet is already open switches to it too.
  $effect(() => {
    const asked = ui.settingsSection;
    if (!asked) return;
    show(asked);
    ui.settingsSection = null;
  });

  /** A narrow window shows the list as tiles alone; the labels become tooltips. */
  const narrowQuery = window.matchMedia('(max-width: 840px)');
  let narrow = $state(narrowQuery.matches);
  $effect(() => {
    const update = (e: MediaQueryListEvent) => (narrow = e.matches);
    narrowQuery.addEventListener('change', update);
    return () => narrowQuery.removeEventListener('change', update);
  });

  /** Up and down walk the list, Home and End jump to its ends, and focus follows. */
  function onListKey(e: KeyboardEvent) {
    const i = ORDER.indexOf(pane);
    let next: number;
    if (e.key === 'ArrowDown') next = Math.min(ORDER.length - 1, i + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, i - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = ORDER.length - 1;
    else return;
    e.preventDefault();
    show(ORDER[next]);
    document.getElementById(`settings-tab-${ORDER[next]}`)?.focus();
  }

  const close = () => (ui.settingsOpen = false);
  /** Settings makes way for the sheet that brings notes in from another app. */
  function importNotes() {
    ui.settingsOpen = false;
    ui.importNotes = true;
  }

  onMount(() => {
    // Focus starts on the chosen pane's row, so the keys reach the list at once.
    document.getElementById(`settings-tab-${pane}`)?.focus({ preventScroll: true });
    api.dataInfo().then((d) => (info = d), ui.error);
    api.backupStatus().then((b) => (backups = b), ui.error);
    // Settings is the most expensive screen to draw. Chromium keeps those
    // graphics around for minutes; let it go as soon as Settings closes.
    return () => void api.trimMemory().catch(() => {});
  });

  // ---- general

  /** A new language takes a restart of the window: App saves everything, then reloads. */
  function chooseLanguage(next: string) {
    if (next === i18n.choice || !i18n.choose(next)) return;
    window.dispatchEvent(new Event('td:reload'));
  }

  const languageName = (l: (typeof LANGUAGES)[number]) => (l.name === l.english ? l.name : `${l.name} (${l.english})`);
  const systemLanguage = $derived(t('settings.language.system', { language: LANGUAGES.find((l) => l.code === i18n.systemLanguage)?.name ?? 'English' }));
  const languageLabel = $derived(i18n.choice === 'system' ? systemLanguage : languageName(LANGUAGES.find((l) => l.code === i18n.choice) ?? LANGUAGES[0]));

  function languageMenu(e: MouseEvent) {
    ui.openMenuAt(
      e.currentTarget as Element,
      [
        { label: systemLanguage, checked: i18n.choice === 'system', action: () => chooseLanguage('system') },
        { separator: true },
        ...LANGUAGES.map((l) => ({ label: languageName(l), checked: i18n.choice === l.code, action: () => chooseLanguage(l.code) })),
      ],
      { alignRight: true },
    );
  }

  function showWelcome() {
    ui.settingsOpen = false;
    prefs.welcomed = false;
  }

  // ---- appearance

  const themes: { value: Theme; label: string; icon: string }[] = [
    { value: 'light', label: t('settings.appearance.themes.light'), icon: 'sun' },
    { value: 'dark', label: t('settings.appearance.themes.dark'), icon: 'moon' },
    { value: 'system', label: t('settings.appearance.themes.auto'), icon: 'monitor' },
  ];
  const fonts: { value: Font; label: string }[] = [
    { value: 'sans', label: t('settings.appearance.fonts.sans') },
    { value: 'serif', label: t('settings.appearance.fonts.serif') },
    { value: 'mono', label: t('settings.appearance.fonts.mono') },
  ];
  const textSizes: { value: TextSize; label: string }[] = [
    { value: 'small', label: t('settings.appearance.textSizes.small') },
    { value: 'default', label: t('settings.appearance.textSizes.default') },
    { value: 'large', label: t('settings.appearance.textSizes.large') },
    { value: 'xlarge', label: t('settings.appearance.textSizes.xlarge') },
  ];

  /** The wheel's rim is this much chroma (as vivid as sRGB gets for most hues). */
  const MAX_CHROMA = 0.3;
  const customAccentHex = $derived(oklchHex(prefs.customAccent.lightness, prefs.customAccent.chroma, prefs.customAccent.hue));
  const accentLabel = $derived(
    prefs.accent === 'custom'
      ? t('settings.appearance.customAccent', { hex: customAccentHex.toUpperCase() })
      : (ACCENTS.find((a) => a.key === prefs.accent)?.label ?? ACCENTS[0].label),
  );
  let hexDraft = $state('');
  $effect(() => {
    hexDraft = customAccentHex.toUpperCase();
  });

  function setAccentHex(raw: string) {
    const rgb = parseHex(raw);
    if (!rgb) {
      hexDraft = customAccentHex.toUpperCase();
      return;
    }
    const { l, c, h } = rgbToOklch(rgb);
    prefs.customAccent = { hue: c < 0.01 ? prefs.customAccent.hue : h, chroma: Math.min(MAX_CHROMA, c), lightness: l };
  }

  /** The custom theme's sidebar, page and text, for its preview tile and the wheel's knob. */
  const customTheme = $derived.by(() => {
    const { hue: h, tint } = prefs.customTheme;
    return prefs.resolvedTheme === 'dark'
      ? { bg: oklchHex(0.17, 0.028 * tint, h), side: oklchHex(0.2, 0.032 * tint, h), ink: oklchHex(0.95, 0.018 * tint, h), knob: oklchHex(0.5, 0.12 * tint, h) }
      : { bg: oklchHex(0.982, 0.028 * tint, h), side: oklchHex(0.952, 0.042 * tint, h), ink: oklchHex(0.25, 0.045 * tint, h), knob: oklchHex(0.8, 0.12 * tint, h) };
  });

  /** Starting points for a custom theme. */
  const themeIdeas = [
    { label: t('settings.appearance.themeIdeas.ocean'), hue: 235, tint: 0.7 },
    { label: t('settings.appearance.themeIdeas.forest'), hue: 150, tint: 0.6 },
    { label: t('settings.appearance.themeIdeas.sand'), hue: 75, tint: 0.65 },
    { label: t('settings.appearance.themeIdeas.blush'), hue: 15, tint: 0.55 },
    { label: t('settings.appearance.themeIdeas.lavender'), hue: 295, tint: 0.65 },
    { label: t('settings.appearance.themeIdeas.mint'), hue: 175, tint: 0.5 },
  ];

  // ---- sidebar

  /** Each sidebar item's switch, by its key (sidebar-items.ts): a new item needs its sentence here. */
  const SHOW_IN_SIDEBAR = {
    home: 'settings.sidebar.show.home',
    assignments: 'settings.sidebar.show.assignments',
    calendar: 'settings.sidebar.show.calendar',
    files: 'settings.sidebar.show.files',
    cards: 'settings.sidebar.show.cards',
    friends: 'settings.sidebar.show.friends',
    galaxy: 'settings.sidebar.show.galaxy',
    favorites: 'settings.sidebar.show.favorites',
    courses: 'settings.sidebar.show.courses',
    databases: 'settings.sidebar.show.databases',
    canvases: 'canvas.sidebar.show',
    tags: 'settings.sidebar.show.tags',
  } as const satisfies Record<SidebarItem, MessageKey>;

  // ---- calendar

  const weekdays = fmt.weekdayNames('long');
  const weekStarts: { value: WeekStart; label: string }[] = [
    { value: 0, label: weekdays[0] },
    { value: 1, label: weekdays[1] },
  ];
  const remindAssignments: { value: RemindAssignments; label: string }[] = [
    { value: 'off', label: t('settings.reminders.assignmentsOff') },
    { value: 'evening', label: t('settings.reminders.eveningBefore') },
    { value: 'morning', label: t('settings.reminders.thatMorning') },
  ];
  const remindEvents: { value: RemindEvents; label: string }[] = [
    { value: 0, label: t('settings.reminders.eventsOff') },
    { value: 5, label: t('settings.reminders.minutes', { count: 5 }) },
    { value: 10, label: t('settings.reminders.minutes', { count: 10 }) },
    { value: 15, label: t('settings.reminders.minutes', { count: 15 }) },
    { value: 30, label: t('settings.reminders.minutes', { count: 30 }) },
  ];

  // ---- courses

  const addCourse = () => planner.promptCourse();

  async function renameCourse(id: string, name: string) {
    const res = await ui.prompt({ title: t('settings.courses.renameTitle'), value: name, confirmLabel: t('common.actions.rename'), icon: 'book' });
    if (res) void planner.updateCourse(id, { name: res.value });
  }

  function colorMenu(e: MouseEvent, id: string, current: string) {
    ui.openMenuAt(
      e.currentTarget as Element,
      PALETTE.map((p) => ({
        label: p.label,
        dot: colorVar(p.key),
        checked: current === p.key,
        action: () => void planner.updateCourse(id, { color: p.key }),
      })),
    );
  }

  // ---- keyboard

  const anyCustomShortcuts = $derived(Object.keys(prefs.shortcuts).length > 0);

  // ---- storage

  async function copyPath() {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(info.dataDir);
      ui.toast(t('settings.storage.pathCopied'));
    } catch (e) {
      ui.error(e);
    }
  }

  /** How many of each there are: a big number with its word under it (the message's <num> and <noun>). */
  const stats = $derived<{ n: number; key: PluralKey }[]>(
    info
      ? [
          { n: info.pageCount, key: 'settings.storage.pages' },
          { n: info.assignmentCount, key: 'settings.storage.assignments' },
          { n: info.eventCount, key: 'settings.storage.events' },
          { n: info.fileCount, key: 'settings.storage.files' },
        ]
      : [],
  );

  // ---- account

  /** The account sheet replaces Settings (Escape then closes just that). */
  function openAccount() {
    ui.settingsOpen = false;
    ui.accountSheet = true;
  }

  /** The account's username as a handle, and its email, as far as there are any. */
  const accountLine = $derived.by(() => {
    const username = account.profile?.username;
    const email = account.user?.email;
    if (username) return email ? t('settings.account.usernameEmail', { username, email }) : t('settings.account.username', { username });
    return email ? t('settings.account.noUsernameEmail', { email }) : t('settings.account.noUsername');
  });
  /** The same for the list, where there's room for one of them: the handle, else the email. */
  const accountShort = $derived.by(() => {
    const username = account.profile?.username;
    return username ? t('settings.account.username', { username }) : (account.user?.email ?? t('settings.account.noUsername'));
  });
</script>

<Modal onclose={close} width={860} top="8vh" windowCorners label={t('common.views.settings')}>
  <div class="settings">
    <div class="side">
      <div class="list" role="tablist" aria-orientation="vertical" aria-label={t('common.views.settings')}>
        <button
          class="row me"
          class:on={pane === 'account'}
          role="tab"
          id="settings-tab-account"
          aria-selected={pane === 'account'}
          tabindex={pane === 'account' ? 0 : -1}
          data-tip={narrow ? (account.user ? account.name : t('settings.account.title')) : undefined}
          onclick={() => show('account')}
          onkeydown={onListKey}
        >
          {#if account.user}
            <Avatar name={account.name} url={account.profile?.avatarUrl} seed={account.user.id} size={narrow ? 28 : 36} />
            <span class="who"><span class="label">{account.name}</span><small>{accountShort}</small></span>
          {:else}
            <span class="no-avatar round"><Icon name="user" /></span>
            <span class="who"><span class="label">{t('settings.account.title')}</span><small>{t('settings.account.signedOut')}</small></span>
          {/if}
        </button>
        {#each PANES as p, i (p.id)}
          <button
            class="row"
            class:on={pane === p.id}
            class:rule={i === 0}
            class:gap={i > 0 && p.group !== PANES[i - 1].group}
            role="tab"
            id="settings-tab-{p.id}"
            aria-selected={pane === p.id}
            tabindex={pane === p.id ? 0 : -1}
            data-tip={narrow ? p.label : undefined}
            onclick={() => show(p.id)}
            onkeydown={onListKey}
          >
            <span class="lead">{#if p.face}<Face size={16} />{:else}<Icon name={p.icon} size={14} stroke={1.9} />{/if}</span>
            <span class="label">{p.label}</span>
          </button>
        {/each}
      </div>
      {#if info?.version}<p class="foot">{t('settings.about.version', { version: info.version })}</p>{/if}
    </div>

    <div class="detail" role="tabpanel" aria-labelledby="settings-tab-{pane}">
      <header class="modal-head">
        <h2>{title}</h2>
        {#if pane === 'courses'}
          <button class="btn small raised" onclick={addCourse}><Icon name="plus" size={13} stroke={2.2} /> {t('settings.courses.add')}</button>
        {:else if pane === 'keyboard' && anyCustomShortcuts}
          <button class="btn small raised" onclick={() => shortcuts.reset()}><Icon name="restore" size={13} stroke={2} /> {t('settings.keyboard.resetAll')}</button>
        {/if}
        <button class="icon-btn" onclick={close} aria-label={t('common.actions.close')}><Icon name="x" /></button>
      </header>

      {#key pane}
        <div class="modal-body fade" in:fade={{ duration: 160 }}>
          {#if pane === 'account'}
            <div class="group">
              {#if account.user}
                <div class="group-row">
                  <div class="account-row">
                    <Avatar name={account.name} url={account.profile?.avatarUrl} seed={account.user.id} size={40} />
                    <div class="row-label">
                      {account.name}
                      <small>{accountLine}</small>
                    </div>
                  </div>
                  <button class="btn small raised" onclick={openAccount}>{t('settings.account.editProfile')}</button>
                </div>
                {#if syncAvailable()}
                  <SyncMeter />
                  <SyncSettings />
                {/if}
              {:else}
                <div class="group-row">
                  <div class="row-label">
                    {t('settings.account.signedOut')}
                    <small>{t('settings.account.signedOutHint')}</small>
                  </div>
                  <button class="btn small raised" disabled={!account.ready} onclick={openAccount}>{t('settings.account.signIn')}</button>
                </div>
              {/if}
            </div>
            {#if account.user && publishAvailable()}
              <PublishedSettings />
              <FormsWebSettings />
            {/if}
            {#if account.user}
              <!-- Leaving for good is here, in the open, and takes everything we hold with it. -->
              <h3 class="group-title">{t('settings.account.delete.heading')}</h3>
              <div class="group">
                <div class="group-row">
                  <div class="row-label">
                    {t('settings.account.delete.label')}
                    <small>{t('settings.account.delete.hint')}</small>
                  </div>
                  <button class="btn small raised destructive" disabled={deleting} onclick={() => void deleteAccount()}>{t('settings.account.delete.button')}</button>
                </div>
              </div>
            {/if}
          {:else if pane === 'general'}
            <div class="group">
              <div class="group-row">
                <div class="row-label">
                  {t('settings.you.name')}
                  <small>{t('settings.you.nameHint')}</small>
                </div>
                <input
                  class="field name-field"
                  value={prefs.name}
                  placeholder={t('settings.you.yourName')}
                  maxlength="40"
                  spellcheck="false"
                  aria-label={t('settings.you.yourName')}
                  onchange={(e) => (prefs.name = e.currentTarget.value.trim())}
                  onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              </div>
              {#if LANGUAGES.length > 1}
                <div class="group-row">
                  <div class="row-label">
                    {t('settings.language.label')}
                    <small>{t('settings.language.hint')}</small>
                  </div>
                  <button class="btn small raised language" onclick={languageMenu} aria-haspopup="menu" aria-label={`${t('settings.language.label')}: ${languageLabel}`}>
                    <span class="language-name">{languageLabel}</span>
                    <Icon name="chevron-down" size={12} stroke={2.2} />
                  </button>
                </div>
              {/if}
            </div>

            <h3 class="group-title">{t('settings.writing.title')}</h3>
            <div class="group">
              <div class="group-row">
                <div class="row-label">
                  {t('settings.writing.spellcheck')}
                  <small>{t('settings.writing.spellcheckHint')}</small>
                </div>
                <Switch on={prefs.spellcheck} label={t('settings.writing.spellcheck')} onchange={() => (prefs.spellcheck = !prefs.spellcheck)} />
              </div>
            </div>

            <h3 class="group-title">{t('settings.capture.title')}</h3>
            <div class="group">
              <div class="group-row">
                <div class="row-label">
                  {t('settings.capture.anywhere')}
                  <small
                    >{shortcuts.label('capture')
                      ? t('settings.capture.anywhereHint', { shortcut: shortcuts.label('capture') })
                      : t('settings.capture.anywhereHintNoShortcut')}</small
                  >
                </div>
                <Switch on={prefs.globalCapture} label={t('settings.capture.anywhere')} onchange={() => (prefs.globalCapture = !prefs.globalCapture)} />
              </div>
            </div>

            <h3 class="group-title">{t('settings.about.title')}</h3>
            <div class="group">
              <div class="group-row">
                <div class="row-label">{t('settings.about.version', { version: info?.version ?? '' })}</div>
                {#if updates.progress !== null}
                  <span class="value"
                    >{updates.progress
                      ? t('settings.about.updatingPercent', { percent: fmt.number(Math.round(updates.progress * 100) / 100, { style: 'percent' }) })
                      : t('settings.about.updating')}</span
                  >
                {:else if updates.available}
                  <button class="btn small raised" onclick={() => void updates.install()}>{t('settings.about.install', { version: updates.available.version })}</button>
                {:else}
                  <button class="btn small raised" disabled={updates.checking} onclick={() => void updates.check(false)}
                    >{updates.checking ? t('settings.about.checking') : t('settings.about.check')}</button
                  >
                {/if}
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('settings.about.welcome')}
                  <small>{t('settings.about.welcomeHint')}</small>
                </div>
                <button class="btn small raised" onclick={showWelcome}>{t('settings.about.showWelcome')}</button>
              </div>
            </div>
          {:else if pane === 'appearance'}
            <div class="group">
              <div class="group-row">
                <div class="row-label">{t('settings.appearance.theme')}</div>
                <Segmented options={themes} value={prefs.theme} onchange={(v) => changeLook(() => (prefs.theme = v))} label={t('settings.appearance.theme')} />
              </div>
              <div class="group-row stack">
                <div class="row-label">
                  {t('settings.appearance.colorTheme')}
                  <small>{t('settings.appearance.colorThemeHint')}</small>
                </div>
                <div class="palettes" role="radiogroup" aria-label={t('settings.appearance.colorTheme')}>
                  {#each PALETTES as p (p.key)}
                    {@const [bg, side, ink] = prefs.resolvedTheme === 'dark' ? p.dark : p.light}
                    <button class="palette" class:on={prefs.palette === p.key} role="radio" aria-checked={prefs.palette === p.key} onclick={() => (prefs.palette = p.key)}>
                      <span class="mini" style:--bg={bg} style:--side={side} style:--ink={ink}>
                        <span class="mini-side"><i></i><i></i><i></i></span>
                        <span class="mini-page"><b></b><i></i><i></i><i class="short"></i></span>
                      </span>
                      <span class="pname">{p.label}</span>
                    </button>
                  {/each}
                  <button class="palette" class:on={prefs.palette === 'custom'} role="radio" aria-checked={prefs.palette === 'custom'} onclick={() => (prefs.palette = 'custom')}>
                    <span class="mini" style:--bg={customTheme.bg} style:--side={customTheme.side} style:--ink={customTheme.ink}>
                      <span class="mini-side"><i></i><i></i><i></i></span>
                      <span class="mini-page"><b></b><i></i><i></i><i class="short"></i></span>
                      <span class="mini-wheel round"></span>
                    </span>
                    <span class="pname">{t('settings.appearance.customTheme')}</span>
                  </button>
                </div>
                {#if prefs.palette === 'custom'}
                  <div class="picker">
                    <ColorWheel
                      kind="theme"
                      label={t('settings.appearance.themeColor')}
                      hue={prefs.customTheme.hue}
                      amount={prefs.customTheme.tint}
                      knob={customTheme.knob}
                      onchange={(hue, tint) => (prefs.customTheme = { hue, tint })}
                    />
                    <div class="picker-side">
                      <div class="picker-text">
                        <strong>{t('settings.appearance.ownTheme')}</strong>
                        <span>{t('settings.appearance.ownThemeHint')}</span>
                      </div>
                      <label class="slider">
                        <span>{t('settings.appearance.tint')}</span>
                        <input
                          class="range"
                          type="range"
                          min="0"
                          max="1"
                          step="0.01"
                          value={prefs.customTheme.tint}
                          style:--track="linear-gradient(to right, {oklchHex(0.9, 0, 0)}, {oklchHex(0.82, 0.12, prefs.customTheme.hue)})"
                          oninput={(e) => (prefs.customTheme = { ...prefs.customTheme, tint: Number(e.currentTarget.value) })}
                        />
                      </label>
                      <div class="ideas">
                        {#each themeIdeas as idea (idea.hue)}
                          <button
                            class="chip idea"
                            style:--c={oklchHex(0.8, 0.1, idea.hue)}
                            onclick={() => (prefs.customTheme = { hue: idea.hue, tint: idea.tint })}
                          ><span class="dot"></span>{idea.label}</button>
                        {/each}
                      </div>
                    </div>
                  </div>
                {/if}
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('settings.appearance.accentColor')}
                  <small>{accentLabel}</small>
                </div>
                <Swatches keys={[...ACCENTS]} value={prefs.accent} onchange={(k) => (prefs.accent = k as Accent)} label={t('settings.appearance.accentColor')} custom={customAccentHex} />
              </div>
              {#if prefs.accent === 'custom'}
                <div class="group-row stack">
                  <div class="picker">
                    <ColorWheel
                      kind="accent"
                      label={t('settings.appearance.accentColor')}
                      hue={prefs.customAccent.hue}
                      amount={Math.min(1, prefs.customAccent.chroma / MAX_CHROMA)}
                      knob={customAccentHex}
                      onchange={(hue, amount) => (prefs.customAccent = { ...prefs.customAccent, hue, chroma: amount * MAX_CHROMA })}
                    />
                    <div class="picker-side">
                      <label class="slider">
                        <span>{t('settings.appearance.brightness')}</span>
                        <input
                          class="range"
                          type="range"
                          min="0.35"
                          max="0.9"
                          step="0.005"
                          value={prefs.customAccent.lightness}
                          style:--track="linear-gradient(to right, {oklchHex(0.35, prefs.customAccent.chroma, prefs.customAccent.hue)}, {oklchHex(0.62, prefs.customAccent.chroma, prefs.customAccent.hue)}, {oklchHex(0.9, prefs.customAccent.chroma, prefs.customAccent.hue)})"
                          oninput={(e) => (prefs.customAccent = { ...prefs.customAccent, lightness: Number(e.currentTarget.value) })}
                        />
                      </label>
                      <div class="hex-row">
                        <label class="field hex">
                          <span class="swatch-dot round" style:background={customAccentHex}></span>
                          <input
                            value={hexDraft}
                            spellcheck="false"
                            aria-label={t('settings.appearance.hexColor')}
                            maxlength="7"
                            oninput={(e) => (hexDraft = e.currentTarget.value)}
                            onchange={(e) => setAccentHex(e.currentTarget.value)}
                            onkeydown={(e) => e.key === 'Enter' && setAccentHex(e.currentTarget.value)}
                          />
                        </label>
                        <div class="accent-preview" aria-hidden="true">
                          <span class="pv-btn">{t('settings.appearance.previewButton')}</span>
                          <span class="pv-check round"></span>
                          <span class="pv-sel">{t('settings.appearance.previewSelected')}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              {/if}
              <div class="group-row tall">
                <div class="row-label">
                  {t('settings.appearance.pageFont')}
                  <small>{t('settings.appearance.pageFontHint')}</small>
                </div>
                <div class="fonts" role="radiogroup" aria-label={t('settings.appearance.pageFont')}>
                  {#each fonts as f (f.value)}
                    <button class="font" class:on={prefs.font === f.value} data-font={f.value} role="radio" aria-checked={prefs.font === f.value} onclick={() => (prefs.font = f.value)}>
                      <span class="ag">{t('settings.appearance.fontSample')}</span>
                      <span class="fname">{f.label}</span>
                    </button>
                  {/each}
                </div>
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('settings.appearance.zoom')}
                  <small>{isMac ? t('settings.appearance.zoomHintMac') : t('settings.appearance.zoomHint', { mod: MOD })}</small>
                </div>
                <div class="stepper" role="group" aria-label={t('settings.appearance.zoom')}>
                  <button onclick={zoomOut} disabled={prefs.zoom <= MIN_ZOOM} aria-label={t('settings.commands.zoomOut')} data-tip={t('settings.commands.zoomOut')} data-tip-key={shortcuts.label('zoomOut')}><Icon name="minus" size={14} stroke={2} /></button>
                  <button class="level" onclick={zoomReset} disabled={prefs.zoom === 1} aria-label={t('settings.appearance.zoomLevel', { level: zoomLabel(prefs.zoom), normal: zoomLabel(1) })} data-tip={t('settings.commands.zoomReset')} data-tip-key={shortcuts.label('zoomReset')}>{zoomLabel(prefs.zoom)}</button>
                  <button onclick={zoomIn} disabled={prefs.zoom >= MAX_ZOOM} aria-label={t('settings.commands.zoomIn')} data-tip={t('settings.commands.zoomIn')} data-tip-key={shortcuts.label('zoomIn')}><Icon name="plus" size={14} stroke={2} /></button>
                </div>
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('settings.appearance.textSize')}
                  <small>{t('settings.appearance.textSizeHint')}</small>
                </div>
                <Segmented options={textSizes} value={prefs.textSize} onchange={(v) => (prefs.textSize = v)} label={t('settings.appearance.textSize')} />
              </div>
            </div>
          {:else if pane === 'sidebar'}
            <div class="group">
              {#each SIDEBAR_ITEMS as item (item.key)}
                <div class="group-row">
                  <div class="row-label">{item.label}</div>
                  <Switch on={shownInSidebar(item.key)} label={t(SHOW_IN_SIDEBAR[item.key])} onchange={() => setShownInSidebar(item.key, !shownInSidebar(item.key))} />
                </div>
              {/each}
            </div>
            <p class="group-note">{t('settings.sidebar.note')}</p>
          {:else if pane === 'calendar'}
            <div class="group">
              <div class="group-row">
                <div class="row-label">{t('settings.calendar.weekStart')}</div>
                <Segmented options={weekStarts} value={prefs.weekStart} onchange={(v) => (prefs.weekStart = v)} label={t('settings.calendar.weekStart')} />
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('settings.calendar.import')}
                  <small>{t('settings.calendar.importHint')}</small>
                </div>
                <button class="btn small raised" onclick={importCalendar}><Icon name="download" size={13} stroke={2.2} /> {t('settings.calendar.importButton')}</button>
              </div>
            </div>

            <h3 class="group-title">{t('settings.reminders.title')}</h3>
            <div class="group">
              <div class="group-row">
                <div class="row-label">
                  {t('settings.reminders.assignments')}
                  <small>{t('settings.reminders.assignmentsHint')}</small>
                </div>
                <Segmented options={remindAssignments} value={prefs.remindAssignments} onchange={(v) => (prefs.remindAssignments = v)} label={t('settings.reminders.assignmentReminders')} />
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('settings.reminders.events')}
                  <small>{t('settings.reminders.eventsHint')}</small>
                </div>
                <Segmented options={remindEvents} value={prefs.remindEvents} onchange={(v) => (prefs.remindEvents = v)} label={t('settings.reminders.eventReminders')} />
              </div>
            </div>
          {:else if pane === 'courses'}
            <div class="group">
              {#each planner.courses as c (c.id)}
                {@const used = planner.live.filter((a) => a.courseId === c.id).length}
                <div class="group-row compact course">
                  <button class="course-color" onclick={(e) => colorMenu(e, c.id, c.color)} data-tip={t('settings.courses.changeColor')} aria-label={t('settings.courses.changeColor')}>
                    <span class="dot" style:--dot={colorVar(c.color)}></span>
                  </button>
                  <div class="row-label course-name">
                    {c.name || t('common.untitled')}
                    <small>{t('settings.courses.assignmentCount', { count: used })}</small>
                  </div>
                  <div class="course-actions">
                    <button class="icon-btn" onclick={() => renameCourse(c.id, c.name)} data-tip={t('common.actions.rename')} aria-label={t('common.actions.rename')}><Icon name="pencil" size={15} /></button>
                    <button class="icon-btn" onclick={() => planner.deleteCourse(c.id)} data-tip={t('common.actions.delete')} aria-label={t('common.actions.delete')}><Icon name="trash" size={15} /></button>
                  </div>
                </div>
              {:else}
                <div class="group-row"><div class="row-label"><small>{t('settings.courses.empty')}</small></div></div>
              {/each}
            </div>
          {:else if pane === 'assistant'}
            <div class="group">
              <div class="group-row">
                <div class="row-label">
                  {t('assistant.settings.use')}
                  <small>{t('assistant.settings.useHint')}</small>
                </div>
                <Switch on={prefs.assistantOn} label={t('assistant.settings.use')} onchange={() => (prefs.assistantOn = !prefs.assistantOn)} />
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('assistant.settings.shown', { name: assistantName() })}
                  <small>{t('assistant.settings.shownHint')}</small>
                </div>
                <Switch on={prefs.assistantShown} label={t('assistant.settings.shown', { name: assistantName() })} onchange={() => (prefs.assistantShown = !prefs.assistantShown)} />
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('assistant.settings.name')}
                  <small>{t('assistant.settings.nameHint')}</small>
                </div>
                <input
                  class="field name-field"
                  value={prefs.assistantName}
                  placeholder={named?.DEFAULT_NAME}
                  maxlength={named?.MAX_NAME}
                  spellcheck="false"
                  aria-label={t('assistant.settings.name')}
                  onchange={(e) => {
                    prefs.assistantName = named ? named.cleanName(e.currentTarget.value) : e.currentTarget.value.trim();
                    e.currentTarget.value = prefs.assistantName;
                  }}
                  onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('assistant.settings.shared')}
                  <small>{t('assistant.settings.sharedHint')}</small>
                </div>
                <Switch on={prefs.assistantShared} label={t('assistant.settings.shared')} onchange={() => (prefs.assistantShared = !prefs.assistantShared)} />
              </div>
              <div class="group-row">
                <div class="row-label">
                  {t('assistant.settings.keptCount', { count: Object.keys(prefs.assistantHidden).length, name: assistantName() })}
                  <small>{t('assistant.settings.kept')}</small>
                </div>
              </div>
            </div>
            {#if billing?.plan.on || allowance}
              {@const plan = billing?.plan}
              <h3 class="group-title">{t('assistant.plan.title')}</h3>
              <div class="group plan">
                {#if plan?.on}
                  <div class="group-row">
                    <div class="row-label">
                      {plan.pro ? t('assistant.plan.rowPro') : t('assistant.plan.rowFree')}
                      <small>
                        {#if plan.pro && plan.until}
                          {plan.ending ? t('assistant.plan.ends', { date: fmt.date(plan.until) }) : t('assistant.plan.renews', { date: fmt.date(plan.until) })}
                        {:else if plan.pro}
                          {t('assistant.plan.proHint')}
                        {:else}
                          {t('assistant.plan.freeHint')}
                        {/if}
                      </small>
                    </div>
                    {#if plan.pro}
                      <button class="btn small raised" disabled={plan.busy} onclick={() => void toPolar('manage')}>{t('assistant.plan.manage')}</button>
                    {/if}
                  </div>
                {/if}
                {#if allowance && counted}
                  <div class="group-row allowance">
                    <div class="row-label">
                      {counted.left > 0 ? t('assistant.plan.estimate', { total: fmt.number(counted.total), left: fmt.number(counted.left) }) : t('assistant.plan.estimateNone', { total: fmt.number(counted.total) })}
                      {#if today !== null}
                        <small>{today > 0 ? t('assistant.plan.left', { left: fmt.number(today) }) : t('assistant.plan.leftNone')}</small>
                      {/if}
                      <div class="meter" role="meter" aria-label={t('assistant.plan.meter')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentUsed(allowance)}>
                        <span style:width="{percentUsed(allowance)}%"></span>
                      </div>
                    </div>
                  </div>
                {/if}
                {#if plan?.pro}
                  <!-- Leaving is as easy as joining: one button, here, and it can be taken back. -->
                  <div class="group-row">
                    {#if plan.ending}
                      <div class="row-label">
                        {t('assistant.plan.keepLabel')}
                        <small>{t('assistant.plan.keepHint')}</small>
                      </div>
                      <button class="btn small raised" disabled={plan.busy} onclick={() => void keepPro()}>{t('assistant.plan.keep')}</button>
                    {:else}
                      <div class="row-label">
                        {t('assistant.plan.cancelLabel')}
                        <small>{plan.until ? t('assistant.plan.cancelHint', { date: fmt.date(plan.until) }) : t('assistant.plan.cancelHintNoDate')}</small>
                      </div>
                      <button class="btn small raised destructive" disabled={plan.busy} onclick={() => void cancelPro()}>{t('assistant.plan.cancel')}</button>
                    {/if}
                  </div>
                {/if}
              </div>
              {#if plan?.on && !plan.pro}
                <div class="pro-card">
                  <div class="pro-card-text">
                    <strong>{t('assistant.plan.pro')}</strong>
                    <span class="price">{plan.yearly ? t('assistant.plan.priceBoth') : t('assistant.plan.priceMonthly')}</span>
                    <span class="benefit">{t('assistant.plan.benefit')}</span>
                  </div>
                  <button class="btn primary go" disabled={plan.busy} onclick={() => void toPolar('upgrade')}>{t('assistant.plan.upgrade')}</button>
                </div>
              {/if}
              {#if plan?.on}<p class="group-note">{t('assistant.plan.note')}</p>{/if}
            {/if}
          {:else if pane === 'keyboard'}
            <ShortcutsEditor />
          {:else if pane === 'storage'}
            <div class="group">
              {#if info}
                <div class="group-row stats">
                  {#each stats as st (st.key)}
                    <div class="stat"
                      ><Rich key={st.key} params={{ count: st.n }}
                        >{#snippet num(text: string)}<strong>{text}</strong>{/snippet}{#snippet noun(text: string)}<span>{text}</span>{/snippet}</Rich
                      ></div
                    >
                  {/each}
                </div>
                <div class="group-row">
                  <div class="row-label">{t('settings.storage.size')}</div>
                  <span class="value">{t('settings.storage.sizes', { database: formatBytes(info.dbBytes), files: formatBytes(info.fileBytes) })}</span>
                </div>
                <div class="group-row">
                  <div class="row-label path-label">
                    {t('settings.storage.location')}
                    <small class="path" data-tip={info.dataDir}>{info.dataDir}</small>
                  </div>
                  <button class="btn small raised" onclick={copyPath}>{t('settings.storage.copyPath')}</button>
                  {#if !info.envDir}
                    <button class="btn small raised" onclick={() => void chooseDataFolder()}>{t('settings.storage.change')}</button>
                  {/if}
                </div>
                {#if info.missingDir}
                  <div class="group-row">
                    <div class="row-label path-label">
                      {t('settings.storage.missing')}
                      <small class="path" data-tip={info.missingDir}>{t('settings.storage.missingHint', { path: info.missingDir })}</small>
                    </div>
                    <button class="btn small raised" onclick={() => void useDefaultDataFolder(true)}>{t('settings.storage.useThisFolder')}</button>
                  </div>
                {:else if info.chosenDir && !info.envDir}
                  <div class="group-row">
                    <div class="row-label path-label">
                      {t('settings.storage.ownFolder')}
                      <small class="path" data-tip={info.defaultDir}>{info.defaultDir}</small>
                    </div>
                    <button class="btn small raised" onclick={() => void useDefaultDataFolder()}>{t('settings.storage.useDefault')}</button>
                  </div>
                {/if}
                {#if info.cloud}
                  <div class="group-row">
                    <div class="row-label">
                      {t('settings.storage.cloud', { service: info.cloud })}
                      <small>{t('settings.storage.cloudHint')}</small>
                    </div>
                  </div>
                {/if}
                {#if backups}
                  <div class="group-row">
                    <div class="row-label path-label">
                      {t('settings.storage.backups')}
                      <small>{backups.backups.length ? t('settings.storage.backupLast', { date: backupDate(backups.backups[0]) }) : t('settings.storage.backupNone')}</small>
                      {#if backups.problem}
                        <small class="problem">{backups.problem === 'damaged' ? t('settings.storage.backupDamaged') : t('settings.storage.backupFailed')}</small>
                      {/if}
                    </div>
                    <button class="btn small raised" onclick={() => void api.backupReveal().catch(ui.error)}>{t('settings.storage.openBackups')}</button>
                    <button class="btn small raised" disabled={!backups.backups.length} aria-expanded={choosingBackup} onclick={() => (choosingBackup = !choosingBackup)}
                      >{t('settings.storage.restore')}</button
                    >
                  </div>
                  {#if choosingBackup}
                    {#each backups.backups as backup (backup.name)}
                      <div class="group-row backup">
                        <div class="row-label path-label">{backupDate(backup)}</div>
                        <span class="value">{formatBytes(backup.bytes)}</span>
                        <button class="btn small raised" aria-label={t('settings.storage.restoreFrom', { date: backupDate(backup) })} onclick={() => void restoreBackup(backup)}
                          >{t('settings.storage.restoreThis')}</button
                        >
                      </div>
                    {/each}
                  {/if}
                {/if}
                <div class="group-row">
                  <div class="row-label">
                    {t('settings.storage.export')}
                    <small>{t('settings.storage.exportHint')}</small>
                  </div>
                  <button class="btn small raised" onclick={() => void exportWorkspace()}>{t('settings.storage.exportButton')}</button>
                </div>
                <div class="group-row">
                  <div class="row-label">
                    {t('settings.storage.import')}
                    <small>{t('settings.storage.importHint')}</small>
                  </div>
                  <button class="btn small raised" onclick={importNotes}>{t('settings.storage.importButton')}</button>
                </div>
              {:else}
                <div class="group-row"><div class="row-label"><small>{t('common.loading')}</small></div></div>
              {/if}
            </div>
            <p class="group-note">{t('settings.storage.noteBackups')}</p>
          {/if}
        </div>
      {/key}
    </div>
  </div>
</Modal>

<style>
  /* Two panels, as tall as a window: the pane changes, the sheet's size doesn't. */
  .settings {
    display: flex;
    min-height: 0;
    height: 640px;
  }

  /* The list of panes, in the sidebar's colours. Each pane has a small tile
     for its icon, the way System Settings does, but in black and white: the
     chosen pane's tile turns to ink, so the eye finds it without any colour.
     The account sits above a rule, and the version rests at the foot. */
  .side {
    flex: none;
    display: flex;
    flex-direction: column;
    width: 240px;
    background: var(--bg-sidebar);
    box-shadow: inset -1px 0 0 var(--separator);
  }
  .list {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 10px;
    overflow-y: auto;
  }
  .row {
    position: relative;
    flex: none;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 34px;
    padding: 0 8px 0 6px;
    border-radius: var(--r-sm);
    font-size: var(--fs-body-ui);
    color: var(--text-sidebar);
    text-align: left;
    transition: background-color var(--dur-fast) var(--ease);
  }
  .row:hover {
    background: var(--fill);
  }
  .row:active,
  .row.on {
    background: var(--fill-2);
  }
  .row.on {
    color: var(--text);
    font-weight: var(--fw-550);
  }
  .row:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 1.5px var(--focus);
  }
  /* The tile: a small raised icon tile, with corners of its own (it sits
     6px in from the row's, too far for concentric corners). */
  .lead {
    flex: none;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: var(--r-xs);
    background: var(--raised);
    box-shadow:
      0 0 0 0.5px var(--hairline),
      var(--shadow-sm);
    color: var(--text-2);
    /* The whites of the assistant's eyes are the tile's colour. */
    --face-ground: var(--raised);
    transition:
      background-color var(--dur) var(--ease),
      color var(--dur) var(--ease);
  }
  .row.on .lead {
    background: var(--text);
    box-shadow: none;
    color: var(--bg);
    --face-ground: var(--text);
  }
  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .row > .label {
    flex: 1;
  }
  /* Between the groups, air; under the account, a rule as well. */
  .row.gap {
    margin-top: 10px;
  }
  .row.rule {
    margin-top: 17px;
  }
  .row.rule::before {
    content: '';
    position: absolute;
    left: 6px;
    right: 6px;
    top: -10px;
    height: 1px;
    background: var(--separator-strong);
    opacity: 0.6;
  }

  /* The account first: a taller row with its picture, level with the pane's title. */
  .me {
    height: 52px;
    gap: 10px;
    padding: 0 8px;
  }
  .who {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .who .label {
    font-weight: var(--fw-600);
    color: var(--text);
  }
  .who small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-footnote);
    font-weight: var(--fw-400);
    color: var(--text-3);
  }
  .no-avatar {
    flex: none;
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    --corner-shape: round;
    background: var(--fill-2);
    color: var(--text-2);
  }
  .foot {
    flex: none;
    margin: 0;
    padding: 10px 18px 14px;
    font-size: var(--fs-caption);
    color: var(--text-3);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* The chosen pane: its title (and tools) over its rows. */
  .detail {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .modal-body > .group:first-child {
    margin-top: 8px;
  }

  /* A narrow window keeps the list as icons alone, so the pane is never
     narrower than the old one-column sheet. The labels stay for screen
     readers (and as tooltips), just out of sight. */
  @media (max-width: 840px) {
    .side {
      width: 56px;
    }
    .list {
      padding: 10px 8px;
    }
    .row {
      justify-content: center;
      padding: 0;
    }
    .me {
      height: 40px;
    }
    .no-avatar {
      width: 28px;
      height: 28px;
    }
    .foot {
      display: none;
    }
    .row > .label,
    .who {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }

  /* Colour themes: a tiny window drawn in each theme's colours. */
  .palettes {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 8px;
  }
  .palette {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 4px;
    border-radius: var(--r-md);
    color: var(--text-2);
    transition: color var(--dur) var(--ease);
  }
  .palette:hover,
  .palette.on {
    color: var(--text);
  }
  /* Concentric: the tile's radius less its 4px padding. */
  .mini {
    position: relative;
    display: flex;
    width: 100%;
    aspect-ratio: 4 / 3;
    border-radius: max(0px, calc(var(--r-md) - 4px));
    background: var(--bg);
    box-shadow: 0 0 0 1px var(--hairline);
    overflow: hidden;
    transition: box-shadow var(--dur) var(--ease);
  }
  .palette.on .mini {
    box-shadow:
      0 0 0 2px var(--bg-grouped),
      0 0 0 4px var(--accent);
  }
  .mini-side {
    display: flex;
    flex-direction: column;
    gap: 4px;
    width: 30%;
    padding: 8px 4px;
    background: var(--side);
  }
  .mini-page {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 6px;
  }
  .mini i,
  .mini b {
    display: block;
    height: 3px;
    border-radius: 2px;
    background: var(--ink);
    opacity: 0.22;
  }
  .mini b {
    width: 60%;
    height: 5px;
    opacity: 0.85;
  }
  .mini i.short {
    width: 50%;
  }
  .pname {
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
  }
  /* The custom tile shows a little wheel in its corner. */
  .mini-wheel {
    position: absolute;
    right: 4px;
    bottom: 4px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    --corner-shape: round;
    background: conic-gradient(
      oklch(0.75 0.15 0),
      oklch(0.75 0.15 90),
      oklch(0.75 0.15 180),
      oklch(0.75 0.15 270),
      oklch(0.75 0.15 360)
    );
    box-shadow: 0 0 0 1.5px var(--bg);
  }

  /* Colour wheel rows */
  .picker {
    display: flex;
    align-items: center;
    gap: 24px;
    padding: 8px 0 4px;
  }
  .picker-side {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .picker-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .picker-text strong {
    font-size: var(--fs-body-ui);
    font-weight: var(--fw-600);
  }
  .picker-text span {
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-2);
  }
  .slider {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .slider > span {
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-2);
  }
  .ideas {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .idea {
    gap: 6px;
    height: var(--h-xs);
    padding: 0 10px 0 8px;
    font-size: var(--fs-footnote);
    background: var(--raised);
    box-shadow: 0 0 0 0.5px var(--hairline);
  }
  .idea .dot {
    --dot: var(--c);
  }
  /* The preview drops under the field when there's no room beside it. */
  .hex-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
  }
  .language {
    flex: none;
    gap: 8px;
    max-width: 240px;
  }
  .language-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .language :global(svg) {
    flex: none;
    color: var(--text-3);
  }
  .field.hex {
    flex: none;
    width: 128px;
    font-family: var(--font-mono);
    font-size: var(--fs-ui);
  }
  .swatch-dot {
    flex: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    --corner-shape: round;
    box-shadow: inset 0 0 0 0.5px rgba(0, 0, 0, 0.2);
  }
  .accent-preview {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .pv-btn {
    display: inline-grid;
    place-items: center;
    height: var(--h-sm);
    padding: 0 12px;
    border-radius: var(--r-sm);
    background: var(--accent);
    color: var(--on-accent);
    font-size: var(--fs-ui);
    font-weight: var(--fw-600);
  }
  .pv-check {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    --corner-shape: round;
    background: var(--accent) var(--check) center / 72% no-repeat;
  }
  .pv-sel {
    padding: 1px 3px;
    border-radius: 3px;
    background: var(--selection);
    font-size: var(--fs-ui);
  }

  /* Zoom: minus, the level (click for 100%), plus, on one track like a segmented control. */
  .stepper {
    display: flex;
    flex: none;
    /* The buttons fill the track less --inset-2 on every side, as in Segmented. */
    height: var(--h-md);
    padding: var(--inset-2);
    border-radius: var(--r-sm);
    background: var(--fill-2);
  }
  .stepper button {
    display: inline-grid;
    place-items: center;
    width: 32px;
    border-radius: var(--r-segment);
    color: var(--text-2);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .stepper button:hover:not(:disabled) {
    background: var(--knob);
    color: var(--text);
    box-shadow:
      0 0 0 0.5px var(--hairline),
      var(--shadow-sm);
  }
  .stepper button:disabled {
    color: var(--text-4);
  }
  .stepper .level {
    width: 56px;
    font-size: var(--fs-ui);
    font-weight: var(--fw-500);
    font-variant-numeric: tabular-nums;
  }
  .stepper .level:disabled {
    color: var(--text);
  }

  /* Font picker */
  .fonts {
    display: flex;
    gap: 8px;
    flex: none;
  }
  .font {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    width: 64px;
    height: 56px;
    border-radius: var(--r-sm);
    background: var(--raised);
    box-shadow: 0 0 0 1px var(--hairline);
    color: var(--text-2);
    transition:
      box-shadow var(--dur) var(--ease),
      color var(--dur) var(--ease);
  }
  .font:hover {
    color: var(--text);
  }
  .font.on {
    color: var(--text);
    box-shadow: 0 0 0 2px var(--accent);
  }
  .ag {
    font-size: 21px;
    line-height: 1.15;
  }
  .font[data-font='sans'] .ag {
    font-family: var(--font-sans);
    font-weight: var(--fw-500);
  }
  .font[data-font='serif'] .ag {
    font-family: var(--font-serif);
  }
  .font[data-font='mono'] .ag {
    font-family: var(--font-mono);
    font-size: 18px;
  }
  .fname {
    font-size: var(--fs-caption);
    font-weight: var(--fw-500);
  }

  /* Courses */
  .course {
    justify-content: flex-start;
    gap: 12px;
    min-height: 48px;
  }
  .course-color {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: var(--r-xs);
    transition: background-color var(--dur-fast) var(--ease);
  }
  .course-color:hover {
    background: var(--fill-2);
  }
  .course-color .dot {
    width: 12px;
    height: 12px;
  }
  .course-name {
    flex: 1;
  }
  .course-actions {
    display: flex;
    gap: 2px;
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease);
  }
  .course:hover .course-actions,
  .course-actions:focus-within {
    opacity: 1;
  }
  .course + :global(.course)::before {
    left: 52px;
  }

  /* A button beside a long explanation keeps its own width: the words wrap, the button doesn't squeeze. */
  .group-row > .btn {
    flex: none;
    white-space: nowrap;
  }
  .account-row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  /* Storage */
  .stats {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0;
    padding: 14px 16px;
  }
  .stat {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .stat + .stat {
    padding-left: 16px;
    box-shadow: inset 1px 0 0 var(--hairline);
  }
  .stat strong {
    font-size: 17px;
    font-weight: var(--fw-600);
    letter-spacing: -0.012em;
    font-variant-numeric: tabular-nums;
  }
  .stat span {
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  .value {
    font-size: var(--fs-ui);
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
  }
  .path-label {
    flex: 1;
  }
  .row-label small.problem {
    color: var(--danger);
  }
  /* One backup in the list under the Backups row: a date, not a setting's name. */
  .backup .row-label {
    font-weight: var(--fw-400);
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
  }
  .path {
    font-family: var(--font-mono);
    font-size: 12px !important;
    color: var(--text-2) !important;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    user-select: text;
  }

  /* The estimate's meter runs the row's whole width. */
  .allowance .row-label {
    flex: 1;
  }
  .meter {
    align-self: stretch;
    height: 4px;
    margin-top: 10px;
    border-radius: var(--r-full);
    --corner-shape: round;
    background: var(--fill-2);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    border-radius: var(--r-full);
    --corner-shape: round;
    background: var(--text);
    transition: width var(--dur) var(--ease);
  }
  .pro-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-top: 12px;
    padding: 14px 16px;
    border: 1px solid var(--hairline);
    border-radius: var(--r-md);
    background: var(--bg-grouped);
  }
  .pro-card-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    font-size: var(--fs-ui);
  }
  .pro-card-text strong {
    font-weight: var(--fw-650);
    color: var(--text);
  }
  .pro-card-text .price {
    color: var(--text);
  }
  .pro-card-text .benefit {
    font-size: var(--fs-footnote);
    color: var(--text-2);
  }
  .pro-card .go {
    flex: none;
    border-radius: var(--r-full);
    --corner-shape: round;
  }
  .name-field {
    width: 220px;
  }
</style>
