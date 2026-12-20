<script lang="ts" module>
  type Scope = 'all' | 'notes' | 'cards' | 'assignments' | 'databases';
  /** What was searched last, so coming back from a result finds it again. */
  const kept: { query: string; scope: Scope } = { query: '', scope: 'all' };
</script>

<script lang="ts">
  /** The closed iPhone's Search tab: a field, what to search in, and a card of results for each kind. */
  import Icon from './Icon.svelte';
  import PageIcon from './PageIcon.svelte';
  import { api } from '../api';
  import { cards } from '../cards.svelte';
  import { clock } from '../clock.svelte';
  import { databases } from '../databases.svelte';
  import { shortDue } from '../dates';
  import { planner } from '../planner.svelte';
  import { store } from '../store.svelte';
  import { shortAgo } from '../time';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import type { Card, SearchHit } from '../types';

  interface Row {
    key: string;
    title: string;
    icon: string;
    emoji?: string;
    /** The line under the title: where it is, then what was found (a page's excerpt comes with its matches marked). */
    sub: string[];
    run: () => void;
  }

  const SCOPES: { value: Scope; label: string }[] = [
    { value: 'all', label: t('shell.phone.all') },
    { value: 'notes', label: t('shell.phone.notes') },
    { value: 'cards', label: t('common.views.flashcards') },
    { value: 'assignments', label: t('common.views.assignments') },
    { value: 'databases', label: t('shell.phone.databases') },
  ];
  /** How many results of each kind show while searching everything; choosing one kind shows more. */
  const EACH = 6;
  const MOST = 40;

  let input: HTMLInputElement;
  let query = $state(kept.query);
  let scope = $state<Scope>(kept.scope);
  let focused = $state(false);
  let hits = $state.raw<SearchHit[]>([]);
  const q = $derived(query.trim().toLowerCase());

  $effect(() => {
    kept.query = query;
    kept.scope = scope;
  });

  // The page search waits for a pause in typing, and an answer that was overtaken is dropped.
  let seq = 0;
  $effect(() => {
    const asked = query.trim();
    const mine = ++seq;
    const timer = setTimeout(
      async () => {
        try {
          const found = await api.search(asked, MOST);
          if (mine === seq) hits = found;
        } catch (e) {
          if (mine === seq) ui.error(e);
        }
      },
      asked ? 120 : 0,
    );
    return () => clearTimeout(timer);
  });

  // The cards' own words are read once something is typed (cards.svelte.ts keeps only counts).
  let written = $state.raw<Card[]>([]);
  let reading = false;
  $effect(() => {
    if (!q || reading) return;
    reading = true;
    api.listCards().then(
      (list) => (written = list),
      (e) => ui.error(e),
    );
  });

  const has = (text: string | undefined) => !!text && text.toLowerCase().includes(q);
  const named = (id: string | null | undefined) => (id ? (store.byId.get(id)?.title ?? '') : '');
  const courseName = (id: string | null) => (id ? (planner.courseById.get(id)?.name ?? '') : '');

  function noteRows(): Row[] {
    return hits.flatMap((h) => {
      const page = store.byId.get(h.id);
      // A database and its rows are in a list of their own, below.
      if (page && (page.kind === 'database' || store.isRow(page))) return [];
      const icon = store.defaultIcon(page);
      return [
        {
          key: `p:${h.id}`,
          title: h.title || t('common.untitled'),
          icon: icon === 'page-tree' ? 'folder' : icon,
          emoji: h.icon || undefined,
          sub: [named(page?.parentId), h.snippet || shortAgo(h.updatedAt)],
          run: () => store.open(h.id),
        },
      ];
    });
  }
  /** Nothing typed: the decks. A search looks through the cards themselves. */
  function cardRows(): Row[] {
    const decks = cards.decks
      .filter((d) => !q || (scope === 'cards' && has(named(d.pageId))))
      .map(
        (d): Row => ({
          key: `k:${d.pageId}`,
          title: named(d.pageId) || t('common.untitled'),
          icon: 'layers',
          sub: [t('library.flashcards.cardCount', { count: d.count })],
          run: () => store.open(d.pageId),
        }),
      );
    if (!q) return decks;
    const found = written.filter((c) => {
      const page = store.byId.get(c.pageId);
      return page && !page.deletedAt && (has(c.front) || has(c.back));
    });
    // (Numbered: a card pasted twice into a page can have its id twice.)
    return [...decks, ...found.map((c, i): Row => ({ key: `c:${c.pageId}:${c.id}:${i}`, title: c.front, icon: 'layers', sub: [named(c.pageId), c.back], run: () => store.open(c.pageId) }))];
  }
  function assignmentRows(): Row[] {
    return planner.live
      .filter((a) => (q ? has(a.title) || has(a.notes) || has(courseName(a.courseId)) : a.status !== 'done'))
      .map((a) => ({
        key: `a:${a.id}`,
        title: a.title || t('common.untitled'),
        icon: a.status === 'done' ? 'check-circle' : 'assignment',
        sub: [courseName(a.courseId), shortDue(a.dueDate, a.dueTime, clock.today)],
        run: () => planner.openAssignment(a.id),
      }));
  }
  function databaseRows(): Row[] {
    const lists = databases.list
      .filter((d) => has(d.title || t('common.untitledDatabase')) || !q)
      .map(
        (d): Row => ({
          key: `d:${d.id}`,
          title: d.title || t('common.untitledDatabase'),
          icon: 'database',
          emoji: d.icon || undefined,
          sub: [t('shell.rowCount', { count: databases.rowCount(d.id) })],
          run: () => store.open(d.id),
        }),
      );
    if (!q) return lists;
    // Rows whose title or page has it, then the ones where a value does.
    const rows = new Map<string, Row>();
    const add = (id: string, dbId: string, found: string) => {
      const page = store.byId.get(id);
      if (!page || rows.has(id)) return;
      rows.set(id, {
        key: `r:${id}`,
        title: page.title || t('common.untitled'),
        icon: 'database',
        emoji: page.icon || undefined,
        sub: [named(dbId) || t('common.untitledDatabase'), found],
        run: () => store.open(id),
      });
    };
    for (const h of hits) {
      const page = store.byId.get(h.id);
      if (page?.parentId && store.isRow(page)) add(h.id, page.parentId, h.snippet || statusOf(h.id));
    }
    for (const { row, text } of databases.findRows(query.trim(), 12)) add(row.id, row.dbId, text);
    return [...lists, ...rows.values()];
  }
  /** A row's status, for the line under its title. */
  function statusOf(id: string): string {
    const row = databases.rows[id];
    const prop = row && databases.props(row.dbId).find((p) => p.type === 'status');
    return row && prop ? databases.text(row, prop) : '';
  }

  /** Nothing typed: All shows the last pages only, and the others list what they have. */
  const groups = $derived.by(() => {
    const lists: { id: Scope; label: string; rows: () => Row[] }[] = [
      { id: 'notes', label: q ? t('shell.phone.notes') : t('shell.phone.recents'), rows: noteRows },
      { id: 'cards', label: t('common.views.flashcards'), rows: cardRows },
      { id: 'assignments', label: t('common.views.assignments'), rows: assignmentRows },
      { id: 'databases', label: t('shell.phone.databases'), rows: databaseRows },
    ];
    return lists
      .filter((l) => (scope === 'all' ? !!q || l.id === 'notes' : l.id === scope))
      .map((l) => {
        const rows = l.rows();
        return { id: l.id, label: l.label, count: rows.length, rows: rows.slice(0, scope === 'all' && q ? EACH : MOST) };
      })
      .filter((l) => l.count);
  });

  interface Part {
    text: string;
    hit: boolean;
  }
  /** The plain and matching runs of text whose matches are marked, as the page search marks them, with control characters. */
  function marked(text: string): Part[] {
    return text.split('\u0001').flatMap((piece) => {
      const end = piece.indexOf('\u0002');
      if (end < 0) return piece ? [{ text: piece, hit: false }] : [];
      return [
        { text: piece.slice(0, end), hit: true },
        { text: piece.slice(end + 1), hit: false },
      ];
    });
  }
  /** Finds what was typed, whole or any word of it. */
  const pattern = $derived.by(() => {
    if (!q) return null;
    const words = [q, ...q.split(/\s+/)].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    return new RegExp(`(${words.join('|')})`, 'gi');
  });
  function parts(text: string): Part[] {
    if (text.includes('\u0001') || !pattern) return marked(text);
    return marked(text.replace(pattern, '\u0001$1\u0002'));
  }

  function cancel() {
    query = '';
    input.blur();
  }
