<script lang="ts">
  import { onMount } from 'svelte';
  import { prefs } from '../prefs.svelte';
  import { syncAvailable } from '../sync/flag';
  import { ui } from '../ui.svelte';
  import { fadeOut } from '../motion';
  import { t } from '../i18n';
  import ImportMark from '../import/ImportMark.svelte';

  /**
   * Import from Obsidian and Notion, said once to someone who was using the
   * app before it existed: a quiet card in the corner, beside what they are
   * doing, not in front of it. No scrim, nothing held: the app goes on working
   * around it, and focus stays where it was. Never to someone new (the welcome
   * screen offers import itself, and finishing it marks this as handled),
   * never over a sheet or the importer itself, and not on a start-up that
   * already has the sync note to show: that one goes first, and this waits for
   * another day. Closed or used, it is gone for good.
   */
  const welcomedAtStart = prefs.welcomed;
  const syncFirst = syncAvailable() && Object.keys(prefs.syncWelcomed).length === 0;
  /** The window is shown a moment after the app starts; the card comes once it has settled. */
  let settled = $state(false);
  onMount(() => {
    const timer = setTimeout(() => (settled = true), 900);
    return () => clearTimeout(timer);
  });
  const show = $derived(welcomedAtStart && prefs.welcomed && !prefs.importIntroduced && !syncFirst && settled && !ui.anyModalOpen);

  function dismiss() {
    prefs.importIntroduced = true;
  }

  function importNotes() {
    prefs.importIntroduced = true;
    ui.importNotes = true;
  }

  let card = $state<HTMLElement | null>(null);

  /**
   * Escape closes it from inside the card, or when nothing in particular has
   * focus. Anywhere else (typing in a note, a menu), Escape keeps its own meaning.
   */
  function onkeydown(e: KeyboardEvent) {
    if (!show || e.key !== 'Escape' || e.defaultPrevented) return;
    const at = document.activeElement;
    if (!(card?.contains(at) || !at || at === document.body)) return;
    e.preventDefault();
    dismiss();
  }
</script>

<svelte:window {onkeydown} />

{#if show}
  <aside class="card" aria-labelledby="import-intro-title" aria-describedby="import-intro-body" bind:this={card} out:fadeOut={{ duration: 160 }}>
    <div class="marks" aria-hidden="true">
      <ImportMark kind="obsidian" size={28} />
      <ImportMark kind="notion" size={28} />
      <ImportMark kind="markdown" size={28} />
    </div>
    <h2 id="import-intro-title">{t('sheets.importIntro.title')}</h2>
    <p id="import-intro-body">{t('sheets.importIntro.body')}</p>
    <div class="actions">
      <button class="btn small quiet" onclick={dismiss}>{t('sheets.importIntro.notNow')}</button>
      <button class="btn small primary" onclick={importNotes}>{t('sheets.importIntro.import')}</button>
    </div>
  </aside>
{/if}

<style>
  .card {
    position: fixed;
    right: 20px;
    bottom: 20px;
    /* Under every sheet and the toasts: it never covers what asks for an answer. */
    z-index: 60;
    width: min(320px, calc(100vw - 40px));
    padding: 14px 14px 12px 16px;
    border-radius: var(--r-lg);
    background: var(--bg-elevated);
    box-shadow: var(--shadow-pop);
    animation: card-in 280ms var(--ease-out) both;
  }
  @keyframes card-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  .marks {
    display: flex;
    gap: 6px;
    margin-bottom: 10px;
  }
  h2 {
    margin: 0 0 4px;
    font-size: var(--fs-body-ui);
    font-weight: var(--fw-650);
    line-height: 1.3;
    color: var(--text);
  }
  p {
    margin: 0;
    font-size: var(--fs-ui);
    line-height: 1.45;
    color: var(--text-2);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 6px;
    margin-top: 12px;
  }
  .quiet {
    background: none;
    color: var(--text-2);
  }
  .quiet:hover {
    background: var(--fill);
    color: var(--text);
  }

  @media (prefers-reduced-motion: reduce) {
    .card {
      animation: none;
    }
  }
</style>
