<script lang="ts">
  /** The closed iPhone's Study tab: decks to review, or what's due. The dock's + adds to the one showing. */
  import { onDestroy } from 'svelte';
  import Icon from './Icon.svelte';
  import PageIcon from './PageIcon.svelte';
  import PhoneAssignments from './PhoneAssignments.svelte';
  import PhoneQuickAdd from './PhoneQuickAdd.svelte';
  import EmptyState from '../ui/EmptyState.svelte';
  import Segmented from '../ui/Segmented.svelte';
  import { cards, type Deck } from '../cards.svelte';
  import { STARTERS } from '../editor/starters';
  import { phone } from '../phone.svelte';
  import { Progressive } from '../progressive.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';

  /** The hub's third tab, Courses, is the desktop's and an opened Duo's. */
  const tab = $derived(store.studyTab === 'cards' ? 'cards' : 'assignments');
  const TABS: { value: 'cards' | 'assignments'; label: string }[] = [
    { value: 'cards', label: t('common.views.flashcards') },
    { value: 'assignments', label: t('common.views.assignments') },
  ];

  $effect(() => void cards.load());
  // Unfolding the phone takes this screen away: its sheet doesn't come back with it.
  onDestroy(() => (phone.adding = false));

  const lazy = new Progressive(40);
  const shown = $derived(cards.decks.slice(0, lazy.limit));
  const name = (d: Deck) => store.byId.get(d.pageId)?.title || t('common.untitled');

  /** What's due; or, with nothing due, every card again. */
  const study = (d: Deck) => void cards.study([d.pageId], name(d), { all: !(d.due + d.fresh) });

  function startDeck() {
    const deck = STARTERS.find((s) => s.key === 'cards')!;
    void store.create(null, { title: deck.title(''), icon: deck.icon, content: deck.content() });
  }

  function menu(e: MouseEvent, d: Deck) {
    ui.openMenuAt(
      e.currentTarget as Element,
      [
        { label: t('library.flashcards.studyAll'), icon: 'repeat', action: () => void cards.study([d.pageId], name(d), { all: true }) },
        { label: t('library.flashcards.openPage'), icon: 'page', action: () => store.open(d.pageId) },
        { separator: true },
        { label: t('library.flashcards.resetProgress'), icon: 'restore', danger: true, action: () => void cards.reset(d.pageId) },
      ],
      { alignRight: true },
    );
  }
</script>

<div class="phone-study">
  <Segmented options={TABS} value={tab} onchange={(v) => store.openStudy(v)} label={t('common.views.studyHub')} fill />

  {#if tab === 'assignments'}
    <div class="under"><PhoneAssignments /></div>
  {:else if cards.loaded && !cards.total}
    <EmptyState icon="cards" title={t('library.flashcards.empty')} text={t('library.flashcards.emptyText')}>
      <button class="btn primary" onclick={startDeck}><Icon name="plus" size={15} stroke={2.2} /> {t('library.flashcards.startDeck')}</button>
    </EmptyState>
  {:else if cards.total}
    {#if cards.dueCount}
      <button class="all" onclick={() => void cards.study(null, t('library.flashcards.allDecks'))}>{t('library.flashcards.study', { count: cards.dueCount })}</button>
    {/if}
    <h2 class="phone-heading">{t('library.flashcards.decks')}</h2>
    <div class="phone-card">
      {#each shown as d (d.pageId)}
        {@const icon = store.byId.get(d.pageId)?.icon}
        <div class="deck">
          <button class="main" onclick={() => study(d)}>
            <span class="icon">{#if icon}<PageIcon {icon} />{:else}<Icon name="layers" size={16} stroke={1.75} />{/if}</span>
            <span class="text">
              <span class="title">{name(d)}</span>
              <span class="meta">
                {t('library.flashcards.cardCount', { count: d.count })}{#if d.due}{' · '}<b>{t('library.flashcards.due', { count: d.due })}</b>{/if}{#if d.fresh}{' · '}{t('library.flashcards.new', { count: d.fresh })}{/if}
              </span>
            </span>
          </button>
          <button class="more" onclick={(e) => menu(e, d)} aria-label={t('common.actions.more')}><Icon name="more" size={17} stroke={2} /></button>
        </div>
      {/each}
    </div>
    {#if shown.length < cards.decks.length}<div {@attach lazy.more}></div>{/if}
  {/if}

  {#if phone.adding && tab === 'cards' && cards.loaded}<PhoneQuickAdd kind="card" onclose={() => (phone.adding = false)} />{/if}
</div>

<style>
  .phone-study {
    padding: 5px 16px 8px;
  }
  .under {
    margin-top: 4px;
  }
  .all {
    width: 100%;
    height: 44px;
    margin-top: 14px;
    border-radius: 12px;
    background: var(--text);
    color: var(--bg);
    font-size: 15px;
    font-weight: 600;
  }
  .all:active {
    opacity: 0.7;
  }
  .deck {
    position: relative;
    display: flex;
    align-items: center;
  }
  .deck + .deck::before {
    content: '';
    position: absolute;
    top: 0;
    left: 44px;
    right: 0;
    height: 1px;
    background: var(--row-line);
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 54px;
    padding: 9px 0 9px 16px;
    text-align: left;
  }
  .main:active {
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
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .title,
  .meta {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    font-size: 14.5px;
    line-height: 19px;
    font-weight: 500;
    letter-spacing: -0.008em;
  }
  .meta {
    font-size: 12px;
    line-height: 15px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  .meta b {
    font-weight: 600;
    color: var(--text);
  }
  .more {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    color: var(--text-3);
  }
</style>
