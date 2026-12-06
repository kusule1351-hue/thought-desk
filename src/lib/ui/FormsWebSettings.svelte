<script lang="ts">
  import { onMount } from 'svelte';
  import { formWhyText, formsWeb } from '../forms-web.svelte';
  import { copyLink, openLink } from '../publish.svelte';
  import { ui } from '../ui.svelte';
  import { t } from '../i18n';

  /**
   * Settings → Account, under the published pages: the forms put on the web,
   * each with its link, the answers waiting and Stop sharing. Shown only with
   * the feature on and signed in (SettingsModal.svelte); the list is read when
   * it first shows.
   */
  let problem = $state('');

  onMount(() => void formsWeb.load());

  async function copy(url: string) {
    try {
      await copyLink(url);
      ui.toast(t('publish.copied'));
    } catch (e) {
      console.warn('Forms on the web: could not copy', e);
    }
  }

  async function stop(view: string) {
    const sure = await ui.confirm({
      title: t('publish.forms.stopConfirm.title'),
      message: t('publish.forms.stopConfirm.message'),
      confirmLabel: t('publish.forms.stopConfirm.confirm'),
      danger: true,
    });
    if (!sure) return;
    problem = '';
    try {
      await formsWeb.unshare(view);
      ui.toast(t('publish.forms.stopped'));
    } catch (e) {
      problem = formWhyText(e);
    }
  }
</script>

<h3 class="group-title">
  {t('publish.forms.settings.title')}{#if formsWeb.loaded}<span class="count">{t('publish.settings.count', { count: formsWeb.list.length, limit: formsWeb.limits.forms })}</span>{/if}
</h3>
<div class="group" aria-label={t('publish.forms.settings.title')}>
  {#each formsWeb.list as f (f.view)}
    <div class="group-row stack">
      <div class="row-label">
        {f.title || t('common.untitled')}
        <small>{t('publish.forms.waiting', { count: f.waiting })}</small>
      </div>
      <code class="url" aria-label={t('publish.link')}>{f.url}</code>
      <div class="actions">
        <button class="btn small raised" onclick={() => copy(f.url)}>{t('publish.copy')}</button>
        <button class="btn small raised" onclick={() => openLink(f.url)}>{t('publish.open')}</button>
        <button class="btn small raised danger" disabled={!!formsWeb.working[f.view]} onclick={() => stop(f.view)}>{t('publish.forms.stop')}</button>
      </div>
    </div>
  {:else}
    <div class="group-row">
      <div class="row-label">{formsWeb.failure && !formsWeb.loaded ? t('publish.forms.settings.failed') : formsWeb.loaded ? t('publish.forms.settings.empty') : ''}</div>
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
