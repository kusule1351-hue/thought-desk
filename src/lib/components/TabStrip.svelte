<script lang="ts" module>
  /** One tab as a strip shows it. */
  export interface StripTab {
    id: string;
    title: string;
    /** An icon's name, for a place without an icon of its own. */
    icon: string;
    /** The page's own icon (an emoji or a picked icon), if it has one. */
    pageIcon?: string;
    /** The assistant's face stands in for the icon. */
    face?: boolean;
    /** A live session (writing together) is on in it. */
    live?: boolean;
    /** The page it shows: dragged off the row, it can go to the other pane. */
    pageId?: string;
    /** It shows a canvas: the active tab takes the board's colour. */
    canvas?: boolean;
  }
</script>

<script lang="ts">
  /**
   * A pane's row of tabs, at the top of its column. The active tab is the
   * top of its page pulled up into the strip: the page's own colour, flat,
   * with well-rounded shoulders and soft inward curves where it meets the
   * strip, and no line anywhere: the page and its tab are one sheet, so it's
   * clear which page a tab belongs to. A faint shadow, cast only onto the
   * strip, lifts it a little. The others sit on the recessed strip, split by
   * short lines. After the tabs, a + for a new tab in this pane. The strip's
   * empty space drags the window; the tabs don't: they're dragged along the
   * row, or to the other pane (tab-drag.svelte.ts).
   */
  import { untrack, type Snippet } from 'svelte';
  import { cubicOut } from 'svelte/easing';
  import Icon from './Icon.svelte';
  import PageIcon from './PageIcon.svelte';
  import Face from '../assistant/ui/Face.svelte';
  import { face } from '../assistant/face.svelte';
  import { landing, pressTab, strips, tabDrag, tookClick, type Pane } from '../tab-drag.svelte';
  import { t } from '../i18n';

  let {
    pane,
    tabs,
    activeId,
    label,
    closable = true,
    closeLabel,
    closeKey,
    addLabel,
    addKey,
    reserve = 0,
    dim = false,
    onactivate,
    onclose,
    onadd,
    onmove,
    status,
    lead,
  }: {
    /** Which pane's tabs these are. */
    pane: Pane;
    tabs: StripTab[];
    activeId: string;
    /** The tab list's name, for screen readers. */
    label: string;
    /** Whether a tab can be closed (the last tab of the main pane can't). */
    closable?: boolean;
    closeLabel: string;
    closeKey?: string;
    addLabel: string;
    addKey?: string;
    /** Room kept free at the right for the window's buttons, in px (App.svelte). */
    reserve?: number;
    /** The pane isn't the one in use (split view): its active tab is quieter. */
    dim?: boolean;
    onactivate: (id: string) => void;
    onclose: (id: string) => void;
    onadd: () => void;
    /** A tab dragged to place `to` along the row. */
    onmove?: (id: string, to: number) => void;
    /** Said politely to screen readers (a tab moved). */
    status?: string;
    /** Buttons before the tabs (the sidebar's, while it's hidden). */
    lead?: Snippet;
  } = $props();

  let list: HTMLDivElement;

  // Dragging knows each pane's row, to open a gap in it or slide its tabs.
  $effect(() => {
    const mine = list;
    strips[pane] = mine;
    return () => {
      if (strips[pane] === mine) delete strips[pane];
    };
  });

  /** The other pane's tab is being dragged over this row: it widens by a tab for the gap opening in it (as far as there's room). */
  const incoming = $derived(tabDrag.parting === pane && tabDrag.pane !== pane);

  /** A tab has just closed: the row narrows as it shrinks away (below). */
  let fewer = $state(false);
  let count = 0;
  $effect.pre(() => {
    const n = tabs.length;
    untrack(() => {
      fewer = n < count;
      count = n;
    });
  });

  /** The tabs' order, so moving one keeps it in view too. */
  const order = $derived(tabs.map((tab) => tab.id).join(' '));

  // More tabs than fit scroll sideways: keep the active one in view, also
  // once a tab that's opening or closing beside it has its full width.
  function keepActiveInView() {
    tabEl(activeId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  $effect(() => {
    void activeId;
    void order;
    queueMicrotask(keepActiveInView);
  });

  /** A mouse wheel scrolls the tabs sideways. */
  function onWheel(e: WheelEvent) {
    if (!e.deltaY || list.scrollWidth <= list.clientWidth) return;
    e.preventDefault();
    list.scrollLeft += e.deltaY;
  }

  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Switching tabs, the open tab's sheet glides from the tab that was open to
  // the one now open (eased out, no bounce), its feet and shadow with it, and
  // the new tab's own sheet takes over where it lands. It heads for where
  // that tab will be once the row has settled (one growing in, or the others
  // closing up after one that closed), and it scrolls with the row (it's in
  // it). Not on first showing, not while a tab is dragged or dropped, and not
  // for reduced motion: there it's simply there.
  /** How long it takes (the strip's --tab-glide). */
  const glideMs = () => parseFloat(getComputedStyle(list).getPropertyValue('--tab-glide')) || 220;
  type Box = { left: number; width: number };
  let glider: HTMLSpanElement;
  let gliding = $state(false);
  /** The tabs it passes over: their lines and hover pills, drawn over it, wait until it has. */
  let swept = $state<string[]>([]);
  /** Where the sheet is now while it glides; where it starts from, read before the row changes. */
  let at: Box | null = null;
  let from: Box | null = null;
  let frame = 0;
  /** The tab shown open, by id: a closing tab keeps its look (and its class) as it shrinks away. */
  let openId = '';
  const tabEl = (id: string) => (id ? list?.querySelector<HTMLElement>(`:scope > .tab[data-tab="${CSS.escape(id)}"]`) : null);

  /** A tab's place in the row's own space (scrolled with it, at the row's own zoom). */
  function boxOf(el: Element): Box {
    const row = list.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const k = row.width / list.offsetWidth || 1;
    return { left: (r.left - row.left) / k + list.scrollLeft, width: r.width / k };
  }
  /** Tabs growing in, and where each will be at full size (measured as it starts: grow). */
  const arriving = new WeakMap<Element, Box>();
  /**
   * Where a tab is headed: where it will be once the tabs opening and closing
   * around it have settled. The sheet glides there, not after the tab as it's
   * pushed about: closing the open tab, the next one slides into its place,
   * and the sheet simply stays put while it does.
   */
  function settled(el: Element): Box {
    const full = arriving.get(el);
    if (full) return full;
    const b = boxOf(el);
    const open = new Set(tabs.map((tab) => tab.id));
    for (const x of list.querySelectorAll<HTMLElement>(':scope > .tab')) {
      if (open.has(x.dataset.tab ?? '')) continue;
      const gone = boxOf(x);
      if (gone.left < b.left) b.left -= gone.width;
    }
    return b;
  }
  const near = (a: Box, b: Box) => Math.abs(a.left - b.left) < 0.5 && Math.abs(a.width - b.width) < 0.5;
  function put(box: Box) {
    at = box;
    glider.style.transform = `translateX(${box.left}px)`;
    glider.style.width = `${box.width}px`;
  }
  function glide(start: Box, to: HTMLElement) {
    cancelAnimationFrame(frame);
    const end = settled(to);
    if (near(start, end) && near(end, boxOf(to))) return land();
    const foot = parseFloat(getComputedStyle(list).paddingLeft) || 0;
    const lo = Math.min(start.left, end.left) - foot;
    const hi = Math.max(start.left + start.width, end.left + end.width) + foot;
    swept = Array.from(list.querySelectorAll<HTMLElement>(':scope > .tab'))
      .filter((el) => {
        const b = boxOf(el);
        return b.left + b.width >= lo && b.left <= hi;
      })
      .map((el) => el.dataset.tab ?? '');
    gliding = true;
    put(start);
    // Timed from its first frame on screen, so a slow frame as the tabs change doesn't use it up.
    let t0 = -1;
    const ms = glideMs();
    let last: Box | null = null;
    const step = (now: number) => {
      if (t0 < 0) t0 = now;
      const p = Math.max(0, Math.min(1, (now - t0) / ms));
      const e = cubicOut(p);
      if (p < 1 && to.isConnected) {
        const b = settled(to);
        put({ left: start.left + (b.left - start.left) * e, width: start.width + (b.width - start.width) * e });
        frame = requestAnimationFrame(step);
        return;
      }
      // There: it waits where the tab is headed until the tab is there too
      // and holds still (one growing in or sliding over may be a frame or two
      // behind), then the tab's own sheet, exactly where it is.
      const b = to.isConnected ? settled(to) : end;
      const live = to.isConnected ? boxOf(to) : end;
      put(b);
      const resting = (near(b, live) && last && near(live, last)) || now - t0 > ms + 400;
      last = live;
      frame = requestAnimationFrame(resting ? land : step);
    };
    frame = requestAnimationFrame(step);
  }
  function land() {
    cancelAnimationFrame(frame);
    if (!gliding) return;
    at = null;
    gliding = false;
    swept = [];
  }

  // Before the row changes: where the sheet is (mid-glide, or on the tab that was open).
  $effect.pre(() => {
    void activeId;
    const open = tabEl(openId);
    from = at ?? (open ? boxOf(open) : null);
  });
  // After: off it goes, to the tab now open. (Only a new open tab sets it off: a tab's name changing mid-glide doesn't.)
  $effect(() => {
    const id = activeId;
    untrack(() => {
      openId = id;
      const start = from;
      from = null;
      const to = tabEl(id);
      if (!start || !to || landing.now || tabDrag.id || still()) land();
      else glide(start, to);
    });
  });
  // A tab picked up mid-glide: the sheet is at once where it belongs.
  $effect(() => {
    if (tabDrag.id) untrack(land);
  });
  $effect(() => () => cancelAnimationFrame(frame));

  /** A tab opens and closes by growing from (and shrinking to) nothing, its
   *  neighbours making room; still for reduced motion, and for a tab dropped
   *  into the gap its neighbours have already made. */
  function grow(node: HTMLElement, { duration }: { duration: number }, { direction }: { direction: 'in' | 'out' | 'both' }) {
    const width = node.getBoundingClientRect().width;
    // (Where it will be, for the sheet gliding to it.)
    if (direction === 'in' && list) arriving.set(node, boxOf(node));
    // Its least width grows too, so a squeezed strip settles exactly as it will stay.
    const least = parseFloat(getComputedStyle(node).minWidth) || 0;
    return {
      duration: landing.now || still() ? 0 : duration,
      easing: cubicOut,
      css: (p: number) => `min-width: ${p * least}px; max-width: ${p * width}px; opacity: ${Math.min(1, p * 1.6)}`,
    };
  }

  /** A closed tab, while it shrinks away, is no longer a tab: not to screen readers, not selected, not reachable. */
  function leaving(e: Event) {
    const el = e.currentTarget as HTMLElement;
    el.removeAttribute('role');
    el.removeAttribute('aria-selected');
    el.classList.remove('active');
    el.inert = true;
  }
</script>

<div class="strip" class:dim class:has-lead={!!lead} class:parting={tabDrag.parting === pane} data-tauri-drag-region style:padding-right={reserve ? `${reserve}px` : null}>
  {#if lead}<div class="lead">{@render lead()}</div>{/if}
  <!-- Its own empty ends drag the window too; the tabs in it don't. -->
  <div class="tabs" class:incoming class:fewer class:gliding role="tablist" aria-label={label} style:--n={tabs.length + (incoming ? 1 : 0)} bind:this={list} onwheel={onWheel} data-tauri-drag-region>
    <span class="glide" aria-hidden="true" bind:this={glider}>
      <span class="tab-sheet tab-lift"><span class="tab-face"></span></span>
      <span class="tab-sheet"><span class="tab-face"></span></span>
    </span>
    {#each tabs as tab (tab.id)}
      {@const active = tab.id === activeId}
      {@const dragging = tabDrag.pane === pane && tabDrag.id === tab.id}
      <div
        class="tab"
        class:active
        class:swept={gliding && swept.includes(tab.id)}
        class:dragging
        class:off={dragging && tabDrag.off}
        data-tab={tab.id}
        style:--tab-active-bg={tab.canvas ? 'var(--canvas-bg)' : undefined}
        role="tab"
        tabindex="0"
        aria-selected={active}
        data-tip={tab.title}
        onpointerdown={(e) => pressTab(e, { pane, id: tab.id, pageId: tab.pageId, onmove })}
        ondragstart={(e) => e.preventDefault()}
        onclick={() => !tookClick() && onactivate(tab.id)}
        onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onactivate(tab.id))}
        onmousedown={(e) => e.button === 1 && e.preventDefault()}
        onauxclick={(e) => {
          if (e.button !== 1) return;
          e.preventDefault();
          if (closable) onclose(tab.id);
        }}
        in:grow={{ duration: 200 }}
        out:grow={{ duration: 160 }}
        onintroend={(e) => {
          arriving.delete(e.currentTarget);
          keepActiveInView();
        }}
        onoutrostart={leaving}
        onoutroend={keepActiveInView}
      >
        <span class="tab-sheet tab-lift" aria-hidden="true"><span class="tab-face"></span></span>
        <span class="tab-sheet" aria-hidden="true"><span class="tab-face"></span></span>
        <span class="tab-body">
          <span class="tab-icon">
            {#if tab.pageIcon}<PageIcon icon={tab.pageIcon} />{:else if tab.face}<Face mood={face.mood} size={16} />{:else}<Icon name={tab.icon} size={14} />{/if}
          </span>
          <span class="tab-title">{tab.title}</span>
          {#if tab.live}<span class="tab-live" aria-label={t('shell.tabs.liveSession')}></span>{/if}
          {#if closable}
            <button
              class="tab-close"
              tabindex="-1"
              aria-label={closeLabel}
              data-tip={closeLabel}
              data-tip-key={closeKey}
              onclick={(e) => {
                e.stopPropagation();
                onclose(tab.id);
              }}
            >
              <Icon name="x" size={12} stroke={2.2} />
            </button>
          {/if}
        </span>
      </div>
    {/each}
  </div>
  <button class="icon-btn new-tab" onclick={onadd} aria-label={addLabel} data-tip={addLabel} data-tip-key={addKey}>
    <Icon name="plus" size={15} />
  </button>
  {#if status !== undefined}<div class="said" role="status" aria-live="polite">{status}</div>{/if}
</div>

<style>
  /* The strip is the title bar's height and draws nothing itself: what's
     behind it is the recessed colour (App.svelte: the band along the top, or
     in split view the surface around the cards), and the page or its card
     starts right under it, with no line between. Tabs stand on its foot;
     the + sits level with the tabs' text. */
  .strip {
    /* The active tab's shoulders, and its inward curves at its feet (and the
       room kept for them at the ends): the same size, so the outline flows
       in one soft S from the strip up and over. 12px in plain arcs, 15px
       where the corners are squircles (which hug their corner more tightly).
       The same as a split view card's corners, so a first tab's foot runs
       on from its card's corner (App.svelte sets where the tabs start). */
    --tab-r: var(--r-lg);
    --foot: var(--r-lg);
    /* How long the open tab's sheet takes to glide to another tab (eased out, cubic). */
    --tab-glide: 220ms;
    display: flex;
    align-items: flex-end;
    flex: none;
    height: var(--titlebar-h);
    min-width: 0;
    padding-left: 4px;
    user-select: none;
    transition: padding-left 320ms cubic-bezier(0.22, 0.8, 0.24, 1);
  }
  @media (prefers-reduced-motion: reduce) {
    .strip {
      transition: none;
    }
  }
  /* Buttons before the tabs stand on the strip's foot in a tab's own 40px,
     so they centre on the tabs' line (28px down, as the + does), not the
     strip's middle. */
  .lead {
    align-self: flex-end;
    flex: none;
    display: flex;
    align-items: center;
    height: calc(var(--titlebar-h) - 8px);
  }

  /* Tabs are up to 184px each and give up width before anything else, down
     to an icon each; past that they scroll. (Their width is set from their
     number: a tab's own content doesn't size it.) */
  .tabs {
    /* (Where the gliding sheet is placed from, scrolling with the tabs.) */
    position: relative;
    display: flex;
    align-items: flex-end;
    flex: 0 1 calc(var(--n) * 184px + var(--foot) * 2);
    min-width: 48px;
    height: 100%;
    padding: 0 var(--foot);
    /* Scrolled into view, the active tab keeps room for its feet. */
    scroll-padding-inline: var(--foot);
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
  }
  /* A tab closing: the count drops at once, but the row narrows only as
     the tab shrinks away (a little slower than it, eased the same way), so
     the other tabs aren't squeezed for a moment and the + isn't thrown
     along. (Opening, the row widens at once: a tab growing in is measured
     at its full width as it starts.) */
  .tabs.fewer {
    transition: flex-basis 180ms cubic-bezier(0.33, 1, 0.68, 1);
  }
  @media (prefers-reduced-motion: reduce) {
    .tabs.fewer {
      transition: none;
    }
  }
  .tabs::-webkit-scrollbar {
    display: none;
  }
  /* Widening for a tab coming in from the other pane, the + moving along
     with the gap. Where there's no room to widen (the tabs are squeezed),
     the last tab pushed past the row's end fades out there, not cut off. */
  .tabs.incoming {
    transition: flex-basis 180ms var(--ease);
    mask-image: linear-gradient(to right, #000 calc(100% - 28px), transparent);
  }
  @media (prefers-reduced-motion: reduce) {
    .tabs.incoming {
      transition: none;
    }
  }

  /* 40px tall on the strip's 48: 8px of strip above, the text 28px down. */
  .tab {
    container-type: inline-size;
    position: relative;
    /* Its own stacking context, so the sheet and the hover slot (z-index -1) stay inside it. */
    isolation: isolate;
    flex: 0 1 184px;
    min-width: 32px;
    height: calc(var(--titlebar-h) - 8px);
    border-radius: var(--tab-r) var(--tab-r) 0 0;
    color: var(--tab-text);
    font-size: var(--fs-ui);
    letter-spacing: -0.003em;
    cursor: default;
    /* Opened, its name darkens and firms up quickly as the sheet arrives.
       (Dragging sets these inline, with the tab's slide: tab-drag.svelte.ts, OWN.) */
    transition:
      color var(--dur-fast) var(--ease),
      font-weight var(--dur-fast) var(--ease),
      opacity var(--dur) var(--ease);
  }
  /* The icon and the × sit the same 18px in from either side. */
  .tab-body {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 100%;
    padding: 0 8px 0 10px;
  }

  /* The active tab's sheet: the page's colour, flat, with rounded shoulders,
     open at the bottom into the page, and an inward curve at each foot.
     Every tab has one, shown at once when it's opened; in between, a copy
     glides from the tab that was open (.glide, below). It is drawn
     twice. The first (.tab-lift) casts a faint shadow that follows the whole
     shape, feet included, up and out onto the strip; it is cut off at the
     strip's foot, so nothing falls on the page below. The second, on top,
     is the sheet itself, uncut: its face runs 2px on into the page, in the
     page's own colour. So where tab and page meet is inside one colour.
     (Cut off at the foot too, its last row of pixels, at a display scale or
     zoom that puts the foot mid-pixel, let the strip show through as a
     thin line.) */
  .tab-sheet {
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    /* Below, only the 2px the face runs on (the feet's fill reaches further). */
    clip-path: inset(-32px -32px -2px -32px);
    opacity: 0;
    pointer-events: none;
  }
  .tab-lift {
    filter: var(--tab-shadow);
    clip-path: inset(-32px -32px 0 -32px);
  }  /* The tab's own face, laid over its feet. */
  .tab-face {
    position: absolute;
    inset: 0 0 -2px;
    border-radius: inherit;
    background: var(--tab-active-bg);
  }
  /* Each foot is a square whose rounded corner's outside its own shadow
     fills. The shadow runs on under the tab's face, which hides where it
     ends (an edge there, even in the same colour, can leave a faint seam at
     some display scales), and stops a pixel short of the square's outer
     edges (where the curve has already met them), so no seam shows there
     either. */
  .tab-sheet::before,
  .tab-sheet::after {
    content: '';
    position: absolute;
    z-index: -1;
    bottom: 0;
    width: var(--foot);
    height: var(--foot);
  }
  .tab-sheet::before {
    left: calc(var(--foot) * -1);
    border-bottom-right-radius: var(--foot);
    box-shadow: calc((var(--foot) + 1px) / 2) calc((var(--foot) + 1px) / 2) 0 calc((var(--foot) - 1px) / 2) var(--tab-active-bg);
  }
  .tab-sheet::after {
    right: calc(var(--foot) * -1);
    border-bottom-left-radius: var(--foot);
    box-shadow: calc((var(--foot) + 1px) / -2) calc((var(--foot) + 1px) / 2) 0 calc((var(--foot) - 1px) / 2) var(--tab-active-bg);
  }
  .tab.active {
    z-index: 1;
    color: var(--text);
    font-weight: var(--fw-550);
  }
  .tab.active .tab-sheet {
    opacity: 1;
  }
  /* Switching tabs: the sheet, one copy for the row, glides (its place and
     width set from the script) from the tab that was open to the one now
     open, under every tab's name, with its feet and its shadow as on a tab.
     It's in the row, so it scrolls with the tabs; the face's 2px run into
     the page goes with it. Meanwhile the tabs' own sheets wait, and the
     lines and hover pills it passes over (which would be drawn on it) stay
     out of the way until it's there. */
  .glide {
    display: none;
    position: absolute;
    left: 0;
    bottom: 0;
    isolation: isolate;
    height: calc(var(--titlebar-h) - 8px);
    border-radius: var(--tab-r) var(--tab-r) 0 0;
    pointer-events: none;
  }
  .gliding > .glide {
    display: block;
  }
  .glide > .tab-sheet {
    opacity: 1;
  }
  .gliding > .tab > .tab-sheet {
    opacity: 0;
  }
  /* Beside other tabs it keeps more of its name. (Alone it shrinks fully:
     shrink factors adding up to less than 1 would leave it overflowing.) */
  .tab.active:not(:only-of-type) {
    flex-shrink: 0.25;
  }
  /* The pane not in use (split view): its tab still joins its page, its name a little quieter. */
  .dim .tab.active {
    color: var(--tab-text);
  }

  /* Between the other tabs, a short line; none beside the active or the hovered tab. */
  .tab::before {
    content: '';
    position: absolute;
    left: 0;
    top: 12px;
    bottom: 12px;
    width: var(--dpx);
    background: var(--tab-divider);
    transition: opacity var(--dur-fast) var(--ease);
    pointer-events: none;
  }
  .tab:first-of-type::before,
  .tab.active::before,
  .tab.active + .tab::before,
  .tab:hover::before,
  .tab:hover + .tab::before {
    opacity: 0;
  }
  /* A hovered tab rises halfway to the page: a soft pill, rounded all round
     in the tab's own curve, a little in from the strip's top and foot. */
  .tab::after {
    content: '';
    position: absolute;
    inset: 4px 5px;
    z-index: -1;
    border-radius: calc(var(--tab-r) - 3px);
    background: var(--tab-hover);
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease);
    pointer-events: none;
  }
  .tab:not(.active):hover {
    color: var(--text);
  }
  .tab:not(.active):hover::after {
    opacity: 1;
  }
  /* (After the hover pill, which it overrides while the sheet passes.) */
  .gliding > .tab.swept::before,
  .gliding > .tab.swept::after {
    opacity: 0;
    transition: none;
  }

  .tab:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }

  /* Dragged (tab-drag.svelte.ts): the tab rides over its neighbours as they
     slide aside, looking as it did. The active one keeps its sheet, which
     stays on its card; another keeps its hover pill, lifted by the tabs'
     soft shadow. While tabs make way, no lines between them, and no hover
     on the others. Off its row, it waits faded in its place. */
  .tab.dragging {
    z-index: 2;
  }
  .tab.dragging:not(.active):not(.off) {
    color: var(--text);
  }
  .tab.dragging:not(.active):not(.off)::after {
    opacity: 1;
    filter: var(--tab-shadow);
  }
  .tab.off {
    opacity: 0.4;
  }
  /* (It keeps the pointer, so it would show as hovered; its × too, below.) */
  .tab.off::after,
  .tab.off:hover::after {
    opacity: 0;
  }
  .parting .tab::before {
    opacity: 0;
  }
  .parting .tab:not(.dragging)::after {
    opacity: 0;
  }

  /* What screen readers are told (a tab moved), out of sight. */
  .said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* A place's own icon: --text-3 with a touch more ink, for 3:1 on the strip in every theme. */
  .tab-icon {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 16px;
    color: color-mix(in srgb, var(--text-3) 85%, var(--text));
  }
  .tab-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .tab-live {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    --corner-shape: round;
    background: var(--c-green);
  }
  /* × : a 20px target, quiet until the tab is hovered (always there on the active one). */
  .tab-close {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    border-radius: var(--r-2xs);
    color: var(--text-3);
    opacity: 0;
    transition:
      opacity var(--dur-fast) var(--ease),
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .tab:hover .tab-close,
  .tab:focus-visible .tab-close,
  .tab.active .tab-close {
    opacity: 1;
  }
  .tab.off .tab-close {
    opacity: 0;
  }
  .tab-close:hover {
    background: var(--fill-2);
    color: var(--text);
  }
  /* A tab squeezed to its icon (Ctrl+W and middle-click still close it).
     After the rules above, which it overrides. */
  @container (max-width: 76px) {
    .tab-title,
    .tab-close {
      display: none;
    }
    .tab-body {
      justify-content: center;
      padding: 0;
    }
  }

  /* + : level with the tabs' text (28px down the strip), clear of the last tab's foot. */
  .new-tab {
    align-self: flex-end;
    margin: 0 2px 6px;
  }
</style>
