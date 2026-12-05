<script lang="ts">
  import { onMount } from 'svelte';
  import { copyLink, openLink, publisher, whyText } from '../publish.svelte';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';

  /**
   * Settings → Account, under sync: the pages published to the web, each with
   * its link, when it was updated and Unpublish. Shown only with the feature on
   * and signed in (SettingsModal.svelte); the list is read when it first shows.
   */
  let problem = $state('');

  onMount(() => void publisher.load());

  async function copy(url: string) {
    try {
      await copyLink(url);
      ui.toast(t('publish.copied'));
    } catch (e) {
      console.warn('Published pages: could not copy', e);
    }
  }

  async function unpublish(page: string) {
    const sure = await ui.confirm({
      title: t('publish.unpublishConfirm.title'),
      message: t('publish.unpublishConfirm.message'),
      confirmLabel: t('publish.unpublishConfirm.confirm'),
      danger: true,
    });
    if (!sure) return;
    problem = '';
    try {
      await publisher.unpublish(page);
      ui.toast(t('publish.unpublished'));
    } catch (e) {
      problem = whyText(e);
    }
  }
</script>

<h3 class="group-title">
  {t('publish.settings.title')}{#if publisher.loaded}<span class="count">{t('publish.settings.count', { count: publisher.list.length, limit: publisher.limits.pages })}</span>{/if}
</h3>
<div class="group" aria-label={t('publish.settings.title')}>
  {#each publisher.list as p (p.page)}
    <div class="group-row stack">
      <div class="row-label">
        {p.title || t('common.untitled')}
        <small>{t('publish.updatedOn', { time: fmt.dateTime(p.updatedAt) })}</small>
      </div>
      <code class="url" aria-label={t('publish.link')}>{p.url}</code>
      <div class="actions">
        <button class="btn small raised" onclick={() => copy(p.url)}>{t('publish.copy')}</button>
        <button class="btn small raised" onclick={() => openLink(p.url)}>{t('publish.open')}</button>
        <button class="btn small raised danger" disabled={!!publisher.working[p.page]} onclick={() => unpublish(p.page)}>{t('publish.unpublish')}</button>
      </div>
    </div>
  {:else}
    <div class="group-row">
      <div class="row-label">{publisher.failure && !publisher.loaded ? t('publish.settings.failed') : publisher.loaded ? t('publish.settings.empty') : ''}</div>
    </div>
  {/each}
  {#if problem}
    <div class="group-row"><span class="problem" role="alert">{problem}</span></div>
  {/if}
</div>

<style>
  .count {
    color: var(--text-3);
  }
  .url {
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
  .danger {
    color: var(--danger);
  }
  .problem {
    font-size: var(--fs-footnote);
    color: var(--danger);
  }
</style>
