/**
 * The iPhone's own navigation state: how wide the screen is (a closed phone or
 * an opened Duo), and which of the tab bar's four tabs is showing. Pages and
 * views stay in the store, so folding or unfolding keeps the place.
 */

import { isPhone, phoneWide } from './platform';
import { prefs, type NotesSegment } from './prefs.svelte';
import { store } from './store.svelte';
import type { DbView } from './types';
import type { MenuItem } from './ui.svelte';

export type PhoneTab = 'notes' | 'study' | 'calendar' | 'search';

class Phone {
  width = $state(window.innerWidth);
  /** How much of the screen's foot the software keyboard covers, in px (also --keyboard-h). */
  keyboard = $state(0);
  /** The Study tab's Quick Add is open: the dock's + opens it, and the list showing puts its sheet up. */
  adding = $state(false);
  /**
   * What a database showing full screen (DatabaseView) puts in the top bar
   * (MobileChrome): its + (none where a view has no rows to add), and its own
   * part of the … menu, whose panels open from the button given.
   */
  database = $state.raw<{ add: (() => void) | null; items: (anchor: Element) => MenuItem[] } | null>(null);
  /** The tab last shown: where a pushed page was opened from. */
  #last = $state<PhoneTab>('notes');

  /** An opened Duo: the desktop's own layout. */
  wide = $derived(phoneWide(this.width));
  /** A closed phone: one screen at a time, over the tab bar. */
  compact = $derived(isPhone && !phoneWide(this.width));

  /** Notes and Search are the phone's own lists, shown over the store's Home. */
  tab = $derived.by<PhoneTab>(() => {
    if (store.view === 'study' || store.view === 'calendar') return store.view;
    if (store.view === 'home' && (this.#last === 'study' || this.#last === 'calendar')) return 'notes';
    return this.#last;
  });

  /** A screen pushed over a tab (a page, a database, a course): it has a Back button and no tab bar. */
  detail = $derived(this.compact && store.view !== 'home' && store.view !== 'study' && store.view !== 'calendar');

  constructor() {
    if (!isPhone) return;
    window.addEventListener('resize', () => (this.width = window.innerWidth));
    // The keyboard covers the page without resizing it; only the visual viewport shrinks.
    const view = window.visualViewport;
    const measure = () => {
      this.keyboard = view ? Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)) : 0;
      document.documentElement.style.setProperty('--keyboard-h', `${this.keyboard}px`);
    };
    view?.addEventListener('resize', measure);
    view?.addEventListener('scroll', measure);
    // Remembers the tab under a page opened from it, however the tab was reached.
    $effect.root(() => {
      $effect(() => {
        if (!this.detail) this.#last = this.tab;
      });
    });
  }

  /** The Notes tab's half: its pages or its databases. Kept, so Back from a database finds the databases again. */
  get notesSegment(): NotesSegment {
    return prefs.notesSegment;
  }
  set notesSegment(segment: NotesSegment) {
    prefs.notesSegment = segment;
  }

  /**
   * The view a database shows until one is chosen: its first. A closed phone's
   * bar is Table | Board, so there a database led by another layout (Reading
   * list's gallery) starts on its table instead, or its board.
   */
  firstView(views: DbView[]): DbView | undefined {
    const first = views[0];
    if (!this.compact || first?.type === 'table' || first?.type === 'board') return first;
    return views.find((v) => v.type === 'table') ?? views.find((v) => v.type === 'board') ?? first;
  }

  show(tab: PhoneTab) {
    this.#last = tab;
    store.go(tab === 'study' || tab === 'calendar' ? tab : 'home');
  }

  /** Back from a pushed screen: the place before it, or its tab when there is none. */
  back() {
    if (store.canGoBack) return store.back();
    // The app started on it: a database belongs to the databases, whatever was listed last.
    if (store.current?.kind === 'database' && this.tab === 'notes') this.notesSegment = 'databases';
    this.show(this.tab);
  }
}

export const phone = new Phone();
