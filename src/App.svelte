<script lang="ts">
  import { paneSize } from './lib/pane-size';
  import { scrollMemory } from './lib/scroll-memory';
  import SplitDrop from './lib/components/SplitDrop.svelte';
  import Logo from './lib/components/Logo.svelte';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
  import { onMount, type Component } from 'svelte';
  import { warnIfFolderMissing } from './lib/data-folder';
  import { backupNotices, warnDamaged } from './lib/backups';
  import { t } from './lib/i18n';
  import { tabs } from './lib/tabs.svelte';
  import { moveActiveTab } from './lib/tab-drag.svelte';
  import { api } from './lib/api';
  import { cssToRgb } from './lib/color-math';
  import { sidebarSlide } from './lib/motion';
  import { shortcuts, toAccelerator, type ShortcutId } from './lib/shortcuts.svelte';
  import { prefs } from './lib/prefs.svelte';
  import { store } from './lib/store.svelte';
  import { planner } from './lib/planner.svelte';
  import { library } from './lib/library.svelte';
  import { tags } from './lib/tags.svelte';
  import './lib/reminders.svelte';
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { ui } from './lib/ui.svelte';
  import type { Page } from './lib/types';
  import Sidebar from './lib/components/Sidebar.svelte';
  import TitleBar from './lib/components/TitleBar.svelte';
  import MobileChrome from './lib/components/MobileChrome.svelte';
  import MobileHome from './lib/components/MobileHome.svelte';
  import MobileKeyboard from './lib/components/MobileKeyboard.svelte';
  import PhoneCalendar from './lib/components/PhoneCalendar.svelte';
  import PhoneSearch from './lib/components/PhoneSearch.svelte';
  import PhoneStudy from './lib/components/PhoneStudy.svelte';
  import PhoneTabBar from './lib/components/PhoneTabBar.svelte';
  import { phone } from './lib/phone.svelte';
  import { isPhone } from './lib/platform';
  import TabStrip, { type StripTab } from './lib/components/TabStrip.svelte';
  import PaneNav from './lib/components/PaneNav.svelte';
  import PageView from './lib/components/PageView.svelte';
  import SearchPalette from './lib/components/SearchPalette.svelte';
  import SettingsModal from './lib/components/SettingsModal.svelte';
  import ShortcutsHelp from './lib/components/ShortcutsHelp.svelte';
  import Welcome from './lib/components/Welcome.svelte';
  import SyncWelcome from './lib/ui/SyncWelcome.svelte';
  import ImportIntro from './lib/ui/ImportIntro.svelte';
  import { initSync } from './lib/sync/entry.svelte';
  import SplitPane from './lib/components/SplitPane.svelte';
  import { split } from './lib/split.svelte';
  import { zoomIn, zoomOut, zoomReset } from './lib/zoom.svelte';
  import { changeLook } from './lib/look-transition';
  import TrashModal from './lib/components/TrashModal.svelte';
  import Menu from './lib/components/Menu.svelte';
  import IconPicker from './lib/components/IconPicker.svelte';
  import ConfirmDialog from './lib/components/ConfirmDialog.svelte';
  import LiveSheet from './lib/components/LiveSheet.svelte';
  import InviteSheet from './lib/components/InviteSheet.svelte';
  import AccountSheet from './lib/components/AccountSheet.svelte';
  import { account } from './lib/account.svelte';
  import { formsWeb } from './lib/forms-web.svelte';
  import { friends } from './lib/friends.svelte';
  import { cowork } from './lib/cowork.svelte';
  import Toasts from './lib/components/Toasts.svelte';
  import Icon from './lib/components/Icon.svelte';
  import Tooltip from './lib/components/Tooltip.svelte';
  import FilePicker from './lib/components/FilePicker.svelte';
  import TagPicker from './lib/components/TagPicker.svelte';
  import HomeView from './lib/views/HomeView.svelte';
  import TagView from './lib/views/TagView.svelte';
  import CourseView from './lib/views/CourseView.svelte';
  import CaptureSheet from './lib/sheets/CaptureSheet.svelte';
  import StudyHub from './lib/views/StudyHub.svelte';
  import PlanView from './lib/views/PlanView.svelte';
  import CalendarView from './lib/views/CalendarView.svelte';
  import FilesView from './lib/views/FilesView.svelte';
  import AssignmentSheet from './lib/sheets/AssignmentSheet.svelte';
  import EventSheet from './lib/sheets/EventSheet.svelte';
  import FilePreview from './lib/sheets/FilePreview.svelte';
  import ImportSheet from './lib/sheets/ImportSheet.svelte';
  import StudySheet from './lib/sheets/StudySheet.svelte';
  import FriendsView from './lib/views/FriendsView.svelte';
  import { assistantAvailable } from './lib/assistant/flag';
  import { cards } from './lib/cards.svelte';
  import { databases } from './lib/databases.svelte';
  import DatabaseView from './lib/db/DatabaseView.svelte';
  import { canvasLoader } from './lib/canvas/lazy.svelte';
  import { canvasAvailable } from './lib/canvas-flag';
  import FormulaEditor from './lib/db/FormulaEditor.svelte';
  import NewDatabaseSheet from './lib/db/NewDatabaseSheet.svelte';

  const win = getCurrentWindow();
  const webviewWin = getCurrentWebviewWindow();

  // The assistant's panel is loaded the first time it is shown: none of it is in the start-up bundle.
  let winWidth = $state(window.innerWidth);
  $effect(() => {
    document.documentElement.classList.toggle('phone', isPhone);
    document.documentElement.classList.toggle('phone-wide', phone.wide);
    document.documentElement.classList.toggle('phone-compact', phone.compact);
  });
  // An iPhone Duo unfolds with its sidebar open; it can be hidden again from there.
  $effect(() => {
    if (phone.wide) prefs.sidebarOpen = true;
  });
  // While its own page is showing there is one conversation on screen, so the panel stays away (the setting is left as it is).
  const assistantShown = $derived(assistantAvailable() && prefs.assistantShown && prefs.assistantOpen && store.view !== 'assistant');
  /** A narrow window gives the panel the page's place on top, not beside it. */
  const assistantOverlay = $derived(winWidth < 900);
  let AssistantPanel = $state.raw<Component | null>(null);
  $effect(() => {
    if (!assistantShown || AssistantPanel) return;
    void import('./lib/assistant/AssistantPanel.svelte').then((m) => (AssistantPanel = m.default)).catch(ui.error);
  });
  // The sheet before paying for Pro, too.
  let ProSheet = $state.raw<Component | null>(null);
  $effect(() => {
    if (!ui.proSheet || ProSheet) return;
    void import('./lib/assistant/ui/ProSheet.svelte').then((m) => (ProSheet = m.default)).catch(ui.error);
  });
  // The sheet that puts a page on the web is read the first time it opens.
  let ShareWebSheet = $state.raw<Component<{ pageId: string }> | null>(null);
  $effect(() => {
    if (!ui.shareWebSheet || ShareWebSheet) return;
    void import('./lib/sheets/ShareWebSheet.svelte').then((m) => (ShareWebSheet = m.default)).catch(ui.error);
  });

  // The sheet that puts a form on the web, the same way.
  let ShareFormSheet = $state.raw<Component<{ dbId: string; viewId: string }> | null>(null);
  $effect(() => {
    if (!ui.shareFormSheet || ShareFormSheet) return;
    void import('./lib/sheets/ShareFormSheet.svelte').then((m) => (ShareFormSheet = m.default)).catch(ui.error);
  });

  // The sheet that brings notes in from another app is read the first time it opens.
  let ImportNotesSheet = $state.raw<Component | null>(null);
  $effect(() => {
    if (ui.importNotes === false || ImportNotesSheet) return;
    void import('./lib/sheets/ImportNotesSheet.svelte').then((m) => (ImportNotesSheet = m.default)).catch(ui.error);
  });
  // Its page the same way: loaded the first time it is shown.
  let AssistantView = $state.raw<Component | null>(null);
  $effect(() => {
    if (store.view !== 'assistant' || AssistantView) return;
    void import('./lib/views/AssistantView.svelte').then((m) => (AssistantView = m.default)).catch(ui.error);
  });
  // A canvas page the same way (lib/canvas).
  $effect(() => {
    if (store.view === 'page' && store.current?.kind === 'canvas') canvasLoader.load();
  });

  let page = $state<Page | null>(null);
  let words = $state(0);
  let scroller = $state<HTMLDivElement>();
  let scrolled = $state(false);

  // Match the native window (border, shadow, resize backdrop) to the theme so
  // nothing flashes white while resizing in dark mode.
  $effect(() => {
    const dark = prefs.resolvedTheme === 'dark';
    void prefs.palette;
    void prefs.customTheme.hue;
    void prefs.customTheme.tint;
    void win.setTheme(dark ? 'dark' : 'light').catch(() => {});
    // Read the theme's background once the new attributes are applied (the
    // body's resolved colour, which works for hex and oklch() themes alike).
    requestAnimationFrame(() => {
      // Falls back to the default theme's page (#1c1c1e dark, #f5f5f7 light).
      const rgb = cssToRgb(getComputedStyle(document.body).backgroundColor) ?? (dark ? [28 / 255, 28 / 255, 30 / 255] : [245 / 255, 245 / 255, 247 / 255]);
      const [r, g, b] = rgb.map((v) => Math.round(v * 255));
      void webviewWin.setBackgroundColor([r, g, b, 255]).catch(() => {});
    });
  });

  // The system-wide Quick Capture shortcut follows its setting and its keys.
  $effect(() => {
    const combo = shortcuts.combos('capture')[0];
    const on = prefs.globalCapture && !!combo;
    api.setCaptureShortcut(on, combo ? toAccelerator(combo) : '').catch((e) => {
      if (!on) return;
      ui.error(e);
      prefs.globalCapture = false;
    });
  });

  /** What each app-wide shortcut does (the calendar's own are in its view). */
  const ACTIONS: Partial<Record<ShortcutId, () => void>> = {
    search: () => (ui.searchOpen = !ui.searchOpen),
    newPage: () => void store.create(null),
    newCanvas: () => {
      if (canvasAvailable()) void store.create(null, { kind: 'canvas' });
    },
    capture: () => {
      if (!ui.capture) ui.capture = { text: '' };
    },
    sidebar: () => (prefs.sidebarOpen = !prefs.sidebarOpen),
    theme: () => changeLook(() => prefs.toggleTheme(), 'keyboard'),
    settings: () => (ui.settingsOpen = true),
    help: () => (ui.shortcutsHelp = !ui.shortcutsHelp),
    split: () => split.toggle(),
    back: () => store.back(),
    forward: () => store.forward(),
    newTab: () => tabs.newTab(),
    closeTab: () => tabs.close(tabs.activeId),
    nextTab: () => tabs.step(1),
    prevTab: () => tabs.step(-1),
    // The main pane's open tab (the side pane's one tab has nowhere to go).
    moveTabLeft: () => {
      if (!(showSplit && activePane === 'side')) moveActiveTab(-1);
    },
    moveTabRight: () => {
      if (!(showSplit && activePane === 'side')) moveActiveTab(1);
    },
    goHome: () => store.go('home'),
    goAssignments: () => store.openStudy('assignments'),
    goCalendar: () => store.go('calendar'),
    goFiles: () => store.go('files'),
    goCards: () => store.openStudy('cards'),
    goFriends: () => store.go('friends'),
    goPlan: () => store.go('plan'),
    zoomIn,
    zoomOut,
    zoomReset,
  };
  const ACTION_IDS = Object.keys(ACTIONS) as ShortcutId[];

  // Each view starts at the top (each of the Study Hub's tabs too).
  $effect(() => {
    void store.view;
    void store.courseId;
    void store.tag;
    void store.studyTab;
    void phone.tab;
    void phone.notesSegment;
    if (scroller) scroller.scrollTop = 0;
    scrolled = false;
  });

  // Split view: hidden while the window is too narrow for two pages.
  let panesWidth = $state(0);
  let resizing = $state(false);
  /** The side being worked in, marked so it's clear where typing goes. */
  let activePane = $state<'main' | 'side'>('main');
  /** The least width for two pages: an opened iPhone Duo (about 669pt) has room for them once its sidebar is hidden. */
  const splitMin = $derived(phone.wide ? 600 : 720);
  const showSplit = $derived(split.open && !phone.compact && panesWidth >= splitMin);
  // While a page is dragged over the page area, the layout shows what a drop
  // would do: the page slides aside to open a slot on the right.
  const previewing = $derived(!showSplit && !!split.preview);
  const makeRoom = $derived(!showSplit && split.preview === 'side' ? Math.round((panesWidth - 20) * split.ratio) + 20 : 0);

  // The main pane's tabs, as its strip shows them.
  const mainTabs = $derived<StripTab[]>(
    tabs.list.map((tab) => {
      const place = tabs.placeOf(tab);
      return { id: tab.id, ...tabs.label(place), live: !!tab.live, pageId: place.view === 'page' ? (place.id ?? undefined) : undefined };
    }),
  );

  // The window's buttons (TitleBar) sit over the top row at the right. The
  // rightmost strip keeps their width free, less whatever of it the
  // assistant's column (whose top is free) already covers, as it slides too.
  let chromeWidth = $state(0);
  let assistantWidth = $state(0);
  const reserve = $derived(Math.max(0, chromeWidth - (assistantOverlay ? 0 : assistantWidth)));
  /** However far its divider goes, the side pane keeps room for its tab and + beside the window's buttons. */
  const sideMin = $derived(reserve ? reserve + 120 : 0);
  function trackAssistantWidth(node: HTMLElement) {
    const observer = new ResizeObserver(() => (assistantWidth = node.offsetWidth));
    observer.observe(node);
    return {
      destroy() {
        observer.disconnect();
        assistantWidth = 0;
      },
    };
  }

  function startResize(e: PointerEvent) {
    const divider = e.currentTarget as HTMLElement;
    const box = divider.parentElement!.getBoundingClientRect();
    divider.setPointerCapture(e.pointerId);
    resizing = true;
    const move = (ev: PointerEvent) => (split.ratio = (box.right - ev.clientX) / box.width);
    const up = () => {
      resizing = false;
      divider.removeEventListener('pointermove', move);
      divider.removeEventListener('pointerup', up);
    };
    divider.addEventListener('pointermove', move);
    divider.addEventListener('pointerup', up);
  }

  /** The side pane slides in from the right edge. */
  function splitIn(node: HTMLElement) {
    const w = node.getBoundingClientRect().width;
    return { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260, css: (p: number) => `opacity:${p}; margin-right:${-(1 - p) * w * 0.35}px` };
  }
  function splitOut(_node: Element) {
    return { duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160, css: (p: number) => `opacity:${p}` };
  }

  /** Saves everything that's waiting to be written. */
  const flushAll = () => Promise.all([store.flush(), planner.flush(), databases.flush()]);

  // A new language (Settings) restarts the window once everything is saved:
  // the whole interface is then drawn in it from the start (lib/i18n).
  onMount(() => {
    const reload = async () => {
      window.dispatchEvent(new Event('td:flush'));
      await flushAll().catch(() => {});
      location.reload();
    };
    window.addEventListener('td:reload', reload);
    return () => window.removeEventListener('td:reload', reload);
  });

  // Only the kind: `store.current` is a new object on every edit (a title
  // keystroke, a save's new timestamp), which mustn't reload the page.
  const currentKind = $derived(store.current?.kind);
  // Sharing a page (or stopping) reloads it: its editor works differently.
  const currentRoom = $derived(store.current?.sharedRoom ?? null);

  /** Where each note was scrolled to, so it reopens there. */
  const place = scrollMemory(() => scroller);

  // Load the full page (with content) whenever the selection changes.
  $effect(() => {
    const id = store.currentId;
    void currentRoom;
    place.leave();
    // A database shows its rows, not a body; a canvas reads its own (CanvasView).
    if (!id || currentKind === 'database' || currentKind === 'canvas') {
      page = null;
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        // Make sure the page we're leaving (or returning to) is saved first.
        await store.flush();
        const full = await api.getPage(id);
        if (cancelled) return;
        page = full;
        // Back to where it was last read (the top, the first time).
        void place.show(id);
        scrolled = (scroller?.scrollTop ?? 0) > 2;
      } catch (e) {
        if (!cancelled) ui.error(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  /**
   * The website's "Open the Pro sheet" link: the Rust side keeps what was asked for (monthly or yearly), and says so;
   * the sheet opens for someone who can buy Pro, and the assistant's page of Settings for anyone else.
   */
  async function takeProLink() {
    const asked = await invoke<string | null>('take_pro_link').catch(() => null);
    if (asked !== 'monthly' && asked !== 'yearly') return;
    if (!assistantAvailable()) return;
    // Who is signed in is settled a moment after start-up; the plan is that account's.
    for (let i = 0; i < 50 && !account.ready; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    const billing = await import('./lib/assistant/plan.svelte');
    await billing.refreshPlan(true);
    ui.proCadence = asked === 'yearly' && billing.plan.yearly ? 'yearly' : 'monthly';
    if (billing.plan.on && !billing.plan.pro) billing.upgrade();
    else {
      ui.settingsSection = 'assistant';
      ui.settingsOpen = true;
    }
  }

  onMount(() => {
    let unlistenProLink: (() => void) | undefined;
    let unlistenClose: (() => void) | undefined;
    let unlistenCapture: (() => void) | undefined;
    let unlistenBackup: (() => void) | undefined;
    void (async () => {
      try {
        // Pages decide where to start, so the planner and files load alongside.
        await Promise.all([planner.load(), library.load(), tags.load(), databases.load(), store.load()]);
        tabs.init();
        void account.init();
        friends.init();
        cowork.init();
        initSync();
        formsWeb.start();
        void cards.load();
        void warnIfFolderMissing();
        void backupNotices();
      } catch (e) {
        ui.error(e);
      }
      // Show the window only once the first frame is painted (no white flash),
      // with a timer as a fallback in case frames are throttled while hidden.
      let shown = false;
      const show = () => {
        if (shown) return;
        shown = true;
        void win.show().then(() => win.setFocus());
      };
      requestAnimationFrame(() => requestAnimationFrame(show));
      setTimeout(show, 500);
      // Minimizing hides and suspends the webview; save everything first.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') void flushAll();
      });
      // Quick Capture from anywhere (the Rust side shows the window first).
      unlistenCapture = await listen('td-quick-capture', () => {
        if (!ui.capture) ui.capture = { text: '' };
      }).catch(() => undefined);
      // The database failed its check before a backup (backups.rs).
      unlistenBackup = await listen('td-backup-damaged', warnDamaged).catch(() => undefined);
      unlistenProLink = await listen('td-open-pro', () => void takeProLink()).catch(() => undefined);
      void takeProLink();
      unlistenClose = await win.onCloseRequested(async () => {
        window.dispatchEvent(new Event('td:flush'));
        await flushAll();
      });
    })();
    return () => {
      unlistenClose?.();
      unlistenCapture?.();
      unlistenBackup?.();
      unlistenProLink?.();
    };
  });

  function onKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented) return;
    // Zoom works everywhere, the welcome screen too: that's where someone
    // who needs bigger text first does.
    const z = shortcuts.match(e, ['zoomIn', 'zoomOut', 'zoomReset']);
    if (z) {
      e.preventDefault();
      ACTIONS[z]!();
      return;
    }
    // The welcome screen covers everything; the app's other shortcuts wait for it.
    if (!prefs.welcomed) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    // Shortcuts (Settings → Keyboard). Quick Capture's is also caught
    // system-wide when that's on; inside the app it always works.
    const action = shortcuts.match(e, ACTION_IDS);
    if (action) {
      e.preventDefault();
      ACTIONS[action]!();
    } else if (mod && key === 'z' && databaseUndo(e)) {
      e.preventDefault();
      if (e.shiftKey) void databases.redo();
      else void databases.undo();
    } else if (mod && key === 'y' && databaseUndo(e)) {
      e.preventDefault();
      void databases.redo();
    } else if (mod && key === 's') {
      // Everything autosaves; just flush now instead of "Save page as…".
      e.preventDefault();
      window.dispatchEvent(new Event('td:flush'));
      void flushAll();
    } else if (mod && !e.shiftKey && (key === 'o' || key === 'j')) {
      // Browser shortcuts (open file, downloads) that make no sense here.
      e.preventDefault();
    } else if (import.meta.env.PROD && (e.key === 'F5' || (mod && key === 'r'))) {
      // A reload would only interrupt typing; data is already saved.
      e.preventDefault();
    }
  }

  /** Ctrl+Z belongs to databases when focus is in one (not in a text box)
   * or nowhere in particular on a database page. */
  function databaseUndo(e: KeyboardEvent): boolean {
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]')) return false;
    if (ui.anyModalOpen) return false;
    return !!el.closest('.dbv') || (el === document.body && store.current?.kind === 'database');
  }

  // Mouse back/forward buttons.
  function onMouseUp(e: MouseEvent) {
    if (e.button === 3) {
      e.preventDefault();
      store.back();
    } else if (e.button === 4) {
      e.preventDefault();
      store.forward();
    }
  }

  // Files dropped where nothing else takes them go to the library, instead
  // of the webview navigating away to show the file.
  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  function onDragOver(e: DragEvent) {
    if (hasFiles(e) && !e.defaultPrevented) e.preventDefault();
  }
  async function onDrop(e: DragEvent) {
    if (!hasFiles(e) || e.defaultPrevented) return;
    e.preventDefault();
    const added = await library.add(Array.from(e.dataTransfer?.files ?? []));
    if (added.length) {
      ui.toast(t('app.filesAdded', { count: added.length, name: added[0].name }), {
        label: t('common.actions.show'),
        run: () => (added.length === 1 ? library.preview(added[0].id) : store.go('files')),
      });
    }
  }

  // Only editable areas get the native context menu (spelling, copy/paste).
  function onContextMenu(e: MouseEvent) {
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]')) return;
    e.preventDefault();
  }
