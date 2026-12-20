/** UI preferences, persisted in localStorage (they are per-device anyway). */

import { ACCENTS, PALETTES, type Accent, type Palette } from './colors';
import type { ShortcutId } from './shortcuts.svelte';
import { oklchHex, parseHex, textOn } from './color-math';

/** A colour theme made on the wheel: a hue and how strongly it tints. */
export interface CustomTheme {
  /** 0–360 (OKLCH hue). */
  hue: number;
  /** 0 (neutral gray) to 1 (strongly tinted). */
  tint: number;
}

/** An accent made on the wheel (OKLCH: lightness 0–1, chroma 0–0.37). */
export interface CustomAccent {
  hue: number;
  chroma: number;
  lightness: number;
}

export type Theme = 'system' | 'light' | 'dark';
export type Font = 'sans' | 'serif' | 'mono';
/** How big page text is drawn (app.css: --page-fs). */
export type TextSize = 'small' | 'default' | 'large' | 'xlarge';
/** 0 = Sunday, 1 = Monday. */
export type WeekStart = 0 | 1;
export type CalendarMode = 'month' | 'week';
export type FilesLayout = 'grid' | 'list';
export type AssignmentScope = 'upcoming' | 'all' | 'done';
/** When to be reminded of a due date: the evening before or that morning. */
export type RemindAssignments = 'off' | 'evening' | 'morning';
/** Minutes before a timed event (0 = off). */
export type RemindEvents = 0 | 5 | 10 | 15 | 30;

/**
 * The lists under the sidebar's places, one at a time behind a switcher
 * (Sidebar.svelte), in its order. Canvases only in builds that have them.
 */
export const SIDEBAR_LISTS = ['favorites', 'databases', 'canvases'] as const;
export type SidebarList = (typeof SIDEBAR_LISTS)[number];

/** What a closed iPhone's Notes tab lists (MobileHome.svelte). */
export type NotesSegment = 'pages' | 'databases';

/** A tab as remembered between runs: where it is, and the live session it's in. */
export interface SavedTab {
  id: string;
  view: string;
  target: string | null;
  live: string | null;
}

interface Stored {
  theme: Theme;
  palette: Palette;
  accent: Accent;
  font: Font;
  textSize: TextSize;
  spellcheck: boolean;
  sidebarOpen: boolean;
  sidebarWidth: number;
  expanded: Record<string, boolean>;
  sections: Record<string, boolean>;
  /** Sidebar items turned off (see SIDEBAR_ITEMS): true = hidden. */
  sidebarHidden: Record<string, boolean>;
  lastPageId: string | null;
  /** Last place the user was ("page", "study", "calendar", "files"). */
  lastView: string;
  /** The Study Hub's tab last shown: "assignments", "cards" or "courses". */
  studyTab: string;
  /** The Plan board last shown (null: the first one). */
  planBoard: string | null;
  /** Plan hides its Done columns' cards. */
  planHideDone: boolean;
  /** The list the sidebar's switcher shows: Favorites, Databases or Canvases. */
  sidebarList: SidebarList;
  /** The iPhone's Notes tab: its pages or its databases, whichever was last shown. */
  notesSegment: NotesSegment;
  weekStart: WeekStart;
  calendarMode: CalendarMode;
  filesLayout: FilesLayout;
  assignmentScope: AssignmentScope;
  /** Study cards in a random order. */
  studyShuffle: boolean;
  /** Study answer first: show the back, recall the front. */
  studyReverse: boolean;
  /** System-wide Quick Capture shortcut (Ctrl+Shift+Space). */
  globalCapture: boolean;
  /** The page captured notes and to-dos go to. */
  inboxId: string | null;
  /** The "Get set up" card on Home was closed. */
  setupHidden: boolean;
  /** The assistant was turned on. It asks first: what it reads leaves this computer. */
  assistantOn: boolean;
  /** The assistant's entries (title bar, sidebar, panel) are showing. Off hides them; the search palette still opens it. */
  assistantShown: boolean;
  /** What the person calls their assistant (empty: its own name). */
  assistantName: string;
  /** Its panel is showing, and how wide. */
  assistantOpen: boolean;
  assistantWidth: number;
  /** Pages kept from the assistant, with everything inside them. */
  assistantHidden: Record<string, boolean>;
  /** Notes shared live with a friend may be read too (they hold the friend's writing). */
  assistantShared: boolean;
  /** The sponsor goal line on Home was closed: the id of the goal it showed (a new goal shows it again). */
  goalHidden: string;
  /** Who closed the pop-up about the free sync storage (an account id, or `guest`). Any entry means this install has seen it: it shows once. */
  syncWelcomed: Record<string, boolean>;
  /** What Home calls you ("Good morning, Sam"); empty for no name. */
  name: string;
  /** The welcome screen has been gone through (or this install predates it). */
  welcomed: boolean;
  /**
   * The one-time note about importing from Obsidian and Notion has been
   * handled: closed, used, or never needed (the welcome screen offers import
   * itself). Missing in saved preferences: someone who used the app before
   * it existed, who sees it once.
   */
  importIntroduced: boolean;
  /** Split view: whether the side pane is open, what it shows, and its share of the width. */
  splitOpen: boolean;
  splitPageId: string | null;
  splitRatio: number;
  remindAssignments: RemindAssignments;
  remindEvents: RemindEvents;
  /** The user's own shortcuts; null turns one off. Missing: the default. */
  shortcuts: Partial<Record<ShortcutId, string | null>>;
  customTheme: CustomTheme;
  customAccent: CustomAccent;
  /** The view last shown for each database. */
  dbViews: Record<string, string>;
  /** How big the whole app is drawn (1 = 100%), see zoom.svelte.ts. */
  zoom: number;
  /** Databases opened lately, newest first: their rows are read soon after start-up. */
  recentDbs: string[];
  /** Open tabs: each one's place (and live session), oldest first. */
  tabs: SavedTab[];
  activeTab: string | null;
  /** Your page for each live-session invite (or accepted request) until it goes live. */
  coworkPages: Record<string, string>;
}

