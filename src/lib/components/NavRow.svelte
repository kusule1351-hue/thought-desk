<script lang="ts">
  /**
   * A pane's nav row, under its tabs: what comes first (Back and Forward),
   * then what the pane adds (the main one: how sync is doing), and the
   * page's own buttons at the end. A hairline shows once the page scrolls
   * under it. Its empty space drags the window, as the title bar's did.
   */
  import type { Snippet } from 'svelte';

  let { scrolled = false, start, children, end }: { scrolled?: boolean; start?: Snippet; children?: Snippet; end?: Snippet } = $props();
</script>

<div class="pane-nav" class:scrolled data-tauri-drag-region>
  {#if start}<div class="start">{@render start()}</div>{/if}
  {@render children?.()}
  <div class="grow" data-tauri-drag-region></div>
  {#if end}<div class="end" data-tauri-drag-region>{@render end()}</div>{/if}
</div>

<style>
  .pane-nav {
    container-type: inline-size;
    position: relative;
    display: flex;
    align-items: center;
    gap: 4px;
    flex: none;
    height: 40px;
    padding: 0 8px;
    user-select: none;
  }
  .pane-nav::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: var(--dpx);
    background: var(--separator);
    opacity: 0;
    transition: opacity var(--dur) var(--ease);
    pointer-events: none;
  }
  .pane-nav.scrolled::after {
    opacity: 1;
  }
  .start,
  .end {
    flex: none;
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .grow {
    flex: 1;
    align-self: stretch;
    min-width: 8px;
  }
</style>
