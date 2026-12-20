<script lang="ts">
  /**
   * Something new on the closed iPhone's Study tab, in a sheet over the
   * keyboard: an assignment (its name, when it's due and its course) or a
   * flashcard (its two sides and the deck it goes in).
   */
  import { onMount, untrack } from 'svelte';
  import Modal from './Modal.svelte';
  import { cards } from '../cards.svelte';
  import { clock } from '../clock.svelte';
  import { cowork } from '../cowork.svelte';
  import { addDays, startOfWeek } from '../dates';
  import { planner } from '../planner.svelte';
  import { store } from '../store.svelte';
  import { t } from '../i18n';

  let { kind, courseId = null, onclose }: { kind: 'assignment' | 'card'; courseId?: string | null; onclose: () => void } = $props();

  let first = $state<HTMLInputElement | HTMLTextAreaElement>();
  let second = $state<HTMLTextAreaElement>();
  let busy = $state(false);

  let title = $state('');
  let due = $state('');
  // Starts on the course being looked at; from then on it's the person's own choice.
  let course = $state(untrack(() => courseId ?? ''));

  const days = $derived([
    { label: t('common.today'), date: clock.today },
    { label: t('common.tomorrow'), date: addDays(clock.today, 1) },
    { label: t('sheets.assignment.nextWeek'), date: addDays(startOfWeek(clock.today, 1), 7) },
  ]);

  let front = $state('');
  let back = $state('');
  /** Notes with cards that one can be written into: a live one belongs to its session, and a canvas isn't a note. */
  const decks = $derived(cards.decks.filter((d) => !cowork.isLive(d.pageId) && !store.byId.get(d.pageId)?.kind));
  /** The deck it goes in: the one edited last, or (empty) a new one. */
  let deck = $state(untrack(() => decks[0]?.pageId ?? ''));

  const name = $derived(kind === 'card' ? t('shell.phone.newFlashcard') : t('planner.newAssignment'));
  const ready = $derived(kind === 'card' ? !!front.trim() && !!back.trim() : !!title.trim());

  onMount(() => first?.focus());

  async function add(e: SubmitEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    busy = true;
    const made = kind === 'card' ? await cards.add(deck || null, line(front), line(back)) : await planner.addAssignment({ title: title.trim(), courseId: course || null, dueDate: due || null });
    busy = false;
    if (made) onclose();
  }

  /** A card's side is one line, whatever was pasted into it. */
  const line = (text: string) => text.replace(/\s+/g, ' ').trim();

  /** Enter goes from the front to the back, then adds the card, as in a note. */
  function enter(e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }, next?: HTMLElement) {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (next) next.focus();
    else e.currentTarget.form?.requestSubmit();
  }

  /** The full sheet, with what's been filled in so far. */
  function details() {
    onclose();
    planner.newAssignment({ title: title.trim(), courseId: course || null, dueDate: due || null });
  }
</script>

<Modal {onclose} label={name} phone="bottom">
  <form onsubmit={add}>
    <header>
      <button type="button" class="side" onclick={onclose}>{t('common.actions.cancel')}</button>
      <strong>{name}</strong>
      <button type="submit" class="side add" disabled={!ready || busy}>{t('common.actions.add')}</button>
    </header>
    {#if kind === 'card'}
      <textarea
        class="field"
        rows="2"
        bind:this={first}
        bind:value={front}
        onkeydown={(e) => enter(e, second)}
        placeholder={t('editor.placeholder.flashcardFront')}
        aria-label={t('blocks.flashcard.front')}
        enterkeyhint="next"
      ></textarea>
      <textarea
        class="field"
        rows="2"
        bind:this={second}
        bind:value={back}
        onkeydown={(e) => enter(e)}
        placeholder={t('editor.placeholder.flashcardBack')}
        aria-label={t('blocks.flashcard.back')}
        enterkeyhint="done"
      ></textarea>
      <div class="rows">
        <label>
          <span>{t('shell.phone.deck')}</span>
          <select bind:value={deck}>
            {#each decks as d (d.pageId)}<option value={d.pageId}>{store.byId.get(d.pageId)?.title || t('common.untitled')}</option>{/each}
            <option value="">{t('shell.phone.newDeck')}</option>
          </select>
        </label>
      </div>
    {:else}
      <input class="field" bind:this={first} bind:value={title} placeholder={t('sheets.assignment.titlePlaceholder')} enterkeyhint="done" spellcheck="false" />
      <div class="days">
        {#each days as d (d.label)}
          <button type="button" class="phone-pill" class:on={due === d.date} aria-pressed={due === d.date} onclick={() => (due = due === d.date ? '' : d.date)}>{d.label}</button>
        {/each}
      </div>
      <div class="rows">
        <label><span>{t('planner.dueDate')}</span><input type="date" bind:value={due} /></label>
        {#if planner.courses.length}
          <label>
            <span>{t('common.course')}</span>
            <select bind:value={course}>
              <option value="">{t('planner.assignments.noCourse')}</option>
              {#each planner.courses as c (c.id)}<option value={c.id}>{c.name || t('common.untitled')}</option>{/each}
            </select>
          </label>
        {/if}
        <button type="button" onclick={details}>{t('shell.phone.moreDetails')}</button>
      </div>
    {/if}
  </form>
</Modal>

<style>
  form {
    overflow-y: auto;
    padding: 4px 16px 16px;
  }
  header {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    min-height: 48px;
  }
  strong {
    font-size: 16px;
    font-weight: var(--fw-600);
  }
  .side {
    justify-self: start;
    min-width: 44px;
    height: 44px;
    font-size: 16px;
    text-align: left;
  }
  .side.add {
    justify-self: end;
    font-weight: var(--fw-650);
    text-align: right;
  }
  .side:disabled {
    color: var(--text-4);
  }
  .field {
    display: block;
    width: 100%;
    height: 48px;
    padding: 0 14px;
    border: none;
    border-radius: var(--r-lg);
    outline: none;
    background: var(--bg-grouped);
    font-size: 17px;
    color: var(--text);
  }
  textarea.field {
    height: auto;
    margin-bottom: 12px;
    padding: 12px 14px;
    font-family: inherit;
    line-height: 22px;
    resize: none;
  }
  .days {
    display: flex;
    gap: 8px;
    margin: 12px -16px;
    padding: 4px 16px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .rows {
    overflow: hidden;
    border-radius: var(--r-lg);
    background: var(--bg-grouped);
  }
  .rows > * {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    width: 100%;
    min-height: 48px;
    padding: 0 14px;
    font-size: 16px;
  }
  .rows > * + * {
    box-shadow: inset 0 0.5px 0 var(--separator);
  }
  .rows span {
    flex: none;
  }
  .rows input,
  .rows select {
    min-width: 0;
    height: 44px;
    border: none;
    outline: none;
    background: transparent;
    font-size: 16px;
    color: var(--text-2);
    text-align: right;
  }
</style>
