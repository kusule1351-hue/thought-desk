<script lang="ts">
  // Share to web: a page of the notes as a public web page. Not published: what
  // it does and who can read it, then Publish. Published: the link, whether the
  // web copy is up to date, Update (the copy is a snapshot; later edits stay
  // private until then, so Update is the main button only when the page has
  // changed) and Unpublish. The plan limits how many pages are on the web at
  // once: near the limit a quiet count, at it a plain sentence in place of the
  // lead and, on the free plan where Pro is sold, Upgrade to Pro as the main
  // button. publish.svelte.ts does the work.
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import PageIcon from '../components/PageIcon.svelte';
  import ShareHead from './ShareHead.svelte';
  import ShareLink from './ShareLink.svelte';
  import { account } from '../account.svelte';
  import { plan as billing, refreshPlan, upgrade } from '../assistant/plan.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import { library } from '../library.svelte';
  import { currentDoc, fullText, leftOut, nearLimit, PublishError, publisher, shortWhen, whyText, type LeftOut, type Room } from '../publish.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';

  let { pageId }: { pageId: string } = $props();

  const page = $derived(store.byId.get(pageId));
  const entry = $derived(publisher.entryOf(pageId));
  const working = $derived(publisher.working[pageId]);
  const changed = $derived(publisher.changed(pageId));
  let left = $state.raw<LeftOut | null>(null);
  /** What the last attempt said, in words. */
  let problem = $state('');
  /** Pictures the last publish left out. */
  let skipped = $state(0);
  /** What the server counted when it refused this page for the plan's limit: it outranks a list read before. */
  let refused = $state.raw<Room | null>(null);

  /** Pages on the web, of how many the plan allows. */
  const room = $derived(refused ?? publisher.room);
  /** Signed in, and this page could go on the web. */
  const offWeb = $derived(account.signedIn && !entry && !publisher.blocked);
  /** No room for this page on the plan (or, after Pro ended, less than none). */
  const full = $derived(offWeb && (!!refused || (publisher.loaded && room.used >= room.limit)));
  /** Few enough left to count them, quietly. */
  const near = $derived(offWeb && !full && publisher.loaded && nearLimit(room));
  /** Pro is sold here, and would make room. */
  const offerPro = $derived(full && room.plan === 'free' && billing.on);

  const close = () => (ui.shareWebSheet = null);

  const status = $derived(!entry ? t('publish.notPublished') : changed ? t('publish.changed') : t('publish.upToDate', { time: shortWhen(entry.updatedAt) }));
  /** When it went on the web and when it was last updated, in full. */
  const times = $derived(entry ? `${t('publish.publishedOn', { time: fmt.dateTime(entry.publishedAt) })} · ${t('publish.updatedOn', { time: fmt.dateTime(entry.updatedAt) })}` : '');

  const leftOutLine = $derived.by(() => {
    if (!left) return '';
    const parts = [
      left.databases ? t('publish.leftOut.databases', { count: left.databases }) : '',
      left.files ? t('publish.leftOut.files', { count: left.files }) : '',
      left.pictures ? t('publish.leftOut.pictures', { count: left.pictures }) : '',
    ].filter(Boolean);
    return parts.length ? t('publish.leftOut.line', { items: parts.join(', ') }) : '';
  });

  async function run(what: () => Promise<unknown>) {
    problem = '';
    try {
      await what();
    } catch (e) {
      // The plan's limit is not a failure: the sheet says it in its own place, with what would make room.
      if (e instanceof PublishError && e.why === 'limit' && e.room) refused = e.room;
      else problem = whyText(e);
    }
  }

  const publish = () =>
    run(async () => {
      skipped = (await publisher.publish(pageId)).skipped;
    });

  async function unpublish() {
    const sure = await ui.confirm({
      title: t('publish.unpublishConfirm.title'),
      message: t('publish.unpublishConfirm.message'),
      confirmLabel: t('publish.unpublishConfirm.confirm'),
      danger: true,
    });
    if (!sure) return;
    await run(async () => {
      await publisher.unpublish(pageId);
      skipped = 0;
      ui.toast(t('publish.unpublished'));
    });
  }

  function signIn() {
    close();
    ui.accountSheet = true;
  }

  /** The way to Pro the rest of the app uses: its own sheet, then Polar's checkout. */
  function goPro() {
    close();
    upgrade();
  }

  onMount(() => {
    // Whether Pro is sold here, for the Upgrade button.
    if (account.signedIn) void refreshPlan();
    void (async () => {
      // Read again: a page published or taken down on another computer changes the count.
      await run(() => publisher.load(true));
      if (publisher.failure && !publisher.loaded) problem = whyText(new PublishError(publisher.failure));
      // What the web copy leaves out is read from the page as it is now.
      if (!library.loaded) await library.load().catch(() => {});
      left = leftOut(await currentDoc(pageId).catch(() => ({ type: 'doc' })));
    })();
  });
