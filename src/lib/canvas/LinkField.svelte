<script lang="ts" module>
  export type LinkMode = 'link' | 'embed' | 'video';
</script>

<script lang="ts">
  /**
   * A web address for a card (new, or edited): the address and an optional
   * title. Nothing is fetched from the web: without a title a card shows the
   * address's host (or the site's name). The mode says what the card is:
   * - `link`: any web or mail address, a link card;
   * - `embed`: an address a card can show inside itself (providers.ts);
   * - `video`: a YouTube, Vimeo or Loom video's address, shown as an embed.
   */
  import Popover from '../db/Popover.svelte';
  import Icon from '../components/Icon.svelte';
  import { t } from '../i18n';
  import { normalizeUrl } from './model';
  import { embedFor } from './providers';

  let {
    anchor,
    url = '',
    title = '',
    mode = 'link',
    onsubmit,
    onclose,
  }: {
    anchor: Element | DOMRect;
    url?: string;
    title?: string;
    mode?: LinkMode;
    onsubmit: (link: { url: string; title: string }) => void;
    onclose: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let address = $state(url);
  // svelte-ignore state_referenced_locally
  let name = $state(title);

  const href = $derived.by(() => {
    if (mode === 'link') return normalizeUrl(address);
    const e = embedFor(address);
    return e && (mode === 'embed' || e.plays) ? e.url : '';
  });
  /** Something typed that this kind of card can't take. */
  const wrong = $derived(mode !== 'link' && !!address.trim() && !href);
  const label = $derived(mode === 'video' ? t('canvas.embed.videoTitle') : mode === 'embed' ? t('canvas.embed.title') : t('canvas.link.title'));
  const placeholder = $derived(mode === 'video' ? t('canvas.embed.videoAddress') : mode === 'embed' ? t('canvas.embed.address') : t('canvas.link.address'));
  const place = $derived(mode === 'video' ? t('canvas.embed.placeVideo') : mode === 'embed' ? t('canvas.embed.place') : t('canvas.link.place'));

  function submit(e: Event) {
    e.preventDefault();
    if (href) onsubmit({ url: href, title: name.trim() });
  }
</script>

<Popover {anchor} {onclose} width={320} {label}>
  <form class="link" onsubmit={submit}>
    <div class="field">
      <Icon name={mode === 'video' ? 'play' : mode === 'embed' ? 'browser' : 'globe'} size={15} />
      <!-- svelte-ignore a11y_autofocus -->
      <input
        type="text"
        bind:value={address}
        {placeholder}
        aria-label={placeholder}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? 'canvas-link-wrong' : undefined}
        autofocus
        spellcheck="false"
      />
    </div>
    {#if wrong}<p class="wrong" id="canvas-link-wrong">{mode === 'video' ? t('canvas.embed.notVideo') : t('canvas.embed.notEmbeddable')}</p>{/if}
    <div class="field">
      <Icon name="text" size={15} />
      <input type="text" bind:value={name} placeholder={t('canvas.link.name')} aria-label={t('canvas.link.name')} />
    </div>
    <div class="actions">
      <button type="button" class="btn small" onclick={onclose}>{t('common.actions.cancel')}</button>
      <button type="submit" class="btn small primary" disabled={!href}>{url ? t('common.actions.save') : place}</button>
    </div>
  </form>
</Popover>

<style>
  .link {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 4px;
  }
  .field {
    color: var(--text-3);
  }
  .field input {
    color: var(--text);
  }
  .wrong {
    margin: 0 4px;
    font-size: var(--fs-footnote);
    color: var(--text-2);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 2px;
  }
</style>
