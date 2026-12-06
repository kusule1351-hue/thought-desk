<script lang="ts" generics="T extends string | number">
  import Icon from '../components/Icon.svelte';
  import { fmt } from '../i18n/format';

  let {
    options,
    value,
    onchange,
    label,
    iconOnly = false,
    tabs,
    fill = false,
    plain = false,
    oncontext,
  }: {
    /** `count`: a number after the label (none at 0), with `countTip` as its tooltip. */
    options: { value: T; label: string; icon?: string; count?: number; countTip?: string }[];
    value: T;
    onchange: (value: T) => void;
    label: string;
    /**
     * Show only icons (labels become tooltips). `'auto'`: labels while every
     * one fits in its segment's share of the width (made for `fill`), icons
     * with tooltips once one wouldn't, whatever the language.
     */
    iconOnly?: boolean | 'auto';
    /**
     * Tabs rather than a choice: a tablist whose tabs switch what the tabpanel
     * `panel` (its id) shows. It is one stop for Tab; the arrow keys, Home and
     * End move along it and choose as they go. The tabs' ids are `{id}-{value}`.
     */
    tabs?: { id: string; panel: string };
    /** Equal segments across the whole width. */
    fill?: boolean;
    /** No track: separate buttons, the chosen one filled like a chosen sidebar row. */
    plain?: boolean;
    /** A right-click on a segment. */
    oncontext?: (value: T, e: MouseEvent) => void;
  } = $props();

  let bar = $state<HTMLElement>();
  let squeezed = $state(false);
  const compact = $derived(iconOnly === true || (iconOnly === 'auto' && squeezed));
  /** The tab Tab lands on: the chosen one, or the first while none is. */
  const focusable = $derived(options.some((o) => o.value === value) ? value : options[0]?.value);

  /**
   * For `iconOnly: 'auto'`: does the widest segment, icon, label and padding,
   * fit its share? Measured the same way with or without labels showing (a
   * hidden label keeps its width), so it never flips back and forth.
   */
  function measure(el: HTMLElement) {
    const buttons = [...el.children] as HTMLElement[];
    if (!buttons.length) return;
    const s = getComputedStyle(el);
    const gap = parseFloat(s.columnGap) || 0;
    const room = (el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight) - gap * (buttons.length - 1)) / buttons.length;
    const need = Math.max(
      ...buttons.map((b) => {
        const bs = getComputedStyle(b);
        const icon = b.querySelector('svg');
        const text = b.querySelector<HTMLElement>('.text');
        return parseFloat(bs.paddingLeft) + parseFloat(bs.paddingRight) + (icon ? icon.getBoundingClientRect().width + (parseFloat(bs.columnGap) || 0) : 0) + (text?.scrollWidth ?? 0);
      }),
    );
    squeezed = need > room + 0.5;
  }

  $effect(() => {
    const el = bar;
    if (iconOnly !== 'auto' || !el) return;
    // Again when the segments or their words change (another language, a segment hidden).
    void options.map((o) => o.label);
    measure(el);
    const ro = new ResizeObserver(() => measure(el));
    ro.observe(el);
    return () => ro.disconnect();
  });

  /** Tabs: left and right (mirrored right to left) go round, Home and End go to the ends. */
  function onkeydown(e: KeyboardEvent, i: number) {
    if (!tabs) return;
    const n = options.length;
    const back = bar && getComputedStyle(bar).direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
    const ahead = back === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft';
    const to = e.key === ahead ? (i + 1) % n : e.key === back ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    onchange(options[to].value);
    document.getElementById(`${tabs.id}-${options[to].value}`)?.focus();
  }
</script>

<div
  class="segmented"
  class:icon-only={compact}
  class:fill
  class:plain
  role={tabs ? 'tablist' : 'radiogroup'}
  aria-label={label}
  bind:this={bar}
>
  {#each options as o, i (o.value)}
    {@const on = value === o.value}
    <button
      class:on
      role={tabs ? 'tab' : 'radio'}
      id={tabs ? `${tabs.id}-${o.value}` : undefined}
      aria-controls={tabs?.panel}
      aria-selected={tabs ? on : undefined}
      aria-checked={tabs ? undefined : on}
      tabindex={tabs ? (o.value === focusable ? 0 : -1) : undefined}
      aria-label={compact ? o.label : undefined}
      data-tip={compact ? o.label : undefined}
      onclick={() => onchange(o.value)}
      onkeydown={(e) => onkeydown(e, i)}
      oncontextmenu={oncontext ? (e) => oncontext(o.value, e) : undefined}
    >
      {#if o.icon}<Icon name={o.icon} size={14} stroke={2} />{/if}
      {#if iconOnly !== true}<span class="text">{o.label}</span>{/if}
      {#if !compact && o.count}<span class="count" data-tip={o.countTip}>{fmt.number(o.count, { useGrouping: false })}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .segmented {
    display: flex;
    flex: none;
    /* A 32px control, like buttons and fields. The segments fill it less the
       same whole number of real pixels on every side (app.css: --inset-2),
       so the chosen one sits dead centre at any display scaling or zoom. */
    height: var(--h-md);
    padding: var(--inset-2);
    border-radius: var(--r-sm);
    background: var(--fill-2);
  }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 0 12px;
    /* Concentric: the track's radius less its padding. */
    border-radius: var(--r-segment);
    font-size: var(--fs-ui);
    font-weight: var(--fw-500);
    color: var(--text-2);
    white-space: nowrap;
    transition:
      background-color var(--dur) var(--ease),
      color var(--dur) var(--ease),
      box-shadow var(--dur) var(--ease);
  }
  .icon-only:not(.fill) button {
    width: 32px;
    padding: 0;
  }
  button:hover:not(.on) {
    color: var(--text);
  }
  button.on {
    background: var(--knob);
    color: var(--text);
    box-shadow:
      0 0 0 0.5px var(--hairline),
      var(--shadow-sm);
  }
  /* Equal segments across the width. A label that is hidden (icons only)
     keeps its width out of the flow, so it can still be measured. */
  .fill {
    width: 100%;
  }
  .fill button {
    position: relative;
    flex: 1 1 0;
    min-width: 0;
    overflow: hidden;
  }
  .text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .icon-only .text {
    position: absolute;
    visibility: hidden;
    pointer-events: none;
  }

  /* Plain: no track, separate buttons at the sidebar's 2px rhythm; the chosen
     one gets the fill of a chosen sidebar row, no lift and no accent. */
  .plain {
    gap: 2px;
    height: var(--h-sm);
    padding: 0;
    border-radius: 0;
    background: none;
  }
  .plain button {
    /* Snugger than in a track: the labels fit a narrower sidebar. */
    padding: 0 8px;
    border-radius: var(--r-sm);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .plain button:hover:not(.on) {
    background: var(--fill);
  }
  .plain button:active:not(.on) {
    background: var(--fill-2);
  }
  .plain button.on {
    background: var(--fill-2);
    box-shadow: none;
  }
  /* The keyboard's ring inside the button, as on the sidebar's rows. */
  .plain button:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 1.5px var(--focus);
  }

  /* A count after the label, quieter than it, as in the sidebar. */
  .count {
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-3);
    font-variant-numeric: tabular-nums;
  }
  button.on .count {
    color: var(--text-2);
  }
</style>