</script>

{#snippet runs(text: string)}{#each parts(text) as p}{#if p.hit}<mark>{p.text}</mark>{:else}{p.text}{/if}{/each}{/snippet}

<div class="phone-search">
  <div class="top">
    <div class="line">
      <label class="field-box">
        <Icon name="search" size={15} stroke={2} />
        <input
          bind:this={input}
          bind:value={query}
          type="text"
          inputmode="search"
          enterkeyhint="search"
          placeholder={t('onboarding.search.placeholder')}
          aria-label={t('shell.phone.search')}
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          onfocus={() => (focused = true)}
          onblur={() => (focused = false)}
          onkeydown={(e) => e.key === 'Enter' && input.blur()}
        />
        {#if query}
          <button type="button" class="clear" onmousedown={(e) => e.preventDefault()} onclick={() => (query = '')} aria-label={t('shell.phone.clearSearch')}
            ><span><Icon name="x" size={10} stroke={3} /></span></button
          >
        {/if}
      </label>
      {#if focused || query}
        <button type="button" class="cancel" onmousedown={(e) => e.preventDefault()} onclick={cancel}>{t('common.actions.cancel')}</button>
      {/if}
    </div>
    <div class="phone-pills" role="radiogroup" aria-label={t('shell.phone.searchScope')}>
      {#each SCOPES as s (s.value)}
        <button type="button" class="phone-pill" role="radio" aria-checked={scope === s.value} class:on={scope === s.value} onclick={() => (scope = s.value)}>{s.label}</button>
      {/each}
    </div>
  </div>

  {#each groups as g (g.id)}
    <h2 class="phone-heading">{q || g.id !== 'notes' ? `${g.label} · ${fmt.number(g.count)}` : g.label}</h2>
    <div class="phone-card">
      {#each g.rows as row (row.key)}
        <button type="button" class="hit" onclick={row.run}>
          <span class="icon">{#if row.emoji}<PageIcon icon={row.emoji} />{:else}<Icon name={row.icon} size={16} stroke={1.75} />{/if}</span>
          <span class="text">
            <span class="title">{@render runs(row.title)}</span>
            <span class="sub">{@render runs(row.sub.filter(Boolean).join(' · '))}</span>
          </span>
          <Icon name="chevron-right" size={14} stroke={2} />
        </button>
      {/each}
    </div>
  {:else}
    {#if q}<p class="none">{t('onboarding.search.nothingMatches', { query: query.trim() })}</p>{/if}
  {/each}
</div>

<style>
  .phone-search {
    padding: 0 16px 8px;
  }
  .top {
    position: sticky;
    top: 0;
    z-index: 2;
    margin: 0 -16px;
    padding: 5px 16px 8px;
    background: var(--bg);
  }
  .line {
    display: flex;
    align-items: center;
  }
  .field-box {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 7px;
    height: 36px;
    padding-left: 11px;
    border-radius: 10px;
    background: var(--seg-track);
    color: var(--text-3);
  }
  /* 16px or more: iOS zooms the page into a field with smaller text. */
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: none;
    outline: none;
    background: transparent;
    font-size: 16px;
    color: var(--text);
  }
  input::placeholder {
    color: var(--text-3);
  }
  .clear {
    flex: none;
    display: grid;
    place-items: center;
    width: 38px;
    height: 44px;
  }
  .clear span {
    display: grid;
    place-items: center;
    width: 17px;
    height: 17px;
    border-radius: 50%;
    background: var(--glyph);
    color: var(--seg-track);
  }
  .cancel {
    flex: none;
    height: 44px;
    margin: -4px -8px -4px 0;
    padding: 0 8px 0 10px;
    font-size: 15px;
    color: var(--text-2);
  }
  .cancel:active {
    opacity: 0.5;
  }
  .top + h2 {
    margin-top: 8px;
  }
  .hit {
    position: relative;
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 54px;
    padding: 9px 12px 9px 16px;
    text-align: left;
    color: var(--text-4);
  }
  .hit + .hit::before {
    content: '';
    position: absolute;
    top: 0;
    left: 44px;
    right: 0;
    height: 1px;
    background: var(--row-line);
  }
  .hit:active {
    background: var(--fill);
  }
  .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 16px;
    font-size: 15px;
    line-height: 1;
    color: var(--glyph);
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .title,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-size: 14.5px;
    line-height: 19px;
    font-weight: 500;
    letter-spacing: -0.008em;
    color: var(--text);
  }
  .sub {
    min-height: 15px;
    font-size: 12px;
    line-height: 15px;
    color: var(--text-3);
  }
  mark {
    padding: 1px 2px;
    border-radius: 3px;
    background: var(--fill-3);
    color: inherit;
  }
  .none {
    margin: 48px 0;
    text-align: center;
    color: var(--text-3);
  }
</style>
