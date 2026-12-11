<script lang="ts" module>
  export type Tool = 'select' | 'hand' | 'text' | 'sticky' | 'rect' | 'ellipse' | 'connector';
  /** Buttons that do something at once instead of becoming the tool. */
  export type Action = 'image' | 'video' | 'page' | 'database' | 'link' | 'embed';
</script>

<script lang="ts">
  /**
   * The add-item toolbar: a frosted pill at the bottom centre of the canvas
   * pane. The tool in use is a filled button. One tab stop (roving tabindex):
   * ←/→ move, Home/End jump, Enter or Space picks. The shape button's caret
   * (or ↓) opens Rectangle / Ellipse; the last one used becomes the button.
   */
  import Icon from '../components/Icon.svelte';
  import { t, type TextKey } from '../i18n';
  import { shortcuts, type CanvasShortcut } from '../shortcuts.svelte';
  import { ui } from '../ui.svelte';

  let {
    tool,
    shape,
    onpick,
    onaction,
  }: {
    tool: Tool;
    /** The shape the shape button makes (the last one picked). */
    shape: 'rect' | 'ellipse';
    onpick: (tool: Tool) => void;
    onaction: (action: Action, anchor: HTMLElement) => void;
  } = $props();

  type Button = { id: Tool | Action | 'shape'; icon: string; label: TextKey; key: CanvasShortcut; group: number };
  const BUTTONS: Button[] = [
    { id: 'select', icon: 'cursor', label: 'canvas.tools.select', key: 'canvasSelect', group: 0 },
    { id: 'hand', icon: 'hand', label: 'canvas.tools.hand', key: 'canvasHand', group: 0 },
    { id: 'text', icon: 'text', label: 'canvas.tools.text', key: 'canvasText', group: 1 },
    { id: 'sticky', icon: 'sticky', label: 'canvas.tools.sticky', key: 'canvasSticky', group: 1 },
    { id: 'shape', icon: 'shapes', label: 'canvas.tools.rect', key: 'canvasRect', group: 1 },
    { id: 'connector', icon: 'connector', label: 'canvas.tools.connector', key: 'canvasConnector', group: 1 },
    { id: 'image', icon: 'image', label: 'canvas.tools.image', key: 'canvasImage', group: 2 },
    { id: 'video', icon: 'video', label: 'canvas.tools.video', key: 'canvasVideo', group: 2 },
    { id: 'page', icon: 'page', label: 'canvas.tools.page', key: 'canvasPage', group: 2 },
    { id: 'database', icon: 'database', label: 'canvas.tools.database', key: 'canvasDatabase', group: 2 },
    { id: 'link', icon: 'link', label: 'canvas.tools.link', key: 'canvasLink', group: 2 },
    { id: 'embed', icon: 'browser', label: 'canvas.tools.embed', key: 'canvasEmbed', group: 2 },
  ];

  let focusIndex = $state(0);
  let bar = $state<HTMLDivElement>();

  const ACTIONS: readonly string[] = ['image', 'video', 'page', 'database', 'link', 'embed'];
  const isAction = (id: Button['id']): id is Action => ACTIONS.includes(id);
  const isOn = (b: Button) => (b.id === 'shape' ? tool === 'rect' || tool === 'ellipse' : b.id === tool);
  const labelOf = (b: Button) => (b.id === 'shape' ? t(shape === 'ellipse' ? 'canvas.tools.ellipse' : 'canvas.tools.rect') : t(b.label));
  const keyOf = (b: Button) => shortcuts.label(b.id === 'shape' ? (shape === 'ellipse' ? 'canvasEllipse' : 'canvasRect') : b.key);

  function press(b: Button, el: HTMLElement) {
    if (isAction(b.id)) onaction(b.id, el);
    else if (b.id === 'shape') onpick(shape);
    else onpick(b.id);
  }

  function shapeMenu(el: HTMLElement) {
    ui.openMenuAt(el, [
      { label: t('canvas.tools.rect'), icon: 'square', hint: shortcuts.label('canvasRect'), checked: tool === 'rect', action: () => onpick('rect') },
      { label: t('canvas.tools.ellipse'), icon: 'circle', hint: shortcuts.label('canvasEllipse'), checked: tool === 'ellipse', action: () => onpick('ellipse') },
    ]);
  }

  function onClick(e: MouseEvent, b: Button) {
    const el = e.currentTarget as HTMLElement;
    // The caret: the shape button's bottom-right corner.
    if (b.id === 'shape' && e.detail > 0) {
      const r = el.getBoundingClientRect();
      if (e.clientX > r.right - 12 && e.clientY > r.bottom - 12) return shapeMenu(el);
    }
    press(b, el);
  }

  function onKey(e: KeyboardEvent) {
    const n = BUTTONS.length;
    let next = focusIndex;
    if (e.key === 'ArrowRight') next = (focusIndex + 1) % n;
    else if (e.key === 'ArrowLeft') next = (focusIndex - 1 + n) % n;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && BUTTONS[focusIndex].id === 'shape') {
      e.preventDefault();
      shapeMenu(e.target as HTMLElement);
      return;
    } else return;
    e.preventDefault();
    focusIndex = next;
    (bar?.querySelectorAll<HTMLButtonElement>('button.tool')[next])?.focus();
  }
