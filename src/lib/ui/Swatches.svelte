<script lang="ts">
  import Icon from '../components/Icon.svelte';
  import { PALETTE } from '../colors';
  import { t } from '../i18n';

  let {
    value,
    onchange,
    keys,
    auto,
    label = t('library.controls.color'),
    custom,
  }: {
    value: string;
    onchange: (key: string) => void;
    /** Limit to these keys (accent colours); defaults to the label palette. */
    keys?: { key: string; label: string }[];
    /** Offer an "automatic" swatch (e.g. "Use course color") with this label. */
    auto?: string;
    label?: string;
    /** Offer a "Custom" swatch (key "custom") showing this colour. */
    custom?: string;
  } = $props();

  const list = $derived(keys ?? PALETTE);
</script>

<div class="swatches" role="radiogroup" aria-label={label}>
  {#if auto}
    <button class="sw auto round" class:on={value === ''} role="radio" aria-checked={value === ''} aria-label={auto} data-tip={auto} onclick={() => onchange('')}>
      <Icon name="sparkle" size={12} stroke={2.2} />
    </button>
  {/if}
  {#each list as c (c.key)}
    <button
      class="sw round"
      class:on={value === c.key}
      style:--sw={c.key === 'graphite' ? 'var(--ink)' : `var(--c-${c.key})`}
      role="radio"
      aria-checked={value === c.key}
      aria-label={c.label}
      data-tip={c.label}
      onclick={() => onchange(c.key)}
    ></button>
  {/each}
  {#if custom}
    <button
      class="sw custom round"
      class:on={value === 'custom'}
      style:--sw={custom}
      role="radio"
      aria-checked={value === 'custom'}
      aria-label={t('library.controls.custom')}
      data-tip={t('library.controls.customColor')}
      onclick={() => onchange('custom')}
    ></button>
  {/if}
</div>

<style>
  /* A narrow menu wraps the row, so each swatch stays round. */
  .swatches {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .sw {
    position: relative;
    display: grid;
    place-items: center;
    flex: none;
    width: var(--h-xs);
    height: var(--h-xs);
    border-radius: 50%;
    --corner-shape: round;
    background: var(--sw);
    box-shadow: inset 0 0 0 0.5px rgba(0, 0, 0, 0.12);
    transition: transform var(--dur-fast) var(--ease);
  }
  .sw:hover {
    transform: scale(1.08);
  }
  .sw:active {
    transform: scale(0.94);
  }
  /* The selected swatch gets a ring with a gap, like macOS. The ring is the
     swatch's own outline, so the two share a centre at any zoom or display
     scale; a separate layer snaps to the pixel grid by itself and drifts. */
  .sw.on {
    outline: 2px solid var(--sw);
    outline-offset: 4px;
  }
  /* With the keyboard on it too, the focus ring sits inside the gap. */
  .sw.on:focus-visible {
    box-shadow: 0 0 0 2px var(--focus);
  }
  .auto {
    --sw: var(--fill-2);
    color: var(--text-2);
    box-shadow: none;
  }
  /* A rainbow ring around the custom colour. The 12px dot and the 2px gap
     around it are painted in the swatch's own background, so dot, gap and
     ring share a centre at any zoom or display scale (a separate element
     snaps to the pixel grid by itself and drifts). Each edge fades over one
     real pixel, which is what smooths it. */
  .custom {
    --e: calc(var(--dpx) / 2);
    background:
      radial-gradient(
        circle closest-side,
        var(--sw) calc(6px - var(--e)),
        var(--bg-grouped) calc(6px + var(--e)) calc(8px - var(--e)),
        transparent calc(8px + var(--e))
      ),
      conic-gradient(
        oklch(0.72 0.17 0),
        oklch(0.72 0.17 60),
        oklch(0.72 0.17 120),
        oklch(0.72 0.17 180),
        oklch(0.72 0.17 240),
        oklch(0.72 0.17 300),
        oklch(0.72 0.17 360)
      );
  }
  .auto.on {
    outline-color: var(--text-3);
  }
</style>
