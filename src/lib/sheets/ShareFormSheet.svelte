<script lang="ts">
  // Share to web, for a form: the database's form view as a public page that
  // anyone with the link can fill in. Not shared: what it does and who can read
  // the answers, then Share. Shared: the link, the answers waiting (and Collect
  // now), whether it takes answers, Update (the web form is a copy made when the
  // button is pressed) and Stop sharing. forms-web.svelte.ts does the work.
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import Switch from '../ui/Switch.svelte';
  import { account } from '../account.svelte';
  import { databases } from '../databases.svelte';
  import { build, formWhyText, formsWeb } from '../forms-web.svelte';
  import { t } from '../i18n';
  import { copyLink, openLink, PublishError } from '../publish.svelte';
  import { ui } from '../ui.svelte';

  let { dbId, viewId }: { dbId: string; viewId: string } = $props();

  const view = $derived(databases.view(dbId, viewId));
  const entry = $derived(formsWeb.entryOf(viewId));
  const working = $derived(formsWeb.working[viewId]);
  const changed = $derived(view ? formsWeb.changed(dbId, view) : false);
  const built = $derived(view ? build(dbId, view) : null);
  /** Questions of the form that the web can't ask. */
  const left = $derived.by(() => {
    const names = view?.config.form?.fields ?? [];
    return names.filter((f) => {
      const p = databases.prop(dbId, f.prop);
      return p && !built?.fields.some((x) => x.key === p.id);
    }).length;
  });
  /** What the last attempt said, in words. */
  let problem = $state('');

  const close = () => (ui.shareFormSheet = null);

  async function run(what: () => Promise<unknown>) {
    problem = '';
    try {
      await what();
    } catch (e) {
      problem = formWhyText(e);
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

  async function copy(url: string) {
    try {
      await copyLink(url);
      ui.toast(t('publish.copied'));
    } catch (e) {
      console.warn('Forms on the web: could not copy', e);
    }
  }

  function signIn() {
    close();
    ui.accountSheet = true;
  }

  onMount(() => {
    void (async () => {
      await run(() => formsWeb.load());
      if (formsWeb.failure && !formsWeb.loaded) problem = formWhyText(new PublishError('failed'));
    })();
  });
</script>

<Modal onclose={close} width={460} label={t('publish.forms.title')}>
  <header class="modal-head">
    <h2>{t('publish.forms.title')}</h2>
    <button class="icon-btn" onclick={close} aria-label={t('common.actions.close')}><Icon name="x" /></button>
  </header>

  <div class="modal-body">
    {#if !account.signedIn}
      <p class="lead">{t('publish.forms.needAccount')}</p>
    {:else}
      <p class="name">{built?.title ?? ''}</p>
      {#if entry}
        <div class="link-row">
          <code class="url" aria-label={t('publish.link')}>{entry.url}</code>
          <button class="btn small raised" onclick={() => copy(entry.url)}>{t('publish.copy')}</button>
          <button class="btn small raised" onclick={() => openLink(entry.url)}>{t('publish.open')}</button>
        </div>
        <div class="row">
          <span class="waiting" aria-live="polite">{t('publish.forms.waiting', { count: entry.waiting })}</span>
          <button class="btn small raised" disabled={!!working} onclick={collect}>{working === 'collect' ? t('publish.forms.collecting') : t('publish.forms.collectNow')}</button>
        </div>
        <div class="row">
          <span>{t('publish.forms.accepting')}</span>
          <Switch on={entry.open} label={t('publish.forms.accepting')} onchange={setOpen} />
        </div>
        {#if !entry.open}<p class="note">{t('publish.forms.closedNote')}</p>{/if}
        <p class="note" class:emphasis={changed}>{changed ? t('publish.forms.changed') : t('publish.forms.upToDate')}</p>
      {:else}
        <p class="lead">{t('publish.forms.lead')}</p>
      {/if}
      <p class="notice">{t('publish.forms.notice')}</p>
      {#if left}<p class="note">{t('publish.forms.leftOut', { count: left })}</p>{/if}
      {#if view && !built && !left}<p class="note">{t('publish.forms.errors.empty')}</p>{/if}
      {#if formsWeb.blocked}<p class="problem" role="alert">{t('publish.forms.errors.blocked')}</p>{/if}
      {#if problem && !(formsWeb.blocked && problem === t('publish.forms.errors.blocked'))}<p class="problem" role="alert">{problem}</p>{/if}
    {/if}
  </div>

  <footer class="modal-foot">
    <div class="actions">
      {#if !account.signedIn}
        <button class="btn small primary" onclick={signIn}>{t('publish.signIn')}</button>
      {:else}
        {#if entry}
          <button class="btn small raised" disabled={!!working} onclick={stop}>{working === 'unshare' ? t('publish.forms.stopping') : t('publish.forms.stop')}</button>
        {/if}
        {#if !formsWeb.blocked}
          {#if entry}
            <button class="btn small" class:primary={changed} class:raised={!changed} disabled={!!working || !built} onclick={share}>{working === 'share' ? t('publish.updating') : t('publish.update')}</button>
          {:else}
            <button class="btn small primary" disabled={!!working || !built} onclick={share}>{working === 'share' ? t('publish.forms.sharing') : t('publish.forms.share')}</button>
          {/if}
        {/if}
      {/if}
    </div>
  </footer>
</Modal>

<style>
  .name {
    margin: 0 4px 8px;
    font-weight: var(--fw-600);
    overflow-wrap: anywhere;
  }
  .lead {
    margin: 0 4px 12px;
    font-size: var(--fs-body-ui);
    line-height: 1.45;
    color: var(--text-2);
  }
  .notice {
    margin: 0 4px 8px;
    font-size: var(--fs-body-ui);
    line-height: 1.45;
    color: var(--text);
  }
  .note {
    margin: 0 4px 8px;
    font-size: var(--fs-footnote);
    line-height: 1.45;
    color: var(--text-3);
  }
  .note.emphasis {
    color: var(--text);
  }
  .problem {
    margin: 8px 4px 0;
    font-size: var(--fs-footnote);
    line-height: 1.45;
    color: var(--danger);
  }
  .link-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 8px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 0 4px 8px;
    min-height: 32px;
    font-size: var(--fs-body-ui);
  }
  .waiting {
    color: var(--text-2);
  }
  /* The link is for copying by hand too: selectable in a window that otherwise isn't. */
  .url {
    flex: 1;
    min-width: 0;
    padding: 8px 10px;
    border-radius: var(--r-sm);
    background: var(--raised);
    box-shadow: 0 0 0 0.5px var(--hairline);
    font-family: var(--font-mono);
    font-size: var(--fs-footnote);
    color: var(--text);
    user-select: text;
    -webkit-user-select: text;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
