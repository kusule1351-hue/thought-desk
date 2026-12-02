<script lang="ts" module>
  export interface Bar {
    key: string;
    /** Under the bar (may be empty). */
    label: string;
    /** The whole value in words: the tooltip, and what a screen reader says. */
    tip: string;
    /** One number, or two stacked (the second drawn lighter, on top). */
    parts: number[];
    /** The column for now (today, this week): its label is drawn stronger. */
    now?: boolean;
    /** Needs attention (overdue): drawn in the warning colour. */
    warn?: boolean;
    /** Where a label wider than its column hangs from. */
    align?: 'start' | 'end';
    /** As wide as its label and set a little apart: a column that isn't one of the row. */
    fit?: boolean;
  }
</script>

<script lang="ts">
  /**
   * A small bar graph: a column per day or week, one colour, every value
   * written above its bar. Columns share the width evenly.
   */
  import { fmt } from '../i18n/format';

  let { bars, name }: { bars: Bar[]; name: string } = $props();

  const total = (b: Bar) => b.parts.reduce((n, p) => n + p, 0);
  const max = $derived(Math.max(1, ...bars.map(total)));
</script>

<div class="bars" role="list" aria-label={name}>
  {#each bars as b (b.key)}
    {@const sum = total(b)}
    <div class="col" class:now={b.now} class:warn={b.warn} class:fit={b.fit} role="listitem" aria-label={b.tip} data-tip={b.tip}>
      <div class="plot" aria-hidden="true">
        <span class="value">{sum ? fmt.number(sum) : ''}</span>
        <span class="stack" class:none={!sum} style:--share={sum / max}>
          {#each b.parts as p, i (i)}
            {#if p}<span class="part" class:second={i > 0} style:flex-grow={p}></span>{/if}
          {/each}
        </span>
      </div>
      <span class="label" class:start={b.align === 'start'} class:end={b.align === 'end'} aria-hidden="true">{b.label}</span>
    </div>
  {/each}
</div>

<style>
  .bars {
    --plot: 72px;
    display: flex;
    gap: 4px;
  }
  .col {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 4px 0;
    border-radius: var(--r-xs);
    transition: background-color var(--dur-fast) var(--ease);
  }
  .col:hover {
    background: var(--fill);
  }
  .col.fit {
    flex: none;
    padding: 4px 6px;
    margin-right: 4px;
  }
  .fit .stack {
    width: 20px;
  }
  /* The number sits on its bar; the tallest bar fills the plot. */
  .plot {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    align-items: center;
    gap: 4px;
    width: 100%;
    height: calc(var(--plot) + 20px);
  }
  .value {
    font-size: var(--fs-caption);
    line-height: 16px;
    font-weight: var(--fw-600);
    color: var(--text-2);
    font-variant-numeric: tabular-nums;
  }
  .stack {
    display: flex;
    flex-direction: column-reverse;
    gap: 2px;
    width: min(100% - 4px, 20px);
    height: max(3px, calc(var(--plot) * var(--share)));
    border-radius: var(--r-2xs) var(--r-2xs) 0 0;
    overflow: hidden;
    transition: height var(--dur-slow) var(--ease-out);
  }
  /* Nothing that day: a mark on the baseline, so the days still read as a row. */
  .stack.none {
    height: 2px;
    border-radius: 0;
    background: var(--fill-3);
  }
  .part {
    flex: 1 1 0;
    min-height: 2px;
    background: var(--accent);
  }
  .part.second {
    background: var(--text-4);
  }
  .warn .part {
    background: var(--danger);
  }
  .label {
    height: 16px;
    font-size: var(--fs-caption);
    line-height: 16px;
    color: var(--text-3);
    white-space: nowrap;
  }
  .label.start {
    align-self: flex-start;
  }
  .label.end {
    align-self: flex-end;
  }
  .now .label {
    font-weight: var(--fw-600);
    color: var(--text);
  }
  .now .value {
    color: var(--text);
  }
</style>