</script>

<Modal onclose={close} width={440} label={t('publish.title')}>
  <header class="modal-head">
    <h2>{t('publish.title')}</h2>
    <button class="icon-btn" onclick={close} aria-label={t('common.actions.close')} data-tip={t('common.actions.close')}><Icon name="x" /></button>
  </header>

  <div class="modal-body">
    {#if !account.signedIn}
      <p class="lead">{t('publish.needAccount')}</p>
    {:else}
      <ShareHead name={page?.title || t('common.untitled')} {status} tone={!entry ? 'off' : changed ? 'changed' : 'live'} detail={times}>
        {#snippet icon()}
          {#if page?.icon}<PageIcon icon={page.icon} />{:else}<Icon name="page" size={20} />{/if}
        {/snippet}
      </ShareHead>
      {#if entry}
        <ShareLink url={entry.url} />
      {:else if full}
        <!-- In the lead's place and in its voice: a limit, not an error. -->
        <p class="lead" role="status">{fullText('pages', room, publisher.limits.pro, offerPro)}</p>
      {:else}
        <p class="lead">{t('publish.lead')}</p>
      {/if}
      {#if !full}
        <p class="notice"><Icon name="globe" size={13} /><span>{t('publish.notice')}</span></p>
        {#if leftOutLine}<p class="note">{leftOutLine}</p>{/if}
        {#if skipped}<p class="note">{t('publish.skipped', { count: skipped })}</p>{/if}
      {/if}
      {#if publisher.blocked}<p class="problem" role="alert"><Icon name="alert" size={13} /><span>{t('publish.errors.blocked')}</span></p>{/if}
      {#if problem && !(publisher.blocked && problem === t('publish.errors.blocked'))}<p class="problem" role="alert"><Icon name="alert" size={13} /><span>{problem}</span></p>{/if}
    {/if}
  </div>

  <footer class="modal-foot">
    {#if account.signedIn && entry}
      <button class="btn small destructive quiet" disabled={!!working} onclick={unpublish}>{working === 'unpublish' ? t('publish.unpublishing') : t('publish.unpublish')}</button>
    {:else if near}
      <span class="usage">{t('publish.usage', { count: room.limit, used: room.used })}</span>
    {/if}
    <div class="actions">
      {#if !account.signedIn}
        <button class="btn small primary" onclick={signIn}>{t('publish.signIn')}</button>
      {:else if !publisher.blocked}
        {#if entry}
          <!-- The main button only once the page has changed. Up to date it stays a plain button: the
               check reads the page's edit time, which misses a picture that couldn't be read last time
               or a renamed page it mentions, so making the copy again must stay possible. -->
          <button class="btn small" class:primary={changed} disabled={!!working} onclick={publish}>{working === 'publish' ? t('publish.updating') : t('publish.update')}</button>
        {:else if offerPro}
          <button class="btn small primary" onclick={goPro}>{t('publish.upgrade')}</button>
        {:else}
          <button class="btn small primary" disabled={!!working || full} onclick={publish}>{working === 'publish' ? t('publish.publishing') : t('publish.publish')}</button>
        {/if}
      {/if}
    </div>
  </footer>
</Modal>

<style>
  .lead {
    margin: 0;
    font-size: var(--fs-body-ui);
    line-height: 1.45;
    color: var(--text-2);
  }
  /* Public and not encrypted: said plainly, but as a footnote, not the loudest line. */
  .notice,
  .problem {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin: 12px 0 0;
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-3);
  }
  .notice :global(.icon),
  .problem :global(.icon) {
    margin-top: 1.5px;
  }
  .problem {
    color: var(--danger);
  }
  .note {
    margin: 6px 0 0 21px;
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-3);
  }
  /* How many of the plan's pages are used, shown only near the limit: a footnote where Unpublish sits
     once the page is on the web. */
  .usage {
    min-width: 0;
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  /* Unpublish: a quiet text action, its words in line with the sheet's gutter. */
  .btn.quiet {
    margin-left: -12px;
    background: transparent;
  }
  .btn.quiet:hover {
    background: var(--fill);
  }
</style>