/** Monday in most of the world, Sunday where the locale says so. */
function localeWeekStart(): WeekStart {
  type WeekInfo = { firstDay: number };
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => WeekInfo; weekInfo?: WeekInfo };
    const firstDay = (locale.getWeekInfo?.() ?? locale.weekInfo)?.firstDay;
    if (firstDay) return firstDay === 7 ? 0 : 1;
  } catch {
    /* no week info in this engine: fall through */
  }
  return navigator.language === 'en-US' ? 0 : 1;
}

const KEY = 'thoughtdesk.prefs.v1';

/** Views that became tabs of the Study Hub (docs/sidebar-tidy.md), and the tab each one is now. */
const STUDY_VIEWS = new Map([
  ['assignments', 'assignments'],
  ['cards', 'cards'],
  ['courses', 'courses'],
]);
const STUDY_TABS = new Set(STUDY_VIEWS.values());

/**
 * Saved before the Study Hub, when Assignments and Flashcards were views of
 * their own and the Galaxy still existed: their tabs and last place open the
 * hub on the matching tab now, and the Galaxy's are let go. The hub is hidden
 * from the sidebar only if both Assignments and Flashcards were. Quiet, and
 * nothing here can stop the app from starting.
 */
function retireOldViews(stored: Stored) {
  stored.tabs = stored.tabs.flatMap((tab) => {
    if (!tab || typeof tab !== 'object' || tab.view === 'galaxy') return [];
    const study = STUDY_VIEWS.get(tab.view);
    return [study ? { ...tab, view: 'study', target: study } : tab];
  });
  if (stored.activeTab && !stored.tabs.some((tab) => tab.id === stored.activeTab)) stored.activeTab = null;
  const study = STUDY_VIEWS.get(stored.lastView);
  if (study) {
    stored.lastView = 'study';
    stored.studyTab = study;
  } else if (stored.lastView === 'galaxy') stored.lastView = 'home';
  if (!STUDY_TABS.has(stored.studyTab)) stored.studyTab = 'assignments';

  const hidden = stored.sidebarHidden;
  if (!('study' in hidden) && hidden.assignments && hidden.cards) hidden.study = true;
  for (const key of ['assignments', 'cards', 'courses', 'galaxy']) delete hidden[key];
  if (stored.sections && typeof stored.sections === 'object') delete stored.sections.courses;
  if (stored.shortcuts && typeof stored.shortcuts === 'object') delete (stored.shortcuts as Record<string, unknown>).goGalaxy;
  delete (stored as { galaxyOn?: boolean }).galaxyOn;
}

/**
 * Favorites, Databases and Canvases were sections, each folded on its own;
 * they are one switcher now. Saved before it: it starts on the first of them
 * that was left open, since a folded one was set aside (Favorites if all were
 * folded), and their folded states go. Quiet, like the migration above.
 */
