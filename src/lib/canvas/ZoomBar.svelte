<script lang="ts">
  /**
   * The zoom pill at the bottom right: [−] [100%] [+] | [fit]. The readout
   * opens the zoom menu (steps, fit, selection, snapping, the background).
   * It's the canvas's zoom, not the app's (Ctrl+= still makes everything bigger).
   */
  import Icon from '../components/Icon.svelte';
  import { t } from '../i18n';
  import { fmt } from '../i18n/format';
  import { shortcuts } from '../shortcuts.svelte';

  let {
    zoom,
    onin,
    onout,
    onfit,
    onmenu,
  }: {
    /** The zoom, 0.1 to 4. */
    zoom: number;
    onin: () => void;
    onout: () => void;
    onfit: () => void;
    onmenu: (anchor: HTMLElement) => void;
  } = $props();

  const pct = $derived(fmt.number(zoom, { style: 'percent', maximumFractionDigits: 0 }));
</script>

<div class="zb popover" role="group" aria-label={t('canvas.zoom.label')}>
  <button class="tool" onclick={onout} aria-label={t('canvas.zoom.out')} data-tip={t('canvas.zoom.out')} data-tip-key={shortcuts.label('canvasZoomOut')}><Icon name="minus" size={16} /></button>
  <button class="pct" onclick={(e) => onmenu(e.currentTarget)} aria-haspopup="menu" aria-label={t('canvas.zoom.menu', { zoom: pct })} data-tip={t('canvas.zoom.title')}>{pct}</button>
  <button class="tool" onclick={onin} aria-label={t('canvas.zoom.in')} data-tip={t('canvas.zoom.in')} data-tip-key={shortcuts.label('canvasZoomIn')}><Icon name="plus" size={16} /></button>
  <span class="sep" aria-hidden="true"></span>
  <button class="tool" onclick={onfit} aria-label={t('canvas.zoom.fit')} data-tip={t('canvas.zoom.fit')} data-tip-key={shortcuts.label('canvasZoomFit')}><Icon name="fit" size={16} /></button>
</div>

<style>
  .zb {
    position: absolute;
    right: 20px;
    bottom: 20px;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 2px;
    height: 40px;
    box-sizing: border-box;
    padding: 4px;
    border-radius: var(--r-xl);
  }
  .tool,
  .pct {
    display: grid;
    flex: none;
    place-items: center;
    height: 32px;
    border-radius: max(0px, calc(var(--r-xl) - 4px));
    color: var(--text-2);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .tool {
    width: 32px;
  }
  .pct {
    min-width: 52px;
    padding: 0 6px;
    font-size: var(--fs-ui);
    font-weight: var(--fw-500);
    font-variant-numeric: tabular-nums;
  }
  .tool:hover,
  .pct:hover {
    background: var(--fill);
    color: var(--text);
  }
  .tool:focus-visible,
  .pct:focus-visible {
    outline: 2px solid var(--sel-ink);
    outline-offset: 2px;
  }
  .sep {
    flex: none;
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: var(--separator-strong);
    opacity: 0.7;
  }
  @media (pointer: coarse) {
    .zb {
      height: 52px;
      gap: 4px;
    }
    .tool {
      width: 44px;
      height: 44px;
    }
    .pct {
      height: 44px;
    }
  }
</style>
