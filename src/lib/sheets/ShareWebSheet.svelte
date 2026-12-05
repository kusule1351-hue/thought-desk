<script lang="ts">
  // Share to web: a page of the notes as a public web page. Not published: what
  // it does and who can read it, then Publish. Published: the link, when it was
  // updated, Update (the copy is a snapshot; later edits stay private until
  // then) and Unpublish. publish.svelte.ts does the work.
  import { onMount } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import Modal from '../components/Modal.svelte';
  import { account } from '../account.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import { library } from '../library.svelte';
  import { copyLink, currentDoc, leftOut, openLink, PublishError, publisher, whyText, type LeftOut } from '../publish.svelte';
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

  const close = () => (ui.shareWebSheet = null);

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
      problem = whyText(e);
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

  async function copy(url: string) {
    try {
      await copyLink(url);
      ui.toast(t('publish.copied'));
    } catch (e) {
      console.warn('Share to web: could not copy', e);
    }
  }

  function signIn() {
    close();
    ui.accountSheet = true;
  }

  onMount(() => {
    void (async () => {
      await run(() => publisher.load());
      if (publisher.failure && !publisher.loaded) problem = whyText(new PublishError(publisher.failure));
      // What the web copy leaves out is read from the page as it is now.
      if (!library.loaded) await library.load().catch(() => {});
      left = leftOut(await currentDoc(pageId).catch(() => ({ type: 'doc' })));
    })();
  });
</script>

<Modal onclose={close} width={460} label={t('publish.title')}>
  <header class="modal-head">
    <h2>{t('publish.title')}</h2>
    <button class="icon-btn" onclick={close} aria-label={t('common.actions.close')}><Icon name="x" /></button>
  </header>

  <div class="modal-body">
    {#if !account.signedIn}
      <p class="lead">{t('publish.needAccount')}</p>
    {:else}
      <p class="name">{page?.title || t('common.untitled')}</p>
      {#if entry}
        <div class="link-row">
          <code class="url" aria-label={t('publish.link')}>{entry.url}</code>
          <button class="btn small raised" onclick={() => copy(entry.url)}>{t('publish.copy')}</button>
          <button class="btn small raised" onclick={() => openLink(entry.url)}>{t('publish.open')}</button>
        </div>
        <p class="note">{t('publish.publishedOn', { time: fmt.dateTime(entry.publishedAt) })} · {t('publish.updatedOn', { time: fmt.dateTime(entry.updatedAt) })}</p>
        <p class="note" class:emphasis={changed}>{changed ? t('publish.changed') : t('publish.upToDate')}</p>
      {:else}
        <p class="lead">{t('publish.lead')}</p>
      {/if}
      <p class="notice">{t('publish.notice')}</p>
      {#if leftOutLine}<p class="note">{leftOutLine}</p>{/if}
      {#if skipped}<p class="note">{t('publish.skipped', { count: skipped })}</p>{/if}
      {#if publisher.blocked}<p class="problem" role="alert">{t('publish.errors.blocked')}</p>{/if}
      {#if problem && !(publisher.blocked && problem === t('publish.errors.blocked'))}<p class="problem" role="alert">{problem}</p>{/if}
    {/if}
  </div>

  <footer class="modal-foot">
    <div class="actions">
      {#if !account.signedIn}
        <button class="btn small primary" onclick={signIn}>{t('publish.signIn')}</button>
      {:else}
        {#if entry}
          <button class="btn small raised" disabled={!!working} onclick={unpublish}>{working === 'unpublish' ? t('publish.unpublishing') : t('publish.unpublish')}</button>
        {/if}
        {#if !publisher.blocked}
          {#if entry}
            <button class="btn small" class:primary={changed} class:raised={!changed} disabled={!!working} onclick={publish}>{working === 'publish' ? t('publish.updating') : t('publish.update')}</button>
          {:else}
            <button class="btn small primary" disabled={!!working} onclick={publish}>{working === 'publish' ? t('publish.publishing') : t('publish.publish')}</button>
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
