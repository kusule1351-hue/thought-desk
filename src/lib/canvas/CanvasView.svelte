<script lang="ts">
  /**
   * A canvas page: its board, filling the pane. The body is read once, held
   * by a CanvasDoc (undo, saving) and, with sync on, bound to the page's
   * synced document the way the page editor is (Editor.svelte): until sync
   * is ready the page is held as plain, so incoming text waits for it.
   *
   * In a build without canvases (the flag off), a canvas page that arrives
   * from another computer shows a quiet note instead of a text editor, which
   * could otherwise rewrite its body.
   */
  import { onMount } from 'svelte';
  import { api } from '../api';
  import { canvasAvailable } from '../canvas-flag';
  import { t } from '../i18n';
  import { store } from '../store.svelte';
  import { syncAvailable } from '../sync/flag';
  import { syncState } from '../sync/state.svelte';
  import type { PageMeta } from '../types';
  import { ui } from '../ui.svelte';
  import Icon from '../components/Icon.svelte';
  import Board from './Board.svelte';
  import { CanvasDoc } from './doc.svelte';
  import { parseBody } from './model';

  let { page }: { page: PageMeta } = $props();

  const available = canvasAvailable();
  let doc = $state.raw<CanvasDoc | null>(null);

  onMount(() => {
    if (!available) return;
    // svelte-ignore state_referenced_locally
    const id = page.id;
    let gone = false;
    let plain = false;
    let made: CanvasDoc | null = null;

    void (async () => {
      try {
        await store.flush();
        const full = await api.getPage(id);
        if (gone) return;
        made = new CanvasDoc(id, parseBody(full.content), full.content);
        if (syncAvailable() && syncState.on && syncState.ready) {
          try {
            const docs = await import('../sync/docs');
            const text = await import('../sync/text');
            const { syncSchema } = await import('../sync/schema');
            const y = await docs.open(id, full.content);
            if (gone) return void (await docs.release(id, y));
            const schema = syncSchema();
            made.bind({
              doc: y,
              write: (json) => void text.diffInto(y, json, schema, 'td-canvas'),
              read: () => text.read(y).json,
              remote: docs.REMOTE,
              release: () => docs.release(id, y),
            });
          } catch (e) {
            console.warn('Sync: this canvas opens without its synced document', e);
            plain = true;
            syncState.holdPlain(id);
          }
        } else if (syncAvailable()) {
          plain = true;
          syncState.holdPlain(id);
        }
        doc = made;
      } catch (e) {
        ui.error(e);
      }
    })();

    const flush = () => made?.flush();
    const flushOnHide = () => document.visibilityState === 'hidden' && flush();
    document.addEventListener('visibilitychange', flushOnHide);
    window.addEventListener('td:flush', flush);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', flushOnHide);
      window.removeEventListener('td:flush', flush);
      void made?.close();
      if (plain) syncState.releasePlain(id);
    };
  });
</script>

{#if !available}
  <div class="unavailable">
    <Icon name="canvas" size={28} />
    <p>{t('canvas.unavailable')}</p>
  </div>
{:else if doc}
  <Board {doc} pageId={page.id} title={page.title} />
{/if}

<style>
  .unavailable {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    height: 100%;
    color: var(--text-3);
    font-size: var(--fs-body-ui);
  }
  .unavailable p {
    max-width: 320px;
    margin: 0;
    text-align: center;
  }
</style>
