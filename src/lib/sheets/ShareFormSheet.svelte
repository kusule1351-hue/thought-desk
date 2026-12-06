<script lang="ts">
  // Share to web, for a form: the database's form view as a public page that
  // anyone with the link can fill in. Not shared: what it does and who can read
  // the answers, then Share. Shared: the link, whether the web form is up to
  // date, the answers waiting (and Collect now), whether it takes answers,
  // Update (the web form is a copy made when the button is pressed, so Update is
  // the main button only when the form has changed) and Stop sharing. The plan
  // limits how many forms are on the web at once, apart from pages: near the
  // limit a quiet count, at it a plain sentence and, on the free plan where Pro
  // is sold, Upgrade to Pro.
  // forms-web.svelte.ts does the work; ShareWebSheet is the same for a page.
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import Switch from '../ui/Switch.svelte';
  import ShareHead from './ShareHead.svelte';
  import ShareLink from './ShareLink.svelte';
  import { account } from '../account.svelte';
  import { plan as billing, refreshPlan, upgrade } from '../assistant/plan.svelte';
  import { databases } from '../databases.svelte';
  import { build, formWhyText, formsWeb } from '../forms-web.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import { fullText, nearLimit, PublishError, shortWhen, type Room } from '../publish.svelte';
  import { store } from '../store.svelte';
  import { ui } from '../ui.svelte';

  let { dbId, viewId }: { dbId: string; viewId: string } = $props();

  const view = $derived(databases.view(dbId, viewId));
  const entry = $derived(formsWeb.entryOf(viewId));
  const working = $derived(formsWeb.working[viewId]);
  const changed = $derived(view ? formsWeb.changed(dbId, view) : false);
  const built = $derived(view ? build(dbId, view) : null);
  /** The form's title as the web shows it; the same words when it can't go on the web yet. */
  const name = $derived(built?.title ?? ((view?.config.form?.title ?? '').trim() || store.byId.get(dbId)?.title || t('dbViews.form.untitled')));
  const status = $derived(!entry ? t('publish.forms.notShared') : changed ? t('publish.forms.changed') : t('publish.forms.upToDate', { time: shortWhen(entry.updatedAt) }));
  /** When it went on the web and when it was last updated, in full. */
  const times = $derived(entry ? `${t('publish.forms.sharedOn', { time: fmt.dateTime(entry.createdAt) })} · ${t('publish.updatedOn', { time: fmt.dateTime(entry.updatedAt) })}` : '');
  /** Questions of the form that the web can't ask. */
  const left = $derived.by(() => {
    const names = view?.config.form?.fields ?? [];
    return names.filter((f) => {
      const p = databases.prop(dbId, f.prop);
      return p && !built?.fields.some((x) => x.key === p.id);
    }).length;
  });
  /** Answers from the web already made into rows, on any computer (kept with the view). */
  const collected = $derived(view?.config.form?.collected ?? 0);
  /** What the last attempt said, in words. */
  let problem = $state('');
  /** What the server counted when it refused this form for the plan's limit: it outranks a list read before. */
  let refused = $state.raw<Room | null>(null);

  /** Forms on the web, of how many the plan allows. */
  const room = $derived(refused ?? formsWeb.room);
  /** Signed in, and this form could go on the web. */
  const offWeb = $derived(account.signedIn && !entry && !formsWeb.blocked);
  /** No room for this form on the plan (or, after Pro ended, less than none). */
  const full = $derived(offWeb && (!!refused || (formsWeb.loaded && room.used >= room.limit)));
  /** Few enough left to count them, quietly. */
  const near = $derived(offWeb && !full && formsWeb.loaded && nearLimit(room));
  /** Pro is sold here, and would make room. */
  const offerPro = $derived(full && room.plan === 'free' && billing.on);

  const close = () => (ui.shareFormSheet = null);

  async function run(what: () => Promise<unknown>) {
    problem = '';
    try {
      await what();
    } catch (e) {
      // The plan's limit is not a failure: the sheet says it in its own place, with what would make room.
      if (e instanceof PublishError && e.why === 'limit' && e.room) refused = e.room;
      else problem = formWhyText(e);
    }
  }

  const share = () => run(async () => view && void (await formsWeb.share(dbId, view)));

  const setOpen = () =>
    run(async () => {
      if (entry) await formsWeb.setOpen(viewId, !entry.open);
    });

  const collect = () =>
    run(async () => {
      const got = await formsWeb.collect(viewId);
      if (got.busy) problem = formWhyText(new PublishError('busy'));
      else if (!got.made) ui.toast(t('publish.forms.noneNew'));
    });

  async function stop() {
    const sure = await ui.confirm({
      title: t('publish.forms.stopConfirm.title'),
      message: t('publish.forms.stopConfirm.message'),
      confirmLabel: t('publish.forms.stopConfirm.confirm'),
      danger: true,
    });
    if (!sure) return;
    await run(async () => {
      await formsWeb.unshare(viewId);
      ui.toast(t('publish.forms.stopped'));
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
      // Read again: a form shared or stopped on another computer changes the count, and what waits.
      await run(() => formsWeb.load(true));
      if (formsWeb.failure && !formsWeb.loaded) problem = formWhyText(new PublishError('failed'));
    })();
  });
