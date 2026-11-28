<script lang="ts">
  // Bringing notes in from another app: choose where they come from, see what
  // the folder holds, then watch them arrive (import/run.ts does the work).
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import { t } from '../i18n';
  import { chooseFolder, runImport, type Found, type Progress } from '../import/run';
  import obsidianLogo from '../import/obsidian.png';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';

  let found = $state.raw<Found | null>(null);
  /** The folder chooser is open, or the chosen folder is being looked through. */
  let busy = $state(false);
  let progress = $state.raw<Progress | null>(null);
  let stopping = $state(false);

  const working = $derived(progress !== null);
  const name = $derived(found?.vault.name ?? '');
  const notes = $derived(found?.vault.notes.length ?? 0);
  const unsupported = $derived(found?.vault.unsupported.length ?? 0);
  const summary = $derived(
    !found
      ? ''
      : [t('sheets.importNotes.notes', { count: notes }), ...(found.others ? [t('sheets.importNotes.others', { count: found.others })] : [])].join(' · '),
  );

  // The steps as parts of one bar: writing the notes is the long one.
  const START = { reading: 0, pages: 0.15, files: 0.3, writing: 0.5 } as const;
  const SHARE = { reading: 0.15, pages: 0.15, files: 0.2, writing: 0.5 } as const;
  const STEP = { reading: 'sheets.importNotes.reading', pages: 'sheets.importNotes.pages', files: 'sheets.importNotes.files', writing: 'sheets.importNotes.writing' } as const;
  const fraction = $derived(progress ? START[progress.step] + SHARE[progress.step] * (progress.total ? progress.done / progress.total : 1) : 0);

  // While notes are arriving the sheet stays: Stop ends it.
  const close = () => {
    if (!working) ui.importNotes = false;
  };

  async function pick() {
    if (busy) return;
    busy = true;
    try {
      found = (await chooseFolder()) ?? found;
    } catch (e) {
      ui.error(e);
    } finally {
      busy = false;
    }
  }

  async function run() {
    if (!found || !notes || working) return;
    progress = { step: 'reading', done: 0, total: notes };
    try {
      const outcome = await runImport(
        found,
        (p) => (progress = p),
        () => stopping,
      );
      ui.importNotes = false;
      if (outcome.rootId) store.open(outcome.rootId);
      ui.toast(
        t(outcome.stopped ? 'sheets.importNotes.stopped' : 'sheets.importNotes.done', { count: outcome.notes, name }),
        outcome.rootId ? { label: t('common.actions.undo'), run: () => void store.trashPage(outcome.rootId) } : undefined,
        10_000,
      );
      if (outcome.plain) ui.toast(t('sheets.importNotes.plain', { count: outcome.plain }), undefined, 10_000);
      if (outcome.missed) ui.toast(t('sheets.importNotes.missed', { count: outcome.missed }), undefined, 10_000);
    } catch (e) {
      // What arrived before it failed is there, under the folder's page.
      await store.refresh().catch(() => {});
      ui.importNotes = false;
      ui.error(e);
    }
  }
</script>

<Modal onclose={close} width={520} label={t('sheets.importNotes.title')}>
  <header class="modal-head">
    <h2>{t('sheets.importNotes.title')}</h2>
    {#if !working}<button class="icon-btn" onclick={close} aria-label={t('common.actions.close')}><Icon name="x" /></button>{/if}
  </header>

  <div class="modal-body">
    {#if !found}
      <p class="lead">{t('sheets.importNotes.intro')}</p>
      <div class="group sources">
        <button class="group-row source" onclick={pick} disabled={busy}>
          <img class="logo" src={obsidianLogo} alt="" />
          <span class="row-label">
            {t('sheets.importNotes.obsidian')}
            <small>{busy ? t('sheets.importNotes.looking') : t('sheets.importNotes.obsidianHint')}</small>
          </span>
          <Icon name="chevron-right" size={16} />
        </button>
        <div class="group-row source later">
          <span class="logo notion" aria-hidden="true">
            <svg viewBox="0 0 24 24"
              ><path
                d="M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.866V2.667c0-.839.374-1.54 1.447-1.632z"
              /></svg
            >
          </span>
          <span class="row-label">
            {t('sheets.importNotes.notion')}
            <small>{t('sheets.importNotes.notionHint')}</small>
          </span>
          <span class="tag">{t('sheets.importNotes.soon')}</span>
        </div>
      </div>
    {:else}
      <div class="from">
        <img class="logo" src={obsidianLogo} alt="" />
        <div class="row-label">
          <span class="name">{notes ? name : t('sheets.importNotes.none', { name })}</span>
          {#if notes}<small>{summary}</small>{/if}
        </div>
      </div>
      {#if progress}
        <div class="bar" role="progressbar" aria-label={t('sheets.importNotes.progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
          <span style:width="{fraction * 100}%"></span>
        </div>
        <p class="note" aria-live="polite">{t(STEP[progress.step], { done: progress.done, total: progress.total })}</p>
      {:else if notes}
        <p class="note">{t('sheets.importNotes.arrive', { name })}</p>
        {#if unsupported}<p class="note">{t('sheets.importNotes.unsupported', { count: unsupported })}</p>{/if}
      {:else}
        <p class="note">{t('sheets.importNotes.noneHint')}</p>
      {/if}
    {/if}
  </div>

  {#if found}
    <footer class="modal-foot">
      <div class="actions">
        {#if working}
          <button class="btn small" onclick={() => (stopping = true)} disabled={stopping}>{stopping ? t('sheets.importNotes.stopping') : t('sheets.importNotes.stop')}</button>
        {:else}
          <button class="btn small" onclick={pick} disabled={busy}>{t('sheets.importNotes.another')}</button>
          <button class="btn small primary" onclick={run} disabled={!notes || busy}>{t('sheets.importNotes.run', { count: notes })}</button>
        {/if}
      </div>
    </footer>
  {/if}
</Modal>

<style>
  .lead {
    margin: 0 4px 16px;
    font-size: var(--fs-body-ui);
    line-height: 1.45;
    color: var(--text-2);
  }
  .sources {
    overflow: hidden;
  }
  .source {
    width: 100%;
    justify-content: flex-start;
    gap: 14px;
    min-height: 68px;
    text-align: left;
  }
  button.source {
    transition: background-color var(--dur-fast) var(--ease);
  }
  button.source:hover:not(:disabled) {
    background: var(--fill);
  }
  button.source:active:not(:disabled) {
    background: var(--fill-2);
  }
  button.source :global(svg.icon) {
    flex: none;
    color: var(--text-3);
  }
  .source .row-label {
    flex: 1;
  }
  .logo {
    flex: none;
    width: 36px;
    height: 36px;
    object-fit: contain;
  }
  .logo.notion {
    display: grid;
    place-items: center;
    color: var(--text);
  }
  .logo.notion svg {
    width: 30px;
    height: 30px;
    fill: currentColor;
  }
  .later .logo,
  .later .row-label {
    opacity: 0.5;
  }
  .tag {
    flex: none;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--fill);
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-3);
  }
  .from {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 4px 4px 16px;
  }
  .name {
    font-size: 15px;
    font-weight: var(--fw-600);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .note {
    margin: 0 4px 8px;
    font-size: var(--fs-footnote);
    line-height: 1.45;
    color: var(--text-3);
  }
  .note:last-child {
    margin-bottom: 0;
  }
  .bar {
    height: 4px;
    margin: 0 4px 10px;
    border-radius: 2px;
    background: var(--fill-2);
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    border-radius: 2px;
    background: var(--accent);
    transition: width 200ms var(--ease);
  }
</style>