function sectionsToSwitcher(stored: Stored, parsed: Record<string, unknown>) {
  if (!stored.sections || typeof stored.sections !== 'object' || Array.isArray(stored.sections)) stored.sections = {};
  const sections = stored.sections;
  if (!('sidebarList' in parsed)) stored.sidebarList = SIDEBAR_LISTS.find((list) => !sections[list]) ?? 'favorites';
  for (const list of SIDEBAR_LISTS) delete sections[list];
  if (!SIDEBAR_LISTS.includes(stored.sidebarList)) stored.sidebarList = 'favorites';
}

const defaults: Stored = {
  theme: 'system',
  palette: 'default',
  accent: 'graphite',
  font: 'sans',
  textSize: 'default',
  spellcheck: true,
  sidebarOpen: true,
  sidebarWidth: 260,
  expanded: {},
  sidebarHidden: {},
  sections: {},
  lastPageId: null,
  lastView: 'home',
  studyTab: 'assignments',
  planBoard: null,
  planHideDone: false,
  sidebarList: 'favorites',
  notesSegment: 'pages',
  weekStart: localeWeekStart(),
  calendarMode: 'month',
  filesLayout: 'grid',
  assignmentScope: 'upcoming',
  studyShuffle: false,
  studyReverse: false,
  globalCapture: true,
  inboxId: null,
  setupHidden: false,
  assistantOn: false,
  assistantShown: true,
  assistantName: '',
  assistantOpen: false,
  assistantWidth: 380,
  assistantHidden: {},
  assistantShared: false,
  goalHidden: '',
  syncWelcomed: {},
  name: '',
  welcomed: false,
  importIntroduced: false,
  splitOpen: false,
  splitPageId: null,
  splitRatio: 0.5,
  remindAssignments: 'evening',
  remindEvents: 10,
  shortcuts: {},
  customTheme: { hue: 250, tint: 0.5 },
  customAccent: { hue: 265, chroma: 0.2, lightness: 0.58 },
  dbViews: {},
  recentDbs: [],
  tabs: [],
  activeTab: null,
  coworkPages: {},
  zoom: 1,
};

function read(): Stored {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const stored = { ...defaults, ...parsed } as Stored;
      // Someone who used the app before the welcome screen existed doesn't get it now.
      if (!('welcomed' in parsed)) stored.welcomed = true;
      // Saved before import from other apps existed: the note about it shows once (only once welcomed, see ImportIntro).
      if (typeof stored.importIntroduced !== 'boolean') stored.importIntroduced = false;
      if (!ACCENTS.some((a) => a.key === stored.accent) && stored.accent !== 'custom') stored.accent = 'graphite';
      if (!PALETTES.some((p) => p.key === stored.palette) && stored.palette !== 'custom') stored.palette = 'default';
      if (!Array.isArray(stored.recentDbs)) stored.recentDbs = [];
      if (!Array.isArray(stored.tabs)) stored.tabs = [];
      if (!stored.syncWelcomed || typeof stored.syncWelcomed !== 'object') stored.syncWelcomed = {};
      if (!stored.coworkPages || typeof stored.coworkPages !== 'object') stored.coworkPages = {};
      if (!stored.sidebarHidden || typeof stored.sidebarHidden !== 'object') stored.sidebarHidden = {};
      if (!stored.assistantHidden || typeof stored.assistantHidden !== 'object') stored.assistantHidden = {};
      if (typeof stored.assistantName !== 'string') stored.assistantName = '';
      if (typeof stored.assistantWidth !== 'number' || !(stored.assistantWidth >= 280 && stored.assistantWidth <= 720)) stored.assistantWidth = 380;
      // "Small text" was a switch before there were sizes.
      if (!('textSize' in parsed)) stored.textSize = parsed.smallText ? 'small' : 'default';
      if (!['small', 'default', 'large', 'xlarge'].includes(stored.textSize)) stored.textSize = 'default';
      delete (stored as { smallText?: boolean }).smallText;
      // A "Show Canvas" switch existed in canvas test builds; the build flag alone decides now.
      delete (stored as { canvasOn?: boolean }).canvasOn;
      if (typeof stored.zoom !== 'number' || !(stored.zoom >= 0.5 && stored.zoom <= 3)) stored.zoom = 1;
      if (typeof stored.planBoard !== 'string') stored.planBoard = null;
      if (typeof stored.planHideDone !== 'boolean') stored.planHideDone = false;
      if (stored.notesSegment !== 'databases') stored.notesSegment = 'pages';
      // On its own: should it ever fail, only it is skipped, not every other preference.
      try {
        retireOldViews(stored);
      } catch {
        stored.studyTab = 'assignments';
      }
      try {
        sectionsToSwitcher(stored, parsed);
      } catch {
        stored.sidebarList = 'favorites';
      }
      return stored;
    }
  } catch {
    /* corrupt or unavailable storage: fall back to defaults */
  }
  return { ...defaults };
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