</script>

<!-- svelte-ignore a11y_interactive_supports_focus -->
<div class="tb popover" role="toolbar" aria-label={t('canvas.tools.label')} aria-orientation="horizontal" bind:this={bar} onkeydown={onKey}>
  {#each BUTTONS as b, i (b.id)}
    {#if i > 0 && BUTTONS[i - 1].group !== b.group}<span class="sep" aria-hidden="true"></span>{/if}
    <button
      class="tool"
      class:on={isOn(b)}
      tabindex={i === focusIndex ? 0 : -1}
      aria-label={labelOf(b)}
      aria-pressed={isAction(b.id) ? undefined : isOn(b)}
      aria-haspopup={b.id === 'shape' || b.id === 'video' ? 'menu' : b.id === 'page' || b.id === 'database' || b.id === 'link' || b.id === 'embed' ? 'dialog' : undefined}
      data-tool={b.id}
      data-tip={labelOf(b)}
      data-tip-key={keyOf(b)}
      onfocus={() => (focusIndex = i)}
      onclick={(e) => onClick(e, b)}
      oncontextmenu={(e) => {
        if (b.id !== 'shape') return;
        e.preventDefault();
        shapeMenu(e.currentTarget);
      }}
    >
      <Icon name={b.icon} size={18} />
      {#if b.id === 'shape'}<span class="caret" aria-hidden="true"></span>{/if}
    </button>
  {/each}
</div>

<style>
  .tb {
    position: absolute;
    bottom: 20px;
    left: 50%;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 2px;
    height: 40px;
    box-sizing: border-box;
    padding: 4px;
    border-radius: var(--r-xl);
    transform: translateX(-50%);
  }
  .tool {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: max(0px, calc(var(--r-xl) - 4px));
    color: var(--text-2);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .tool:hover {
    background: var(--fill);
    color: var(--text);
  }
  .tool.on {
    background: var(--accent);
    color: var(--on-accent);
  }
  .tool:focus-visible {
    outline: 2px solid var(--sel-ink);
    outline-offset: 2px;
  }
  .caret {
    position: absolute;
    right: 3px;
    bottom: 3px;
    width: 0;
    height: 0;
    border-left: 3px solid transparent;
    border-right: 3px solid transparent;
    border-top: 3.5px solid currentColor;
    opacity: 0.55;
  }
  .sep {
    flex: none;
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: var(--separator-strong);
    opacity: 0.7;
  }
  @media (pointer: coarse) {
    .tb {
      height: 52px;
      gap: 4px;
    }
    .tool {
      width: 44px;
      height: 44px;
    }
  }
</style>
