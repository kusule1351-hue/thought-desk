<script lang="ts">
  // Bringing notes in from another app: choose where they come from (an
  // Obsidian vault, a Notion export, any folder of Markdown), see what it
  // holds and what won't come in, then watch them arrive (import/run.ts does
  // the work). What was left out, or changed, is listed with why.
  import { onDestroy, onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import { t } from '../i18n';
  import ImportMark from '../import/ImportMark.svelte';
  import { choose, finish, runImport, type Found, type Outcome, type Progress, type Skip, type SourceKind } from '../import/run';
  import { baseOf, folderOf } from '../import/vault';
  import { prefs } from '../prefs.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';

  let found = $state.raw<Found | null>(null);
  /** The picker is open, or what was chosen is being looked through (a zip unpacked). */
  let busy = $state<false | 'folder' | 'zip'>(false);
  /** How the last choice was made, for "Choose Another…". */
  let how = $state<'folder' | 'zip'>('folder');
  let progress = $state.raw<Progress | null>(null);
  let stopping = $state(false);
  /** After an import that left something out: what came in, and the list. */
  let outcome = $state.raw<Outcome | null>(null);
  let showAll = $state(false);
  let gone = false;

  const working = $derived(progress !== null && !outcome);
  const name = $derived(found?.vault.name ?? '');
  const notes = $derived(found?.vault.notes.length ?? 0);
  const kind = $derived<SourceKind>(found?.kind ?? 'markdown');
  const summary = $derived(
    !found
      ? ''
      : [
          t('sheets.importNotes.notes', { count: notes }),
          ...(found.databases ? [t('sheets.importNotes.databases', { count: found.databases })] : []),
          ...(found.others ? [t('sheets.importNotes.others', { count: found.others })] : []),
        ].join(' · '),
  );
  const KIND = { obsidian: 'sheets.importNotes.kindObsidian', notion: 'sheets.importNotes.kindNotion', markdown: 'sheets.importNotes.kindMarkdown' } as const;
  /** What the list shows: before the import, what won't come in; after it, everything. */
  const skipped = $derived(outcome?.skipped ?? found?.skipped ?? []);
  /** Rows of the list shown before "Show More". */
  const SHOWN = 5;

  // The steps as parts of one bar: writing the notes is the long one.
  const START = { reading: 0, pages: 0.15, files: 0.3, writing: 0.5 } as const;
  const SHARE = { reading: 0.15, pages: 0.15, files: 0.2, writing: 0.5 } as const;
  const STEP = { reading: 'sheets.importNotes.reading', pages: 'sheets.importNotes.pages', files: 'sheets.importNotes.files', writing: 'sheets.importNotes.writing' } as const;
  const fraction = $derived(progress ? START[progress.step] + SHARE[progress.step] * (progress.total ? progress.done / progress.total : 1) : 0);

  const WHY = {
    app: 'sheets.importNotes.why.app',
    tooLarge: 'sheets.importNotes.why.tooLarge',
    unreadable: 'sheets.importNotes.why.unreadable',
    plain: 'sheets.importNotes.why.plain',
    missing: 'sheets.importNotes.why.missing',
    database: 'sheets.importNotes.why.database',
    unsafe: 'sheets.importNotes.why.unsafe',
    tooDeep: 'sheets.importNotes.why.tooDeep',
  } as const;
  const why = (s: Skip) => t(WHY[s.reason], { name: s.detail ?? '' });

  // While notes are arriving the sheet stays: Stop ends it.
  const close = () => {
    if (!working) ui.importNotes = false;
  };

  async function pick(by: 'folder' | 'zip') {
    if (busy) return;
    busy = by;
    try {
      const chosen = await choose(by);
      if (gone) return;
      if (chosen) {
        found = chosen;
        how = by;
        showAll = false;
      }
    } catch (e) {
      if (!gone) ui.error(e);
    } finally {
      busy = false;
    }
  }

  async function run() {
    if (!found || !notes || working) return;
    progress = { step: 'reading', done: 0, total: notes };
    const known = new Set(found.skipped.map((s) => `${s.reason}\n${s.path}`));
    try {
      const done = await runImport(
        found,
        (p) => (progress = p),
        () => stopping,
      );
      if (done.rootId) store.open(done.rootId);
      ui.toast(
        t(done.stopped ? 'sheets.importNotes.stopped' : 'sheets.importNotes.done', { count: done.notes, name }),
        done.rootId ? { label: t('common.actions.undo'), run: () => void store.trashPage(done.rootId) } : undefined,
        10_000,
      );
      // Something only the import itself found (a note it couldn't read, a picture that isn't there): the sheet stays to say what.
      if (!done.stopped && done.skipped.some((s) => !known.has(`${s.reason}\n${s.path}`))) {
        outcome = done;
        showAll = false;
      } else ui.importNotes = false;
    } catch (e) {
      // What arrived before it failed is there, under the folder's page.
      await store.refresh().catch(() => {});
      ui.importNotes = false;
      ui.error(e);
    }
  }

  onMount(() => {
    // Opening the importer is using it: the one-time note about it needn't come.
    prefs.importIntroduced = true;
    // Chosen on the welcome screen: straight to choosing from that app.
    const from = ui.importNotes;
    if (from === 'notion') void pick('zip');
    else if (from === 'obsidian' || from === 'markdown') void pick('folder');
  });

  // An export unpacked for this import goes with the sheet (closed, done, or failed).
  onDestroy(() => {
    gone = true;
    void finish();
  });
</script>

{#snippet list(items: Skip[])}
  <section class="left-out" aria-label={t('sheets.importNotes.leftOutLabel')}>
    <h3>{t('sheets.importNotes.leftOut', { count: items.length })}</h3>
    <ul class="group skips" class:scroll={showAll && items.length > 8}>
      {#each showAll ? items : items.slice(0, SHOWN) as s, i (i)}
        <!-- A name that leads out of the folder is shown whole: its "folder" would be "..". -->
        {@const whole = s.reason === 'unsafe' || s.reason === 'tooDeep'}
        {@const where = whole ? '' : folderOf(s.path)}
        <li class="group-row skip">
          <span class="row-label">
            <span class="file" title={s.path}>{whole ? s.path : baseOf(s.path)}</span>
            <small>{#if where}<span class="where">{where}</span>{' · '}{/if}{why(s)}</small>
          </span>
        </li>
      {/each}
    </ul>
    {#if !showAll && items.length > SHOWN}
      <button class="more" onclick={() => (showAll = true)}>{t('sheets.importNotes.more', { count: items.length - SHOWN })}</button>
    {/if}
  </section>
{/snippet}

<Modal onclose={close} width={520} label={t('sheets.importNotes.title')}>
  <header class="modal-head">
    <h2>{t('sheets.importNotes.title')}</h2>
    {#if !working}<button class="icon-btn" onclick={close} aria-label={t('common.actions.close')}><Icon name="x" /></button>{/if}
  </header>

  <div class="modal-body">
    {#if outcome}
      <div class="from">
        <ImportMark {kind} />
        <div class="row-label">
          <span class="name">{t('sheets.importNotes.done', { count: outcome.notes, name })}</span>
          <small>{t('sheets.importNotes.finishedHint')}</small>
        </div>
      </div>
      {@render list(skipped)}
    {:else if !found}
      <p class="lead">{t('sheets.importNotes.intro')}</p>
      <div class="group sources">
        <button class="group-row source" onclick={() => pick('folder')} disabled={!!busy}>
          <ImportMark kind="obsidian" />
          <span class="row-label">
            {t('sheets.importNotes.obsidian')}
            <small>{busy === 'folder' ? t('sheets.importNotes.looking') : t('sheets.importNotes.obsidianHint')}</small>
          </span>
          <Icon name="chevron-right" size={16} />
        </button>
        <button class="group-row source" onclick={() => pick('zip')} disabled={!!busy}>
          <ImportMark kind="notion" />
          <span class="row-label">
            {t('sheets.importNotes.notion')}
            <small>{busy === 'zip' ? t('sheets.importNotes.unpacking') : t('sheets.importNotes.notionHint')}</small>
          </span>
          <Icon name="chevron-right" size={16} />
        </button>
        <button class="group-row source" onclick={() => pick('folder')} disabled={!!busy}>
          <ImportMark kind="markdown" />
          <span class="row-label">
            {t('sheets.importNotes.markdown')}
            <small>{t('sheets.importNotes.markdownHint')}</small>
          </span>
          <Icon name="chevron-right" size={16} />
        </button>
      </div>
      <p class="aside">
        {t('sheets.importNotes.unzipped')}
        <button class="link" onclick={() => pick('folder')} disabled={!!busy}>{t('sheets.importNotes.unzippedAction')}</button>
      </p>
    {:else}
      <div class="from">
        <ImportMark {kind} />
        <div class="row-label">
          <span class="name">{notes ? name : t('sheets.importNotes.none', { name })}</span>
          {#if notes}<small><span class="kind">{t(KIND[kind])}</span> · {summary}</small>{/if}
        </div>
      </div>
      {#if progress}
        <div class="bar" role="progressbar" aria-label={t('sheets.importNotes.progress')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)}>
          <span style:width="{fraction * 100}%"></span>
        </div>
        <p class="note" aria-live="polite">{t(STEP[progress.step], { done: progress.done, total: progress.total })}</p>
      {:else if notes}
        <p class="note">{t(found.databases ? 'sheets.importNotes.arriveDatabases' : 'sheets.importNotes.arrive', { name })}</p>
        {#if skipped.length}{@render list(skipped)}{/if}
      {:else}
        <p class="note">{t('sheets.importNotes.noneHint')}</p>
      {/if}
    {/if}
  </div>

  {#if found || outcome}
    <footer class="modal-foot">
      <div class="actions">
        {#if outcome}
          <button class="btn small primary" onclick={close}>{t('sheets.importNotes.finished')}</button>
        {:else if working}
          <button class="btn small" onclick={() => (stopping = true)} disabled={stopping}>{stopping ? t('sheets.importNotes.stopping') : t('sheets.importNotes.stop')}</button>
        {:else}
          <button class="btn small" onclick={() => pick(how)} disabled={!!busy}>{busy ? t(how === 'zip' ? 'sheets.importNotes.unpacking' : 'sheets.importNotes.looking') : t('sheets.importNotes.another')}</button>
          <button class="btn small primary" onclick={run} disabled={!notes || !!busy}>{t('sheets.importNotes.run', { count: notes })}</button>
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
    min-height: 64px;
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
  .aside {
    margin: 12px 4px 0;
    font-size: var(--fs-footnote);
    line-height: 1.45;
    color: var(--text-3);
  }
  .link {
    padding: 0;
    background: none;
    font: inherit;
    color: var(--text-2);
    text-decoration: underline;
    text-decoration-color: var(--separator);
    text-underline-offset: 2px;
  }
  .link:hover:not(:disabled) {
    color: var(--text);
    text-decoration-color: currentColor;
  }
  .from {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 4px 4px 16px;
  }
  .from .row-label {
    min-width: 0;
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
  .left-out {
    margin-top: 14px;
  }
  .left-out h3 {
    margin: 0 4px 6px;
    font-size: var(--fs-footnote);
    font-weight: var(--fw-600);
    color: var(--text-2);
  }
  .skips {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .skips.scroll {
    max-height: 264px;
    overflow-y: auto;
  }
  .skip {
    min-height: 0;
    padding-top: 8px;
    padding-bottom: 8px;
  }
  .skip .row-label {
    min-width: 0;
  }
  .file {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .skip small {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .where {
    color: var(--text-2);
  }
  .more {
    margin: 6px 4px 0;
    padding: 2px 0;
    background: none;
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-2);
  }
  .more:hover {
    color: var(--text);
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
    background: var(--text);
    transition: width 200ms var(--ease);
  }
  @media (prefers-reduced-motion: reduce) {
    button.source,
    .bar span {
      transition: none;
    }
  }
</style>
