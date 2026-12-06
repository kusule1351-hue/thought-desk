<script lang="ts">
  // The top of a Share to web sheet: what is shared (its icon and name, the
  // subject of the sheet) and under it one quiet line on where it stands. The
  // whole story (when it was published, when it was last updated) is the line's
  // tooltip, and is read out after it.
  import type { Snippet } from 'svelte';

  let {
    name,
    status,
    tone,
    detail = '',
    icon,
  }: {
    name: string;
    status: string;
    /** Not on the web; on the web as it is here; on the web, with changes not there yet. */
    tone: 'off' | 'live' | 'changed';
    detail?: string;
    icon: Snippet;
  } = $props();
</script>

<div class="head">
  <span class="glyph">{@render icon()}</span>
  <div class="text">
    <p class="name">{name}</p>
    <p class="status" class:off={tone === 'off'} class:changed={tone === 'changed'} data-tip={detail || undefined}>
      <span class="dot" aria-hidden="true"></span>
      <span class="words">{status}</span>
      {#if detail}<span class="said">{detail}</span>{/if}
    </p>
  </div>
</div>

<style>
  .head {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0 0 20px;
  }
  .glyph {
    flex: none;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--r-md);
    background: var(--fill);
    color: var(--text-2);
    font-size: 22px;
    line-height: 1;
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    margin: 0;
    font-size: var(--fs-callout);
    line-height: 20px;
    font-weight: var(--fw-600);
    color: var(--text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .status {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin: 0;
    font-size: var(--fs-footnote);
    line-height: 16px;
    color: var(--text-3);
  }
  .words {
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dot {
    flex: none;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    --corner-shape: round;
    background: currentColor;
  }
  .status.off .dot {
    background: transparent;
    box-shadow: inset 0 0 0 1px currentColor;
  }
  .status.changed {
    color: var(--text);
    font-weight: var(--fw-500);
  }
  /* What screen readers are told after the line, out of sight. */
  .said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