</script>

<Modal onclose={close} width={440} label={t('publish.forms.title')}>
  <header class="modal-head">
    <h2>{t('publish.forms.title')}</h2>
    <button class="icon-btn" onclick={close} aria-label={t('common.actions.close')} data-tip={t('common.actions.close')}><Icon name="x" /></button>
  </header>

  <div class="modal-body">
    {#if !account.signedIn}
      <p class="lead">{t('publish.forms.needAccount')}</p>
    {:else}
      <ShareHead {name} {status} tone={!entry ? 'off' : changed ? 'changed' : 'live'} detail={times}>
        {#snippet icon()}<Icon name="form" size={20} />{/snippet}
      </ShareHead>
      {#if entry}
        <ShareLink url={entry.url} />
        <div class="rows">
          <div class="row">
            <span class="count" aria-live="polite">
              <span>{t('publish.forms.waiting', { count: entry.waiting })}</span>
              {#if collected}<span class="sub">{t('publish.forms.collected', { count: collected })}</span>{/if}
            </span>
            <button class="btn small" disabled={!!working} onclick={collect}>{working === 'collect' ? t('publish.forms.collecting') : t('publish.forms.collectNow')}</button>
          </div>
          <div class="row">
            <span>{t('publish.forms.accepting')}</span>
            <Switch on={entry.open} label={t('publish.forms.accepting')} onchange={setOpen} />
          </div>
        </div>
        {#if !entry.open}<p class="note">{t('publish.forms.closedNote')}</p>{/if}
      {:else if full}
        <!-- In the lead's place and in its voice: a limit, not an error. -->
        <p class="lead" role="status">{fullText('forms', room, formsWeb.limits.pro, offerPro)}</p>
      {:else}
        <p class="lead">{t('publish.forms.lead')}</p>
      {/if}
      {#if !full}
        <p class="notice"><Icon name="globe" size={13} /><span>{t('publish.forms.notice')}</span></p>
        {#if left}<p class="note indent">{t('publish.forms.leftOut', { count: left })}</p>{/if}
        {#if view && !built && !left}<p class="note indent">{t('publish.forms.errors.empty')}</p>{/if}
      {/if}
      {#if formsWeb.blocked}<p class="problem" role="alert"><Icon name="alert" size={13} /><span>{t('publish.forms.errors.blocked')}</span></p>{/if}
      {#if problem && !(formsWeb.blocked && problem === t('publish.forms.errors.blocked'))}<p class="problem" role="alert"><Icon name="alert" size={13} /><span>{problem}</span></p>{/if}
    {/if}
  </div>

  <footer class="modal-foot">
    {#if account.signedIn && entry}
      <button class="btn small destructive quiet" disabled={!!working} onclick={stop}>{working === 'unshare' ? t('publish.forms.stopping') : t('publish.forms.stop')}</button>
    {:else if near}
      <span class="usage">{t('publish.forms.usage', { count: room.limit, used: room.used })}</span>
    {/if}
    <div class="actions">
      {#if !account.signedIn}
        <button class="btn small primary" onclick={signIn}>{t('publish.signIn')}</button>
      {:else if !formsWeb.blocked}
        {#if entry}
          <!-- The main button only once the form has changed; up to date it stays a plain button, as for a page. -->
          <button class="btn small" class:primary={changed} disabled={!!working || !built} onclick={share}>{working === 'share' ? t('publish.updating') : t('publish.update')}</button>
        {:else if offerPro}
          <button class="btn small primary" onclick={goPro}>{t('publish.upgrade')}</button>
        {:else}
          <button class="btn small primary" disabled={!!working || !built || full} onclick={share}>{working === 'share' ? t('publish.forms.sharing') : t('publish.forms.share')}</button>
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
  /* The answers and whether it takes them: two plain rows under the link, a hairline between. */
  .rows {
    margin: 8px 0 0;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 44px;
    font-size: var(--fs-body-ui);
    color: var(--text);
  }
  .row + .row {
    box-shadow: inset 0 1px 0 var(--hairline);
  }
  /* What waits, and under it, quieter, what was already added. */
  .count {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    padding: 6px 0;
  }
  .sub {
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-3);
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
    margin: 4px 0 0;
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-3);
  }
  .note.indent {
    margin: 6px 0 0 21px;
  }
  /* How many of the plan's forms are shared, shown only near the limit: a footnote where Stop sharing
     sits once the form is on the web. */
  .usage {
    min-width: 0;
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  /* Stop sharing: a quiet text action, its words in line with the sheet's gutter. */
  .btn.quiet {
    margin-left: -12px;
    background: transparent;
  }
  .btn.quiet:hover {
    background: var(--fill);
  }
</style>
