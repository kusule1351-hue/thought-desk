<script lang="ts">
  // The public link of a page or form on the web, in a Share to web sheet: one
  // line, cut short with an ellipsis (the whole link is its tooltip, and it can
  // be selected and copied by hand), with Copy and Open as quiet icon buttons.
  import { onDestroy } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { t } from '../i18n';
  import { copyLink, openLink } from '../publish.svelte';
  import { ui } from '../ui.svelte';

  let { url }: { url: string } = $props();

  /** Copied a moment ago: the button shows a check, then goes back. */
  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function copy() {
    try {
      await copyLink(url);
      copied = true;
      clearTimeout(timer);
      timer = setTimeout(() => (copied = false), 1600);
      ui.toast(t('publish.copied'));
    } catch (e) {
      console.warn('Share to web: could not copy', e);
    }
  }

  onDestroy(() => clearTimeout(timer));
</script>

<div class="link">
  <code class="url" aria-label={t('publish.link')} data-tip={url}>{url}</code>
  <button class="icon-btn" class:done={copied} onclick={copy} aria-label={copied ? t('publish.copyDone') : t('publish.copyLink')} data-tip={copied ? t('publish.copyDone') : t('publish.copyLink')}>
    <Icon name={copied ? 'check' : 'copy'} size={15} />
  </button>
  <button class="icon-btn" onclick={() => openLink(url)} aria-label={t('publish.openLink')} data-tip={t('publish.openLink')}>
    <Icon name="external" size={15} />
  </button>
</div>

<style>
  .link {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 36px;
    padding: 0 4px 0 12px;
    border-radius: var(--r-sm);
    background: var(--fill);
  }
  /* Selectable in a window that otherwise isn't, for copying by hand. Exactly
     the characters of the link: no contextual alternates, or Inter draws the
     x in "2x7" as a multiplication sign. */
  .url {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font: inherit;
    font-size: var(--fs-ui);
    font-variant-ligatures: no-contextual;
    color: var(--text-2);
    cursor: text;
    user-select: text;
    -webkit-user-select: text;
  }
  .icon-btn:hover:not(:disabled) {
    background: var(--fill-2);
  }
  .icon-btn.done {
    color: var(--text);
  }
</style>
