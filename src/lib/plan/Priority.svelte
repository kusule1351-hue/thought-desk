<script lang="ts">
  /**
   * Priority as three rising bars, as many lit as the level (1 low, 2 medium,
   * 3 high): 14×14, bars 2.6px wide with 1px corners; lit --text-2, unlit --text-4.
   */
  import { t } from '../i18n';

  let { level, size = 14 }: { level: number; size?: number } = $props();
  const label = $derived(level >= 3 ? t('plan.priority.highLabel') : level === 2 ? t('plan.priority.mediumLabel') : t('plan.priority.lowLabel'));
</script>

<svg class="bars" width={size} height={size} viewBox="0 0 14 14" role="img" aria-label={label} data-tip={label}>
  {#each [0, 1, 2] as i (i)}
    <rect x={2 + i * 3.8} y={8.5 - i * 3.5} width="2.6" height={4 + i * 3.5} rx="1" class:on={i < level} />
  {/each}
</svg>

<style>
  .bars {
    flex: none;
    display: block;
  }
  rect {
    fill: var(--text-4);
  }
  rect.on {
    fill: var(--text-2);
  }
</style>
