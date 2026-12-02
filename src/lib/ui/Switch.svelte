<script lang="ts">
  let { on, label, onchange }: { on: boolean; label: string; onchange: () => void } = $props();
</script>

<button class="switch round" class:on onclick={onchange} role="switch" aria-checked={on} aria-label={label}>
  <span class="knob round"></span>
</button>

<style>
  /* The track is a whole number of real pixels each way and the knob is inset
     by the same whole number on every side (app.css: --dpx, --inset-2), so
     the two share a centre at any display scaling or zoom. The knob moves by
     its left edge, not a transform, so it ends that far from the right edge too. */
  .switch {
    --w: 40px;
    --h: var(--h-xs);
    position: relative;
    flex: none;
    width: var(--w);
    height: var(--h);
    border-radius: var(--r-full);
    --corner-shape: round;
    background: var(--fill-3);
    transition: background-color var(--dur) var(--ease);
  }
  @supports (width: round(1px, 1px)) {
    .switch {
      --w: round(nearest, 40px, var(--dpx));
      --h: round(nearest, var(--h-xs), var(--dpx));
    }
  }
  .knob {
    position: absolute;
    top: var(--inset-2);
    bottom: var(--inset-2);
    left: var(--inset-2);
    aspect-ratio: 1;
    border-radius: 50%;
    --corner-shape: round;
    background: #ffffff;
    box-shadow:
      0 0 0 0.5px rgba(0, 0, 0, 0.04),
      0 2px 4px rgba(0, 0, 0, 0.15),
      0 1px 1px rgba(0, 0, 0, 0.06);
    transition:
      left var(--dur-slow) var(--spring),
      background-color var(--dur) var(--ease);
  }
  .switch.on {
    background: var(--accent);
  }
  .switch.on .knob {
    left: calc(var(--inset-2) + var(--w) - var(--h));
    background: var(--on-accent);
  }
</style>