class Prefs {
  #initial = read();
  theme = $state<Theme>(this.#initial.theme);
  palette = $state<Palette>(this.#initial.palette);
  accent = $state<Accent>(this.#initial.accent);
  font = $state<Font>(this.#initial.font);
  textSize = $state<TextSize>(this.#initial.textSize);
  spellcheck = $state(this.#initial.spellcheck);
  sidebarOpen = $state(this.#initial.sidebarOpen);
  sidebarWidth = $state(this.#initial.sidebarWidth);
  expanded = $state<Record<string, boolean>>(this.#initial.expanded);
  dbViews = $state<Record<string, string>>(this.#initial.dbViews);
  recentDbs = $state<string[]>(this.#initial.recentDbs);
  tabs = $state.raw<SavedTab[]>(this.#initial.tabs);
  activeTab = $state<string | null>(this.#initial.activeTab);
  coworkPages = $state.raw<Record<string, string>>(this.#initial.coworkPages);
  zoom = $state(this.#initial.zoom);
  sections = $state<Record<string, boolean>>(this.#initial.sections);
  sidebarHidden = $state<Record<string, boolean>>(this.#initial.sidebarHidden);
  lastPageId = $state<string | null>(this.#initial.lastPageId);
  lastView = $state(this.#initial.lastView);
  studyTab = $state(this.#initial.studyTab);
  planBoard = $state<string | null>(this.#initial.planBoard);
  planHideDone = $state(this.#initial.planHideDone);
  sidebarList = $state<SidebarList>(this.#initial.sidebarList);
  notesSegment = $state<NotesSegment>(this.#initial.notesSegment);
  weekStart = $state<WeekStart>(this.#initial.weekStart);
  calendarMode = $state<CalendarMode>(this.#initial.calendarMode);
  filesLayout = $state<FilesLayout>(this.#initial.filesLayout);
  assignmentScope = $state<AssignmentScope>(this.#initial.assignmentScope);
  studyShuffle = $state(this.#initial.studyShuffle);
  studyReverse = $state(this.#initial.studyReverse);
  globalCapture = $state(this.#initial.globalCapture);
  inboxId = $state<string | null>(this.#initial.inboxId);
  setupHidden = $state(this.#initial.setupHidden);
  assistantOn = $state(this.#initial.assistantOn);
  assistantShown = $state(this.#initial.assistantShown);
  assistantName = $state(this.#initial.assistantName);
  assistantOpen = $state(this.#initial.assistantOpen);
  assistantWidth = $state(this.#initial.assistantWidth);
  assistantHidden = $state<Record<string, boolean>>(this.#initial.assistantHidden);
  assistantShared = $state(this.#initial.assistantShared);
  goalHidden = $state(this.#initial.goalHidden);
  syncWelcomed = $state.raw<Record<string, boolean>>(this.#initial.syncWelcomed);
  name = $state(this.#initial.name);
  welcomed = $state(this.#initial.welcomed);
  importIntroduced = $state(this.#initial.importIntroduced);
  splitOpen = $state(this.#initial.splitOpen);
  splitPageId = $state<string | null>(this.#initial.splitPageId);
  splitRatio = $state(this.#initial.splitRatio);
  remindAssignments = $state<RemindAssignments>(this.#initial.remindAssignments);
  remindEvents = $state<RemindEvents>(this.#initial.remindEvents);
  shortcuts = $state<Partial<Record<ShortcutId, string | null>>>(this.#initial.shortcuts);
  customTheme = $state<CustomTheme>(this.#initial.customTheme);
  customAccent = $state<CustomAccent>(this.#initial.customAccent);

  systemDark = $state(darkQuery.matches);
  resolvedTheme = $derived<'light' | 'dark'>(
    this.theme === 'system' ? (this.systemDark ? 'dark' : 'light') : this.theme,
  );

  toggleTheme() {
    this.theme = this.resolvedTheme === 'dark' ? 'light' : 'dark';
  }

  /**
   * Turns the sidebar's switcher to a list, so what was just starred or made
   * shows there. Not to one hidden from the sidebar: the choice is kept as it was.
   */
  revealList(list: SidebarList) {
    if (!this.sidebarHidden[list]) this.sidebarList = list;
  }

  snapshot(): Stored {
    return {
      theme: this.theme,
      palette: this.palette,
      accent: this.accent,
      font: this.font,
      textSize: this.textSize,
      spellcheck: this.spellcheck,
      sidebarOpen: this.sidebarOpen,
      sidebarWidth: this.sidebarWidth,
      expanded: $state.snapshot(this.expanded),
      sections: $state.snapshot(this.sections),
      sidebarHidden: $state.snapshot(this.sidebarHidden),
      lastPageId: this.lastPageId,
      lastView: this.lastView,
      studyTab: this.studyTab,
      planBoard: this.planBoard,
      planHideDone: this.planHideDone,
      sidebarList: this.sidebarList,
      notesSegment: this.notesSegment,
      weekStart: this.weekStart,
      calendarMode: this.calendarMode,
      filesLayout: this.filesLayout,
      assignmentScope: this.assignmentScope,
      studyShuffle: this.studyShuffle,
      studyReverse: this.studyReverse,
      globalCapture: this.globalCapture,
      inboxId: this.inboxId,
      setupHidden: this.setupHidden,
      assistantOn: this.assistantOn,
      assistantShown: this.assistantShown,
      assistantName: this.assistantName,
      assistantOpen: this.assistantOpen,
      assistantWidth: this.assistantWidth,
      assistantHidden: $state.snapshot(this.assistantHidden),
      assistantShared: this.assistantShared,
      goalHidden: this.goalHidden,
      syncWelcomed: this.syncWelcomed,
      name: this.name,
      welcomed: this.welcomed,
      importIntroduced: this.importIntroduced,
      splitOpen: this.splitOpen,
      splitPageId: this.splitPageId,
      splitRatio: this.splitRatio,
      remindAssignments: this.remindAssignments,
      remindEvents: this.remindEvents,
      shortcuts: $state.snapshot(this.shortcuts),
      customTheme: $state.snapshot(this.customTheme),
      customAccent: $state.snapshot(this.customAccent),
      dbViews: $state.snapshot(this.dbViews),
      recentDbs: $state.snapshot(this.recentDbs),
      tabs: this.tabs,
      activeTab: this.activeTab,
      coworkPages: this.coworkPages,
      zoom: this.zoom,
    };
  }
}

export const prefs = new Prefs();

darkQuery.addEventListener('change', (e) => (prefs.systemDark = e.matches));

let saveTimer: ReturnType<typeof setTimeout> | undefined;

$effect.root(() => {
  // Apply theme and typography to the document.
  $effect(() => {
    const root = document.documentElement;
    root.dataset.theme = prefs.resolvedTheme;
    root.dataset.accent = prefs.accent;
    root.dataset.palette = prefs.palette;
    root.dataset.font = prefs.font;
    root.dataset.textSize = prefs.textSize;
    root.style.colorScheme = prefs.resolvedTheme;
  });
  // A theme made on the colour wheel: its hue and tint feed app.css.
  $effect(() => {
    const style = document.documentElement.style;
    if (prefs.palette === 'custom') {
      style.setProperty('--th', prefs.customTheme.hue.toFixed(1));
      style.setProperty('--tc', prefs.customTheme.tint.toFixed(3));
    } else {
      style.removeProperty('--th');
      style.removeProperty('--tc');
    }
  });
  // An accent made on the colour wheel, with marks that stay legible on it.
  $effect(() => {
    const style = document.documentElement.style;
    if (prefs.accent === 'custom') {
      const { hue, chroma, lightness } = prefs.customAccent;
      const hex = oklchHex(lightness, chroma, hue);
      const light = textOn(parseHex(hex)!) === 'light';
      style.setProperty('--accent', hex);
      style.setProperty('--on-accent', light ? '#ffffff' : '#1d1d1f');
      style.setProperty('--check', light ? 'var(--check-white)' : 'var(--check-black)');
    } else {
      for (const p of ['--accent', '--on-accent', '--check']) style.removeProperty(p);
    }
  });
  // Persist (debounced) whenever anything changes.
  $effect(() => {
    const data = prefs.snapshot();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => save(data), 250);
  });
});

function save(data: ReturnType<Prefs['snapshot']>) {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* storage full or unavailable: preferences just won't persist */
  }
}

/** Writes a change still waiting out the debounce, so closing, minimizing or
 *  reloading right after changing a setting doesn't lose it. */
function saveNow() {
  if (saveTimer !== undefined) save(prefs.snapshot());
}
window.addEventListener('td:flush', saveNow);
window.addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveNow();
});
