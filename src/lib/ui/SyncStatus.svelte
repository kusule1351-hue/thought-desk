<script lang="ts">
  /**
   * How sync is doing, in the main pane's nav row beside Back and Forward:
   * a small sign and a few words, quiet, in one colour. Nothing while sync
   * is off (or not available). A click opens Settings → Account, where sync
   * lives. Only what the engine reports (sync/state.svelte.ts).
   */
  import { untrack } from 'svelte';
  import Icon from '../components/Icon.svelte';
  import { syncIndicator } from '../sync/state.svelte';
  import { ui } from '../ui.svelte';

  const now = $derived(syncIndicator());

  /**
   * What shows. A cycle that is over in a moment (most are) leaves "Synced"
   * as it was: "Syncing…" shows once one has gone on for a little while, so
   * the row doesn't flicker (nor a screen reader chatter) on every save.
   */
  let shown = $state(syncIndicator());
  $effect(() => {
    const next = now;
    if (next?.kind === 'ring' && untrack(() => shown)?.kind === 'done') {
      const timer = setTimeout(() => (shown = next), 450);
      return () => clearTimeout(timer);
    }
    shown = next;
  });

  function openSync() {
    ui.settingsSection = 'account';
    ui.settingsOpen = true;
  }
</script>

<div class="sync-status" role="status" aria-live="polite">
  {#if shown}
    <button class="sync" class:attention={shown.kind === 'attention'} data-sync-glyph={shown.kind} data-tip={shown.tip === shown.text ? undefined : shown.tip} onclick={openSync}>
      <span class="sign" aria-hidden="true">
        {#if shown.kind === 'ring'}
          <span class="ring"></span>
        {:else}
          <Icon name={shown.kind === 'done' ? 'check' : shown.kind === 'clock' ? 'clock' : shown.kind === 'full' ? 'storage-full' : 'alert'} size={13} stroke={shown.kind === 'done' ? 2.2 : 2} />
        {/if}
      </span>
      <span class="words">{shown.text}</span>
    </button>
  {/if}
</div>

<style>
  /* It gives up its words before anything else in a narrow pane (they end in …). */
  .sync-status {
    display: flex;
    min-width: 0;
    flex: 0 1 auto;
    margin-left: 6px;
  }
  .sync {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    height: var(--h-xs);
    padding: 0 8px 0 6px;
    border-radius: var(--r-xs);
    font-size: var(--fs-footnote);
    color: var(--text-3);
    white-space: nowrap;
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .sync:hover {
    background: var(--fill);
    color: var(--text-2);
  }
  /* Something needs the person: a little more ink, still no colour of its own. */
  .sync.attention {
    color: var(--text-2);
  }
  .sync.attention:hover {
    color: var(--text);
  }
  .sign {
    flex: none;
    display: grid;
    place-items: center;
    width: 14px;
    height: 14px;
  }
  .words {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* A hairline circle with one arc going round it; still when motion is reduced. */
  .ring {
    box-sizing: border-box;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    --corner-shape: round;
    border: 1.5px solid var(--hairline);
    border-top-color: var(--text-2);
    animation: sync-turn 1s linear infinite;
  }
  @keyframes sync-turn {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .ring {
      animation: none;
    }
  }
</style>