</script>

<svelte:window bind:innerWidth={winWidth} onkeydown={onKeydown} onmouseup={onMouseUp} oncontextmenu={onContextMenu} ondragover={onDragOver} ondrop={onDrop} />

<div class="app" class:phone={isPhone} class:compact={phone.compact} class:tabbed={phone.compact && !phone.detail}>
  {#if !phone.compact && prefs.sidebarOpen}
    <div class="sidebar-slot" in:sidebarSlide={{ duration: 280 }} out:sidebarSlide={{ duration: 220 }}>
      <Sidebar />
    </div>
  {/if}
  {#if phone.compact}
    <MobileChrome {words} />
    {#if !phone.detail}<PhoneTabBar />{/if}
  {/if}
  {#if isPhone}<MobileKeyboard />{/if}
  <main class="main">
    <!-- The panes, each a column of its own: its tabs at the very top (in the
         title bar's row, so each page has its tabs right above it), then its
         page with its nav row at the top (in split view, a card). Beside them,
         under the top row (so the window's own buttons stay at its edge), the
         assistant. -->
    <div class="work">
    <div class="panes" class:split={showSplit || previewing} style:padding-right={makeRoom ? `${makeRoom}px` : null} bind:clientWidth={panesWidth}>
    <!-- Clicking or focusing a side marks it as the one in use (not an action). -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="main-pane" class:active={showSplit && activePane === 'main'} class:targeted={split.preview === 'main'} onfocusin={() => (activePane = 'main')} onpointerdown={() => (activePane = 'main')}>
    {#if !phone.compact}
    <TabStrip
      pane="main"
      tabs={mainTabs}
      activeId={tabs.activeId}
      label={t('shell.tabs.label')}
      closable={tabs.list.length > 1}
      closeLabel={t('shell.tabs.close')}
      closeKey={shortcuts.label('closeTab')}
      addLabel={t('shell.newTab')}
      addKey={shortcuts.label('newTab')}
      reserve={showSplit ? 0 : reserve}
      dim={showSplit && activePane !== 'main'}
      onactivate={(id) => tabs.activate(id)}
      onclose={(id) => tabs.close(id)}
      onadd={() => tabs.newTab()}
      onmove={(id, to) => {
        tabs.move(id, to);
        tabs.announceMove(id);
      }}
      status={tabs.announcement}
      lead={prefs.sidebarOpen ? undefined : sidebarToggle}
    />
    <PaneNav {words} {scrolled} />
    {/if}
    <div class="scroller" class:fill={store.view === 'assistant' || store.view === 'plan' || (store.view === 'page' && currentKind === 'canvas')} data-nav={store.navDirection} bind:this={scroller} use:paneSize onscroll={() => ((scrolled = (scroller?.scrollTop ?? 0) > 2), place.scrolled())}>
      {#if store.view === 'home'}
        {#if phone.compact}
          {#if phone.tab === 'search'}<PhoneSearch />{:else}<MobileHome />{/if}
        {:else if planner.loaded && library.loaded}<HomeView />{/if}
      {:else if store.view === 'tag' && store.tag}
        {#key store.tag}<TagView name={store.tag} />{/key}
      {:else if store.view === 'course' && store.courseId}
        {#if planner.loaded && library.loaded}
          {#key store.courseId}<CourseView id={store.courseId} />{/key}
        {/if}
      {:else if store.view === 'study'}
        {#if planner.loaded}{#if phone.compact}<PhoneStudy />{:else}<StudyHub tab={store.studyTab} />{/if}{/if}
      {:else if store.view === 'plan'}
        {#if planner.loaded}<PlanView />{/if}
      {:else if store.view === 'calendar'}
        {#if planner.loaded}{#if phone.compact}<PhoneCalendar />{:else}<CalendarView />{/if}{/if}
      {:else if store.view === 'files'}
        {#if library.loaded}<FilesView />{/if}
      {:else if store.view === 'friends'}
        <FriendsView />
      {:else if store.view === 'assistant'}
        {#if AssistantView}<AssistantView />{/if}
      {:else if store.view === 'page' && store.current?.kind === 'database'}
        {#if databases.loaded}
          {#key store.currentId}<DatabaseView id={store.current.id} />{/key}
        {/if}
      {:else if store.view === 'page' && store.current?.kind === 'canvas'}
        {#if canvasLoader.view}
          {@const CanvasView = canvasLoader.view}
          {#key store.currentId}<CanvasView page={store.current} />{/key}
        {/if}
      {:else if page && store.currentId === page.id}
        {#key `${page.id}:${page.sharedRoom ?? ''}:${cowork.isLive(page.id)}`}
          <PageView {page} onstats={(w) => (words = w)} />
        {/key}
      {:else if store.loaded && !store.currentId}
        <div class="empty">
          <Logo size={48} class="empty-logo" />
          <h2>{t('app.empty.title')}</h2>
          <p>{t('app.empty.body')}</p>
          <button class="btn primary" onclick={() => void store.create(null)}>
            <Icon name="plus" size={15} stroke={2.2} /> {t('app.empty.newPage')}
          </button>
        </div>
      {/if}
    </div>
    </div>
    {#if showSplit}
      <!-- A focusable separator is a resize control (arrow keys move it). -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="divider"
        class:dragging={resizing}
        role="separator"
        aria-orientation="vertical"
        aria-label={t('app.resizeSplit')}
        aria-valuenow={Math.round((1 - split.ratio) * 100)}
        tabindex="0"
        onpointerdown={startResize}
        ondblclick={() => (split.ratio = 0.5)}
        onkeydown={(e) => {
          if (e.key === 'ArrowLeft') split.ratio += 0.02;
          else if (e.key === 'ArrowRight') split.ratio -= 0.02;
        }}
      ><span class="grip"></span></div>
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="side" class:active={activePane === 'side'} class:targeted={split.preview === 'side'} onfocusin={() => (activePane = 'side')} onpointerdown={() => (activePane = 'side')} style:width="max({split.ratio * 100}%, {sideMin}px)" in:splitIn out:splitOut>
        <SplitPane current={activePane === 'side'} {reserve} />
      </div>
    {/if}
    <SplitDrop tiled={showSplit} narrow={panesWidth < splitMin} />
    </div>
    {#if assistantShown}
      <div class="assistant-slot" class:overlay={assistantOverlay} style:width="{prefs.assistantWidth}px" use:trackAssistantWidth in:sidebarSlide={{ duration: 280 }} out:sidebarSlide={{ duration: 220 }}>
        {#if AssistantPanel}<AssistantPanel />{/if}
      </div>
    {/if}
    </div>
    {#if !isPhone}<TitleBar bind:width={chromeWidth} />{/if}
  </main>
</div>

<!-- The sidebar's button, at the start of the main pane's tabs while the sidebar is hidden (after macOS's window buttons). -->
{#snippet sidebarToggle()}
  <div class="strip-lead">
    <button class="icon-btn" onclick={() => (prefs.sidebarOpen = true)} data-tip={t('shell.titleBar.showSidebar')} data-tip-key={shortcuts.label('sidebar')} aria-label={t('shell.titleBar.showSidebar')}>
      <Icon name="sidebar-left" />
    </button>
  </div>
{/snippet}

{#if !prefs.welcomed}<Welcome />{/if}
<SyncWelcome />
<ImportIntro />
{#if ui.searchOpen}<SearchPalette />{/if}
{#if ui.settingsOpen}<SettingsModal />{/if}
{#if ui.shortcutsHelp}<ShortcutsHelp />{/if}
{#if ui.trashOpen}<TrashModal />{/if}
{#if ui.menu}
  {#key ui.menu}<Menu menu={ui.menu} />{/key}
{/if}
{#if ui.iconPicker}
  {#key ui.iconPicker}<IconPicker picker={ui.iconPicker} />{/key}
{/if}
{#if ui.assignmentSheet}
  {#key ui.assignmentSheet}<AssignmentSheet sheet={ui.assignmentSheet} />{/key}
{/if}
{#if ui.eventSheet}
  {#key ui.eventSheet}<EventSheet sheet={ui.eventSheet} />{/key}
{/if}
{#if ui.filePreview}
  {#key ui.filePreview}<FilePreview id={ui.filePreview} />{/key}
{/if}
{#if ui.study}
  {#key ui.study}<StudySheet title={ui.study.title} deck={ui.study.cards} />{/key}
{/if}
{#if ui.liveSheet}<LiveSheet pageId={ui.liveSheet} />{/if}
{#if ui.inviteSheet}<InviteSheet pageId={ui.inviteSheet} />{/if}
{#if ui.accountSheet}<AccountSheet />{/if}
{#if ui.shareWebSheet && ShareWebSheet}<ShareWebSheet pageId={ui.shareWebSheet} />{/if}
{#if ui.shareFormSheet && ShareFormSheet}<ShareFormSheet dbId={ui.shareFormSheet.dbId} viewId={ui.shareFormSheet.viewId} />{/if}
{#if ui.proSheet && ProSheet}<ProSheet />{/if}
{#if ui.importNotes !== false && ImportNotesSheet}<ImportNotesSheet />{/if}
{#if ui.newDatabase}<NewDatabaseSheet parentId={ui.newDatabase.parentId} onCreated={ui.newDatabase.onCreated} />{/if}
{#if ui.formula}
  {@const f = ui.formula}
  {@const fp = databases.prop(f.dbId, f.propId)}
  {#if fp}<FormulaEditor dbId={f.dbId} prop={fp} onclose={() => (ui.formula = null)} />{/if}
{/if}
{#if ui.importSheet}
  {#key ui.importSheet}<ImportSheet name={ui.importSheet.name} items={ui.importSheet.items} />{/key}
{/if}
{#if ui.tagPicker}
  {#key ui.tagPicker}<TagPicker picker={ui.tagPicker} />{/key}
{/if}
{#if ui.capture}<CaptureSheet start={ui.capture.text} />{/if}
{#if ui.filePicker}
  {#key ui.filePicker}<FilePicker picker={ui.filePicker} />{/key}
{/if}
<!-- Keyed: one dialog asked for right after another (a question, then a code) is a new dialog, not the first one kept on screen. -->
{#if ui.confirmState}
  {#key ui.confirmState}<ConfirmDialog dialog={ui.confirmState} />{/key}
{/if}
<Toasts />
<Tooltip />

<style>
  .app {
    display: flex;
    height: 100vh;
    overflow: hidden;
  }
  /* An iPhone, inside its safe areas. Opened (a Duo), it's the desktop's own layout. */
  .app.phone {
    height: 100dvh;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
  }
  /* Closed, one screen at a time under its top bar (MobileChrome, which keeps
     clear of the status bar itself), down to the screen's foot. */
  .app.compact {
    flex-direction: column;
    padding-top: 0;
    padding-bottom: 0;
  }
  .app.compact .main {
    min-height: 0;
  }
  .app.compact .work::before {
    display: none;
  }
  .app.compact .scroller {
    padding-bottom: calc(env(safe-area-inset-bottom) + var(--keyboard-h, 0px));
    /* (A phone's scrollbar lies over the page, so it needs no room kept.) */
    scrollbar-gutter: auto;
  }
  /* Sheets opened from inside a screen (a new assignment, a table's row) lie over the dock. */
  .app.compact .main-pane {
    isolation: auto;
  }
  /* Over a tab, the last row scrolls clear of the floating dock, or of the keyboard over it. */
  .app.tabbed .scroller {
    padding-bottom: max(var(--ios-glass-scroll-pad), calc(var(--keyboard-h, 0px) + 16px));
  }
  /* A page or view arriving: it fades in and settles, rising for a new
     place, or drifting in from the side it came from on Back and Forward.
     "backwards" fill only: no transform lingers once it has arrived (which
     would misplace fixed-position menus inside it). */
  .scroller > :global(*) {
    animation: route-in 280ms var(--ease-out) backwards;
  }
  .scroller[data-nav='back'] > :global(*) {
    animation-name: route-back;
  }
  .scroller[data-nav='forward'] > :global(*) {
    animation-name: route-forward;
  }
  .scroller[data-nav='tab'] > :global(*) {
    animation: route-tab 160ms var(--ease-out) backwards;
  }
  @keyframes route-tab {
    from {
      opacity: 0;
    }
  }
  @keyframes route-in {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }
  @keyframes route-back {
    from {
      opacity: 0;
      transform: translateX(-12px);
    }
  }
  @keyframes route-forward {
    from {
      opacity: 0;
      transform: translateX(12px);
    }
  }
  /* (As specific as the rules above, which would otherwise win.) */
  @media (prefers-reduced-motion: reduce) {
    .scroller > :global(*),
    .scroller[data-nav] > :global(*) {
      animation: none;
    }
  }
  /* While sliding (only then), the slot clips the panel and the panel
     rides the edge; at rest the resize handle may reach past it. */
  .sidebar-slot {
    flex: none;
    display: flex;
    height: 100%;
  }
  .sidebar-slot > :global(.sidebar) {
    transform: translateX(var(--slide, 0px));
    opacity: var(--slide-fade, 1);
  }
  /* The assistant's column, on the right. It slides as the sidebar does (the
     slot's width, with the panel riding the edge); in a narrow window it lies
     over the page instead of squeezing it. */
  .assistant-slot {
    position: relative;
    z-index: 3;
    flex: none;
    display: flex;
    max-width: calc(100vw - 48px);
  }
  .assistant-slot > :global(.assistant) {
    transform: translateX(calc(var(--slide, 0px) * -1));
    opacity: var(--slide-fade, 1);
  }
  /* Its top is the top row's (the window's buttons are over it). */
  .assistant-slot {
    padding-top: var(--titlebar-h);
  }
  /* Over the page, it starts under the page's tabs and nav row (40px,
     NavRow.svelte), so the page's own buttons stay in reach. */
  .assistant-slot.overlay {
    position: absolute;
    top: calc(var(--titlebar-h) + 40px);
    right: 0;
    bottom: 0;
    padding-top: 0;
  }
  /* Over the page in a narrow window, the card is lifted off it. */
  .assistant-slot.overlay > :global(.assistant) {
    box-shadow:
      0 0 0 1px var(--hairline),
      0 16px 40px -12px rgb(0 0 0 / 0.32);
  }
  .main {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .work {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    background: var(--bg);
  }
  /* The top row, across the panes and the assistant's column: the tabs'
     recessed strip (app.css, --tab-strip-bg). No line along its foot: its
     colour alone sets it off from the pages. Each pane's tabs stand on it,
     and its active tab, in the page's colour, runs straight into its page. */
  .work::before {
    content: '';
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    height: var(--titlebar-h);
    background: var(--tab-strip-bg);
    pointer-events: none;
  }
  .panes {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    transition:
      padding 320ms cubic-bezier(0.22, 0.8, 0.24, 1),
      background-color var(--dur) var(--ease);
  }
  /* The main pane: its tabs, then its page (its nav row and its view) on its
     card (below). Its own stacking context, so the card stays behind it. */
  .main-pane {
    position: relative;
    isolation: isolate;
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .scroller {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    /* Room for the scrollbar is kept on both sides, so a page's left and
       right margins are the same whether or not it scrolls. */
    scrollbar-gutter: stable both-edges;
  }
  /* A view that fills the pane edge to edge (a canvas, the assistant's page) has nothing to scroll. */
  .scroller.fill {
    overflow: hidden;
    scrollbar-gutter: auto;
  }
  /* Split view: the side pane, the same rows as the main one. */
  .side {
    position: relative;
    isolation: isolate;
    flex: none;
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .side > :global(.pane) {
    flex: 1;
  }

  /* Each pane's page, under its tabs: one sheet with its nav row at the top.
     On a single page it is simply the page, edge to edge. */
  .main-pane::before,
  .side::before {
    content: '';
    position: absolute;
    inset: var(--titlebar-h) 0 0;
    z-index: -1;
    background: var(--bg);
    pointer-events: none;
    transition: border-radius var(--dur) var(--ease);
  }
  .main-pane,
  .side {
    transition: transform 260ms cubic-bezier(0.22, 0.8, 0.24, 1);
  }
  /* Split view, after tiling window managers: each side is a rounded card,
     and the gap between them is the divider. Each pane's tabs stand on the
     surface right above its card, and its active tab rises out of the card's
     top with no line between them. No line or shadow round the cards either:
     the surface's colour alone sets them off, as it does the tabs. The
     surface is the tabs' strip colour, carried on down around the cards
     (the sidebar's, as it once was, is too close to the page in light
     themes, 1.06:1, for a tab and its card to stand out from it). */
  .panes.split {
    padding: 0 10px 10px;
    background: var(--tab-strip-bg);
  }
  .panes.split .main-pane::before,
  .side::before {
    border-radius: var(--r-lg);
  }
  /* The page keeps inside the card's rounded foot. */
  .panes.split .scroller {
    border-radius: 0 0 var(--r-lg) var(--r-lg);
  }
  /* A pane's first tab starts where its card's rounded corner ends, so the
     corner runs straight into the tab's foot in one curve, with no notch.
     (Not after the sidebar's button, which keeps to the nav row's column.) */
  .panes.split :global(.strip:not(.has-lead)) {
    padding-left: var(--r-lg);
  }
  /* The pane a drop would replace eases back a little, its tabs with it. */
  .panes.split .main-pane.targeted,
  .side.targeted {
    transform: scale(0.985);
  }
  /* The gap between the cards is the divider: grab anywhere in it; a handle
     shows on hover. (Above the cards, the gap is the strip's.) */
  .divider {
    position: relative;
    flex: none;
    width: 10px;
    margin-top: var(--titlebar-h);
    cursor: col-resize;
    outline: none;
  }
  .grip {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 4px;
    height: 36px;
    border-radius: 2px;
    background: var(--hairline);
    transform: translate(-50%, -50%);
    transition:
      background-color var(--dur-fast) var(--ease),
      height var(--dur-fast) var(--ease);
    pointer-events: none;
  }
  .divider:hover .grip,
  .divider:focus-visible .grip,
  .divider.dragging .grip {
    height: 56px;
    background: var(--accent);
  }
  /* Sliding aside and easing back are motion too. */
  @media (prefers-reduced-motion: reduce) {
    .panes,
    .main-pane,
    .side {
      transition: none;
    }
  }
  /* The sidebar's button at the start of the main pane's tabs (centred on
     their line: TabStrip's .lead). Its icon is over the nav row's Back arrow:
     the strip's 4px and these 4px are the nav row's 8px, in split view too
     (where the strip keeps to 4px for it). On a Mac it comes after the
     corner macOS draws its window buttons in, 76px from the window's edge
     either way. After it, the gap the + has after the last tab: 2px, and
     the tabs' room for a foot. */
  .strip-lead {
    display: flex;
    align-items: center;
    padding: 0 2px 0 max(4px, var(--traffic-lights));
  }
  /* In split view the pane starts 10px in from the window's edge. */
  .panes.split .strip-lead {
    padding-left: max(4px, var(--traffic-lights) - 10px);
  }
  .empty {
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 0 32px 12vh;
    text-align: center;
  }
  .empty :global(.empty-logo) {
    margin-bottom: 20px;
  }
  .empty h2 {
    margin: 0 0 6px;
    font-size: 20px;
    font-weight: var(--fw-650);
    letter-spacing: -0.018em;
  }
  .empty p {
    margin: 0 0 22px;
    max-width: 300px;
    font-size: var(--fs-callout);
    line-height: 1.5;
    color: var(--text-2);
    text-wrap: balance;
  }
</style>
