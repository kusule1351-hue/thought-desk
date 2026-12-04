<script lang="ts">
  /**
   * Dropping a dragged page (from the sidebar, or a pane's tab) into split
   * view. Nothing shows until the pointer is over the page area; then the
   * layout makes room (split.preview: the page slides aside for a new side,
   * or the card to be replaced settles back) and an outline with a small
   * label marks where the page will land. The layer also keeps drops out of
   * the editor, which would paste the page's name as text.
   *
   * A sidebar page comes with the browser's drag and drop (dragover, drop).
   * A tab is dragged with pointer events (tab-drag.svelte.ts), which only
   * say where the pointer is (drag.at): the same targets and outline follow
   * it, and the tab's drag reads split.preview to know where it was let go.
   */
  import { untrack } from 'svelte';
  import Icon from './Icon.svelte';
  import { drag, endDrag } from './TreeItem.svelte';
  import { split } from '../split.svelte';
  import { store } from '../store.svelte';
  import { t } from '../i18n';

  let { tiled, narrow }: { tiled: boolean; narrow: boolean } = $props();

  type Target = 'main' | 'side';
  let layer = $state<HTMLDivElement>();
  let target = $state<Target | null>(null);
  let ghost = $state({ left: 0, top: 0, width: 0, height: 0 });

  const page = $derived(drag.id ? store.byId.get(drag.id) : undefined);
  const label = $derived(
    target === 'main'
      ? drag.from === 'side'
        ? t('shell.splitDrop.moveHere')
        : t('shell.splitDrop.openHere')
      : drag.from === 'main' || (drag.id === store.currentId && store.view === 'page')
        ? t('shell.splitDrop.moveToSide')
        : t('shell.splitDrop.openBeside'),
  );

  /** Where the pointer is, which side that means, and the outline of where the page would go. */
  function locate(e: { clientX: number; clientY: number }) {
    const panes = layer?.parentElement;
    if (!panes) return null;
    const box = panes.getBoundingClientRect();
    const x = e.clientX - box.left;
    const inset = 10;
    let want: Target;
    let rect: DOMRect | { left: number; top: number; width: number; height: number };
    if (tiled) {
      // The outline hugs the pane to be replaced (its card and the tabs on it) as it eases back.
      const sideEl = panes.querySelector<HTMLElement>(':scope > .side');
      const mainEl = panes.querySelector<HTMLElement>(':scope > .main-pane');
      const sideBox = sideEl?.getBoundingClientRect();
      want = sideBox && e.clientX >= sideBox.left - 5 ? 'side' : 'main';
      const r = (want === 'side' ? sideBox : mainEl?.getBoundingClientRect()) ?? box;
      rect = { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height };
    } else {
      want = !narrow && x > box.width / 2 ? 'side' : 'main';
      const w = box.width - inset * 2;
      // The page alone fills the area; beside it takes the split's share.
      const sideW = Math.round(w * split.ratio);
      rect =
        want === 'side'
          ? { left: box.width - inset - sideW, top: inset, width: sideW, height: box.height - inset * 2 }
          : { left: inset, top: inset, width: w, height: box.height - inset * 2 };
    }
    // Nothing to do dropping a page back where it came from.
    if ((want === 'main' && drag.from === 'main') || (want === 'side' && drag.from === 'side')) return null;
    return { want, rect };
  }

  /** The pointer is at (e.clientX, e.clientY): mark the side it would drop on. */
  function hover(e: { clientX: number; clientY: number }) {
    const hit = locate(e);
    target = hit?.want ?? null;
    split.preview = target;
    if (hit) ghost = { left: hit.rect.left, top: hit.rect.top, width: hit.rect.width, height: hit.rect.height };
    return hit;
  }

  function ondragover(e: DragEvent) {
    e.preventDefault();
    const hit = hover(e);
    if (e.dataTransfer) e.dataTransfer.dropEffect = hit ? 'move' : 'none';
  }

  // A tab dragged with the pointer: follow where it says the pointer is (once the layer is there to measure from).
  let following = false;
  $effect(() => {
    const at = drag.at;
    const ready = !!layer;
    untrack(() => {
      if (at && ready) {
        following = true;
        hover({ clientX: at.x, clientY: at.y });
      } else if (following) {
        following = false;
        target = null;
        split.preview = null;
      }
    });
  });

  function ondrop(e: DragEvent) {
    e.preventDefault();
    const hit = locate(e);
    const { id, from } = drag;
    target = null;
    split.preview = null;
    endDrag();
    if (id && hit) split.drop(id, from, hit.want);
  }
</script>

<!-- However a drag ends (dropped elsewhere, Esc), the layer goes. -->
<svelte:window ondragend={() => ((split.preview = null), drag.id && endDrag())} />

{#if page}
  <div
    class="layer"
    bind:this={layer}
    role="region"
    aria-label={t('shell.splitDrop.label', { title: page.title || t('common.untitled') })}
    {ondragover}
    ondragleave={(e) => {
      if (layer?.contains(e.relatedTarget as Node)) return;
      target = null;
      split.preview = null;
    }}
    {ondrop}
  >
    <div
      class="ghost"
      class:shown={!!target}
      style:left="{ghost.left}px"
      style:top="{ghost.top}px"
      style:width="{ghost.width}px"
      style:height="{ghost.height}px"
    >
      <div class="pill">
        <Icon name={target === 'side' ? 'split' : 'page'} size={14} />
        <span class="verb">{label}</span>
        <span class="name">{page.title || t('common.untitled')}</span>
      </div>
    </div>
  </div>
{/if}

<style>
  .layer {
    position: absolute;
    inset: 0;
    z-index: 20;
  }
  /* Where the page will go: a soft tinted outline, never a slab. */
  .ghost {
    position: absolute;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    /* The label sits at the top of the card, clear of the pane's tabs. */
    padding-top: calc(var(--titlebar-h) + 16px);
    border-radius: var(--r-lg);
    background: color-mix(in srgb, var(--accent) 6%, transparent);
    box-shadow:
      inset 0 0 0 1.5px color-mix(in srgb, var(--accent) 38%, transparent),
      0 0 0 4px color-mix(in srgb, var(--accent) 7%, transparent);
    opacity: 0;
    transform: scale(0.985);
    pointer-events: none;
    transition:
      left 200ms var(--ease-out),
      top 200ms var(--ease-out),
      width 200ms var(--ease-out),
      height 200ms var(--ease-out),
      opacity 140ms var(--ease),
      transform 200ms var(--ease-out);
  }
  .ghost.shown {
    opacity: 1;
    transform: none;
  }
  .pill {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    max-width: calc(100% - 32px);
    height: 30px;
    padding: 0 13px 0 10px;
    border-radius: var(--r-full);
    --corner-shape: round;
    background: var(--bg-elevated);
    box-shadow:
      0 0 0 0.5px var(--hairline),
      0 4px 14px -4px rgb(0 0 0 / 0.18);
    font-size: var(--fs-ui);
    color: var(--text-2);
    white-space: nowrap;
  }
  .verb {
    font-weight: var(--fw-600, 600);
    color: var(--text);
  }
  .name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    color: var(--text-3);
  }
  .name::before {
    content: '·';
    margin-right: 7px;
  }
  @media (prefers-reduced-motion: reduce) {
    .ghost {
      transition: opacity 80ms linear;
    }
  }
</style>
