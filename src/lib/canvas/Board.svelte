<script lang="ts">
  /**
   * The canvas surface: an endless board of items and connectors
   * (docs/canvas.md). Speed comes first:
   *
   * - The whole world is one layer with one transform (pan and zoom), written
   *   once an animation frame from a plain camera object; nothing in Svelte
   *   reruns while panning or zooming, except the zoom readout.
   * - Only items near the view are drawn (culling, with half a view to spare,
   *   worked out again only when the view leaves that area).
   * - Moving items writes one offset on the world; the moved items follow it
   *   by CSS (`translate: var(--dx) var(--dy)`), and only their connectors
   *   are drawn again. will-change is on only while something moves.
   *
   * Items are immutable (model.ts), so a change redraws only what changed.
   * Pointer, keys, clipboard and drops are all handled here, because the
   * board knows every item; Item.svelte only draws one.
   */
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { openUrl } from '@tauri-apps/plugin-opener';
  import Icon from '../components/Icon.svelte';
  import { drag as treeDrag } from '../components/TreeItem.svelte';
  import { t } from '../i18n';
  import { fade } from '../motion';
  import { comboLabel, shortcuts, type CanvasShortcut } from '../shortcuts.svelte';
  import { split } from '../split.svelte';
  import { store } from '../store.svelte';
  import { tabs } from '../tabs.svelte';
  import { ui, type MenuItem } from '../ui.svelte';
  import ItemView from './Item.svelte';
  import LinkField, { type LinkMode } from './LinkField.svelte';
  import Picker from './Picker.svelte';
  import Toolbar, { type Action, type Tool } from './Toolbar.svelte';
  import ZoomBar from './ZoomBar.svelte';
  import { clampZoom, dots, easeOut, fit, step, toWorld, viewRect, zoomAround, type Camera } from './camera';
  import { STICKY_COLORS, stickyColor } from './colors';
  import type { CanvasDoc } from './doc.svelte';
  import { embedItem, imageItems, linkItem, pickImages, pickVideos, textItem, urlItem, videoItems } from './insert';
  import { embedCard, embedFor } from './providers';
  import { isVideoFile } from './video';
  import {
    anchor,
    arrowHead,
    boardText,
    bounds,
    cloneWithNewIds,
    curve,
    curvePath,
    defaultSize,
    hasText,
    intersects,
    makeEdge,
    makeItem,
    maxZ,
    midpoint,
    minZ,
    nearestInDirection,
    plainText,
    readingOrder,
    rectOf,
    SIDES,
    sideToward,
    sizeLimits,
    CAPTION,
    LINK_HEIGHT,
    normalizeUrl,
    type Board,
    type Edge,
    type Item,
    type Json,
    type Point,
    type Rect,
    type Side,
  } from './model';
  import { register } from './registry';
  import { canvasSettings } from './settings.svelte';
  import { snap, snapEdge, spacing, type Gap, type Guide, type Spacing } from './snap';

  let { doc, pageId, title }: { doc: CanvasDoc; pageId: string; title: string } = $props();

  const MIME = 'application/x-thoughtdesk-canvas';
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

  // ---------------------------------------------------------------- elements
  let viewport = $state<HTMLDivElement>();
  let world = $state<HTMLDivElement>();
  let dotsEl = $state<HTMLDivElement>();
  let fineEl = $state<HTMLDivElement>();
  let width = $state(0);
  let height = $state(0);

  // ---------------------------------------------------------------- camera
  /** Plain, not reactive: it changes every frame while panning. */
  const cam: Camera = { x: 0, y: 0, z: 1 };
  let zoom = $state(1);
  /** Bumped once a drawn frame, for the few things placed in screen terms (the context bar's side). */
  let camTick = $state(0);
  let ready = false;
  let raf = 0;
  let anim: { from: Camera; to: Camera; start: number } | null = null;
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  // ---------------------------------------------------------------- what's on screen
  let visible = $state.raw<Item[]>([]);
  let cullRect: Rect | null = null;
  let cullVersion = $state(0);

  // ---------------------------------------------------------------- tools and selection
  let tool = $state<Tool>('select');
  let shapeKind = $state<'rect' | 'ellipse'>('rect');
  let space = $state(false);
  let selection = $state.raw<Set<string>>(new Set());
  let edgeSel = $state<string | null>(null);
  let editing = $state<string | null>(null);
  let focusId = $state<string | null>(null);
  let hover = $state<string | null>(null);
  let fresh = $state.raw<Set<string>>(new Set());
  /** The board before the item being edited was made or opened (one undo step for making and typing). */
  let editBefore: Board | null = null;
  let editRemote = 0;
  let pendingCreate: string | null = null;

  // ---------------------------------------------------------------- gestures
  type Gesture =
    | { kind: 'press'; id: string; sx: number; sy: number; start: Point; wasSelected: boolean; shift: boolean; cover: boolean }
    | { kind: 'move'; ids: Set<string>; start: Point; before: Board; others: Rect[]; space: Spacing; box: Rect }
    | { kind: 'pan'; sx: number; sy: number; cx: number; cy: number }
    | { kind: 'resize'; handle: Handle; start: Point; orig: Item; before: Board; others: Rect[] }
    | { kind: 'marquee'; start: Point; base: Set<string> }
    | { kind: 'connect'; from: string; side: Side | ''; edge?: string; end?: 'from' | 'to' };
  let g: Gesture | null = null;
  let pointer: Point | null = null;
  let moving = $state.raw<Set<string> | null>(null);
  let offset = $state({ dx: 0, dy: 0 });
  let pendingOffset: { dx: number; dy: number } | null = null;
  let panning = $state(false);
  let resizing = $state(false);
  let guides = $state.raw<Guide[]>([]);
  let gaps = $state.raw<Gap[]>([]);
  let gapValue = $state<number | null>(null);
  let guidesOut = $state(false);
  let guideTimer: ReturnType<typeof setTimeout> | undefined;
  let marquee = $state.raw<Rect | null>(null);
  let sizePill = $state.raw<Rect | null>(null);
  /** A connector being drawn: from an item to the pointer or to a target item. */
  let link = $state.raw<{ from: string; fromSide: Side | ''; to: Point; target: { id: string; side: Side | '' } | null; fixed?: { id: string; side: Side | '' } } | null>(null);
  /** Connecting from the context bar or with A: the next item picked (pointer, or arrows and Enter) is the target. */
  let connectMode = $state.raw<{ from: string; target: string | null } | null>(null);
  let labelEdit = $state<{ id: string; value: string } | null>(null);
  /** The pointer on the board, in world terms, while connecting from the context bar. */
  let pointerWorld = $state.raw<Point | null>(null);

  // ---------------------------------------------------------------- popovers
  let picker = $state<{ kind: 'page' | 'database'; anchor: Element | DOMRect; at: Point } | null>(null);
  let linkField = $state<{ anchor: Element | DOMRect; at: Point; edit?: string; url: string; title: string; mode: LinkMode } | null>(null);
  /**
   * The board's own focus ring shows only when the keyboard brought focus
   * there. Chromium also matches :focus-visible when a click calls focus()
   * after any key press, which drew a ring round the whole board.
   */
  let ringed = $state(false);
  let lastInput: 'key' | 'pointer' = 'pointer';
  /** A press on an item that may yet become a drag. */
  let pressing = $state(false);
  /**
   * Players and pages (video, an embed's frame) take every pointer event over them. While the board
   * is dragging, resizing, panning, drawing a marquee or a connector, or a tool other than
   * Select is out, they take none, so a gesture never stalls or starts inside one.
   */
  const mediaOff = $derived(pressing || !!moving || resizing || panning || !!marquee || !!link || !!connectMode || space || tool !== 'select');
  let said = $state('');

  // ---------------------------------------------------------------- derived
  const byId = $derived(new Map(doc.items.map((i) => [i.id, i])));
  const single = $derived(selection.size === 1 ? (byId.get([...selection][0]) ?? null) : null);
  const tabStop = $derived(focusId && byId.has(focusId) ? focusId : (readingOrder(doc.items)[0]?.id ?? null));
  const empty = $derived(doc.items.length === 0);

  interface EdgeView {
    e: Edge;
    d: string;
    heads: string[];
    mid: Point;
    p0: Point;
    p1: Point;
    label: string;
  }

  function nameOf(i: Item | undefined): string {
    if (!i) return '';
    if (i.kind === 'page' || (i.kind === 'link' && i.page)) return store.byId.get(i.page)?.title || t('common.untitled');
    if (i.kind === 'link') return i.title || i.url;
    if (i.kind === 'image') return i.title || t('canvas.kinds.image');
    if (i.kind === 'video') return i.title || t('canvas.kinds.video');
    if (i.kind === 'embed') {
      const e = embedFor(i.url);
      return i.title || e?.label || e?.host || i.url;
    }
    return plainText(i.content).replace(/\s+/g, ' ').trim().slice(0, 60) || t('canvas.emptyItem');
  }

  function geom(e: Edge, rect: (id: string) => Rect | undefined): EdgeView | null {
    const a = rect(e.fromNode);
    const b = rect(e.toNode);
    if (!a || !b) return null;
    const c = curve(a, b, e.fromSide, e.toSide);
    const heads: string[] = [];
    if (e.toEnd === 'arrow') heads.push(arrowHead(c.p1, c.c2));
    if (e.fromEnd === 'arrow') heads.push(arrowHead(c.p0, c.c1));
    return { e, d: curvePath(c), heads, mid: midpoint(c), p0: c.p0, p1: c.p1, label: '' };
  }

  const staticEdges = $derived.by(() => {
    void cullVersion;
    const mv = moving;
    const out: EdgeView[] = [];
    for (const e of doc.edges) {
      if (mv && (mv.has(e.fromNode) || mv.has(e.toNode))) continue;
      const v = geom(e, (id) => byId.get(id));
      if (v) out.push(v);
    }
    return out;
  });
  const liveEdges = $derived.by(() => {
    const mv = moving;
    if (!mv) return [];
    const { dx, dy } = offset;
    const rect = (id: string) => {
      const i = byId.get(id);
      if (!i) return undefined;
      return mv.has(id) ? { x: i.x + dx, y: i.y + dy, width: i.width, height: i.height } : i;
    };
    const out: EdgeView[] = [];
    for (const e of doc.edges) if (mv.has(e.fromNode) || mv.has(e.toNode)) {
      const v = geom(e, rect);
      if (v) out.push(v);
    }
    return out;
  });
  const edgeViews = $derived(liveEdges.length ? [...staticEdges, ...liveEdges] : staticEdges);
  const selectedEdge = $derived(edgeSel ? (edgeViews.find((v) => v.e.id === edgeSel) ?? null) : null);

  const preview = $derived.by(() => {
    let from: string;
    let fromSide: Side | '' = '';
    let to: Rect | Point | null = null;
    let toSide: Side | '' = '';
    if (link) {
      from = link.from;
      fromSide = link.fromSide;
      const target = link.target ? byId.get(link.target.id) : undefined;
      to = target ?? link.to;
      toSide = link.target?.side ?? '';
    } else if (connectMode) {
      from = connectMode.from;
      const target = connectMode.target ? byId.get(connectMode.target) : undefined;
      to = target ?? (pointerWorld ?? null);
    } else return null;
    const a = byId.get(from);
    if (!a || !to) return null;
    const c = curve(a, to, fromSide, toSide);
    return { d: curvePath(c), head: arrowHead(c.p1, c.c2) };
  });

  /** The handles a single selected item shows (docs/canvas.md: fewer on small items, width only for text and links). */
  const handles = $derived.by((): Handle[] => {
    void camTick;
    const i = single;
    if (!i || moving || connectMode || link) return [];
    if (i.kind === 'link') return ['w', 'e'];
    if (i.kind === 'text') return ['nw', 'ne', 'sw', 'se', 'w', 'e'];
    const sw = i.width * cam.z;
    const sh = i.height * cam.z;
    const out: Handle[] = ['nw', 'ne', 'sw', 'se'];
    if (sw < 24 && sh < 24) return out;
    if (sw >= 48) out.push('n', 's');
    if (sh >= 48) out.push('w', 'e');
    return out;
  });

  const ctxItem = $derived(single && !moving && !resizing && !editing && !link && !connectMode && !marquee ? single : null);
  const ctxBelow = $derived.by(() => {
    void camTick;
    return ctxItem ? ctxItem.y * cam.z + cam.y < 56 : false;
  });

  const anchorsFor = $derived.by(() => {
    // While a connector is drawn, the card under it shows where it can attach.
    if (link) return link.target ? (byId.get(link.target.id) ?? null) : null;
    if (!hover || moving || resizing || marquee || editing) return null;
    const i = byId.get(hover);
    if (!i) return null;
    if (tool !== 'connector' && selection.has(i.id) && !link) return null;
    if (tool !== 'select' && tool !== 'connector') return null;
    return i;
  });

  // ---------------------------------------------------------------- drawing
  function schedule() {
    if (!raf) raf = requestAnimationFrame(draw);
  }

  function draw(now: number) {
    raf = 0;
    if (!world || !viewport) return;
    if (anim) {
      const k = Math.min(1, (now - anim.start) / 320);
      const e = easeOut(k);
      // Ease the middle of the view and the zoom (in log terms), so a zoom doesn't swing sideways.
      const cw = width / 2;
      const ch = height / 2;
      const c0 = toWorld(anim.from, { x: cw, y: ch });
      const c1 = toWorld(anim.to, { x: cw, y: ch });
      const z = Math.exp(Math.log(anim.from.z) + (Math.log(anim.to.z) - Math.log(anim.from.z)) * e);
      const cx = c0.x + (c1.x - c0.x) * e;
      const cy = c0.y + (c1.y - c0.y) * e;
      cam.z = z;
      cam.x = cw - cx * z;
      cam.y = ch - cy * z;
      if (k >= 1) {
        Object.assign(cam, anim.to);
        anim = null;
        // Where it came to rest: what's drawn is worked out again for this view (the frames on the way were wider).
        cullRect = null;
      } else schedule();
    }
    world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
    world.style.setProperty('--inv', String(1 / cam.z));
    world.style.setProperty('--z', String(cam.z));
    if (pendingOffset) {
      world.style.setProperty('--dx', `${pendingOffset.dx}px`);
      world.style.setProperty('--dy', `${pendingOffset.dy}px`);
      offset = pendingOffset;
      pendingOffset = null;
    }
    drawDots();
    if (zoom !== cam.z) zoom = cam.z;
    camTick++;
    cull();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => canvasSettings.saveView(pageId, cam), 400);
  }

  function drawDots() {
    if (!dotsEl || !fineEl) return;
    const d = dots(cam);
    const on = canvasSettings.dots && d.alpha > 0;
    const mod = (n: number, m: number) => ((n % m) + m) % m;
    for (const [el, a, alpha] of [
      [dotsEl, d.a, d.alpha],
      [fineEl, d.a / 2, d.alpha * d.fine],
    ] as const) {
      el.style.opacity = on ? String(alpha) : '0';
      if (!on) continue;
      el.style.backgroundSize = `${a}px ${a}px`;
      el.style.backgroundPosition = `${mod(cam.x, a) - a / 2}px ${mod(cam.y, a) - a / 2}px`;
    }
  }

  function cull(force = false) {
    if (!width || !height) return;
    const v = viewRect(cam, width, height);
    const inside = cullRect && v.x >= cullRect.x && v.y >= cullRect.y && v.x + v.width <= cullRect.x + cullRect.width && v.y + v.height <= cullRect.y + cullRect.height;
    // Still inside the area worked out last time, and not zoomed far in since: nothing to do.
    if (!force && inside && cullRect!.width < v.width * 3) return;
    cullRect = { x: v.x - v.width / 2, y: v.y - v.height / 2, width: v.width * 2, height: v.height * 2 };
    refreshVisible();
  }

  function refreshVisible() {
    const r = cullRect;
    const keep = (i: Item) => selection.has(i.id) || i.id === editing || i.id === focusId;
    const next = r ? doc.items.filter((i) => keep(i) || intersects(r, i.kind === 'text' ? { ...i, height: i.height + 400 } : i)) : doc.items;
    if (next.length !== visible.length || next.some((x, k) => x !== visible[k])) {
      visible = next;
      cullVersion++;
    }
  }

  $effect(() => {
    void doc.items;
    void selection;
    void editing;
    void focusId;
    untrack(refreshVisible);
  });

  $effect(() => {
    void canvasSettings.dots;
    untrack(schedule);
  });

  // Another computer's change: let go of what's gone.
  $effect(() => {
    void doc.remoteVersion;
    untrack(() => {
      const ids = new Set(doc.items.map((i) => i.id));
      if ([...selection].some((id) => !ids.has(id))) selection = new Set([...selection].filter((id) => ids.has(id)));
      if (edgeSel && !doc.edges.some((e) => e.id === edgeSel)) edgeSel = null;
      if (editing && !ids.has(editing)) editing = null;
    });
  });

  // Text cards are as tall as their words. Their height in the model (connectors, culling, snapping) catches up
  // with what's drawn: another computer's fonts, a new width, an import. Only here, not saved: two computers
  // whose fonts differ would otherwise keep handing each other their own heights.
  $effect(() => {
    void visible;
    if (moving || resizing) return;
    void tick().then(() => untrack(fitTextHeights));
  });

  function fitTextHeights() {
    const fix = new Map<string, number>();
    for (const i of visible) {
      if (i.kind !== 'text' || i.id === editing) continue;
      const h = elementOf(i.id)?.offsetHeight ?? 0;
      if (h > 0 && Math.abs(h - i.height) > 1) fix.set(i.id, h);
    }
    if (fix.size) doc.preview({ items: doc.items.map((i) => (fix.has(i.id) ? { ...i, height: fix.get(i.id)! } : i)) });
  }

  function setCamera(next: Camera, animate = false) {
    const target = { x: next.x, y: next.y, z: clampZoom(next.z) };
    if (animate && !reduced() && ready) anim = { from: { ...cam }, to: target, start: performance.now() };
    else {
      anim = null;
      Object.assign(cam, target);
    }
    schedule();
  }

  const centre = (): Point => ({ x: width / 2, y: height / 2 });
  const centreWorld = (): Point => toWorld(cam, centre());

  function zoomTo(z: number, at: Point = centre(), animate = true) {
    setCamera(zoomAround(anim ? anim.to : cam, z, at), animate);
  }
  function zoomStep(dir: 1 | -1) {
    zoomTo(step((anim ? anim.to : cam).z, dir));
  }
  function fitAll(animate = true) {
    const b = bounds(doc.items);
    if (!b) setCamera({ x: width / 2, y: height / 2, z: 1 }, animate);
    else setCamera(fit(b, width, height, 64, 1), animate);
  }
  function fitSelection() {
    const b = bounds(doc.items.filter((i) => selection.has(i.id)));
    if (!b) return fitAll();
    setCamera(fit(b, width, height, 64, 2), true);
  }

  /** Brings an item into view with 48px to spare (keyboard focus). */
  function ensureVisible(i: Item) {
    const m = 48;
    const sx = i.x * cam.z + cam.x;
    const sy = i.y * cam.z + cam.y;
    const sw = i.width * cam.z;
    const sh = i.height * cam.z;
    let dx = 0;
    let dy = 0;
    if (sx < m) dx = m - sx;
    else if (sx + sw > width - m) dx = Math.max(m - sx, width - m - (sx + sw));
    if (sy < m) dy = m - sy;
    else if (sy + sh > height - m - 72) dy = Math.max(m - sy, height - m - 72 - (sy + sh));
    if (dx || dy) setCamera({ x: cam.x + dx, y: cam.y + dy, z: cam.z }, true);
  }

  // ---------------------------------------------------------------- helpers
  function elementOf(id: string): HTMLElement | null {
    return viewport?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`) ?? null;
  }
  function focusItem(id: string) {
    focusId = id;
    void tick().then(() => elementOf(id)?.focus({ preventScroll: true }));
  }
  function focusBoard() {
    viewport?.focus({ preventScroll: true });
  }
  function screenPoint(e: { clientX: number; clientY: number }): Point {
    const r = viewport!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  function replace(id: string, fields: Partial<Item>): Item[] {
    return doc.items.map((i) => (i.id === id ? { ...i, ...fields } : i));
  }
  /**
   * A video card's still came (thumbs.ts), or its file is gone (''). Saved and synced, but
   * not an undo step: undo never fetches a picture again. (Moves and resizes start from the
   * board as it is, so one in progress keeps it; an undo to before it came just finds it
   * again in thumbs.ts's session list.)
   */
  function onStill(id: string, src: string) {
    const i = doc.itemById(id);
    if (!i || i.kind !== 'embed' || i.src === src) return;
    doc.adjust({ items: replace(id, { src }) });
  }
  function select(ids: Iterable<string>) {
    selection = new Set(ids);
    edgeSel = null;
  }
  function markFresh(ids: string[]) {
    fresh = new Set([...fresh, ...ids]);
    setTimeout(() => {
      fresh = new Set([...fresh].filter((id) => !ids.includes(id)));
    }, 400);
  }
  function say(text: string) {
    said = '';
    void tick().then(() => (said = text));
  }
  const snapOn = (e: { ctrlKey: boolean; metaKey: boolean }) => canvasSettings.snap && !(e.ctrlKey || e.metaKey);
  const othersFor = (skip: Set<string>) => {
    const v = viewRect(cam, width, height);
    return visible.filter((i) => !skip.has(i.id) && intersects(v, i)).map(rectOf);
  };

  // ---------------------------------------------------------------- making things
  /** Puts new items on the board, selected; one to type in starts editing (made and typed in is one undo step). */
  function add(items: Item[], opts: { edit?: boolean; edges?: Edge[] } = {}) {
    if (!items.length) return;
    const before = doc.board;
    doc.preview({ items: [...doc.items, ...items], edges: opts.edges ? [...doc.edges, ...opts.edges] : doc.edges });
    markFresh(items.map((i) => i.id));
    select(items.map((i) => i.id));
    if (opts.edit && items.length === 1 && hasText(items[0].kind)) {
      pendingCreate = items[0].id;
      startEdit(items[0].id, before);
    } else {
      doc.commit(before);
      focusItem(items[items.length - 1].id);
    }
  }

  function placeAt(kind: 'text' | 'sticky' | 'rect' | 'ellipse', w: Point) {
    const k = kind === 'rect' || kind === 'ellipse' ? 'shape' : kind;
    const size = defaultSize(k);
    const item = makeItem({
      kind: k,
      shape: k === 'shape' ? (kind as 'rect' | 'ellipse') : '',
      x: Math.round(w.x - size.width / 2),
      y: Math.round(w.y - (k === 'text' ? 32 : size.height / 2)),
      z: maxZ(doc.items) + 1,
    });
    add([item], { edit: true });
    tool = 'select';
  }

  function addPage(id: string, at: Point) {
    const p = store.byId.get(id);
    if (!p) return;
    const z = maxZ(doc.items) + 1;
    if (p.kind === 'database') add([makeItem({ kind: 'link', page: id, x: Math.round(at.x - 160), y: Math.round(at.y - 36), z })]);
    else {
      const s = defaultSize('page');
      add([makeItem({ kind: 'page', page: id, x: Math.round(at.x - s.width / 2), y: Math.round(at.y - s.height / 2), z })]);
    }
  }

  /** Pictures and videos from the computer (picked, pasted or dropped); anything else is said no to. */
  async function addFiles(files: File[], at: Point) {
    const images = files.filter((f) => f.type.startsWith('image/'));
    const videos = files.filter((f) => !f.type.startsWith('image/') && isVideoFile(f));
    if (images.length + videos.length < files.length) ui.toast(t('canvas.onlyMedia'));
    try {
      const z = maxZ(doc.items) + 1;
      const made = [...(await imageItems(images, at, z)), ...(await videoItems(videos, { x: at.x + images.length * 24, y: at.y + images.length * 24 }, z + images.length))];
      if (made.length) add(made);
    } catch (e) {
      ui.error(e);
    }
  }

  function runAction(action: Action, anchorEl?: Element) {
    const at = centreWorld();
    const anchorFor = anchorEl ?? viewport?.parentElement?.querySelector(`[data-tool="${action}"]`) ?? viewport!;
    tool = 'select';
    // One of these at a time: another button's popover gives way (its own button toggles it, trigger.ts).
    picker = null;
    linkField = null;
    if (action === 'image')
      void pickImages().then((files) => {
        if (files.length) void addFiles(files, at);
      });
    else if (action === 'video') videoMenu(anchorFor, at);
    else if (action === 'link') linkField = { anchor: anchorFor, at, url: '', title: '', mode: 'link' };
    else if (action === 'embed') linkField = { anchor: anchorFor, at, url: '', title: '', mode: 'embed' };
    else picker = { kind: action, anchor: anchorFor, at };
  }

  /** The Video tool: a file from the computer, or a YouTube, Vimeo or Loom address (an embed card). */
  function videoMenu(anchorEl: Element, at: Point) {
    ui.openMenuAt(anchorEl, [
      {
        label: t('canvas.video.file'),
        icon: 'film',
        action: () =>
          void pickVideos().then((files) => {
            if (files.length) void addFiles(files, at);
          }),
      },
      { label: t('canvas.video.web'), icon: 'play', action: () => (linkField = { anchor: anchorEl, at, url: '', title: '', mode: 'video' }) },
    ]);
  }

  // ---------------------------------------------------------------- editing
  function startEdit(id: string, before: Board = doc.board) {
    const i = byId.get(id) ?? doc.itemById(id);
    if (!i || !hasText(i.kind)) return;
    editBefore = before;
    editRemote = doc.remoteVersion;
    select([id]);
    editing = id;
    focusId = id;
  }

  function onGrow(id: string, h: number) {
    doc.preview({ items: replace(id, { height: h }) });
  }

  function onCommit(id: string, content: Json[], h: number) {
    const before = editBefore;
    const made = pendingCreate === id;
    editBefore = null;
    pendingCreate = null;
    const now = doc.itemById(id);
    if (!before || !now) return;
    const was = before.items.find((i) => i.id === id);
    // A text card made and left empty isn't kept.
    if (made && now.kind === 'text' && !content.length) {
      doc.preview(before);
      selection = new Set();
      return;
    }
    const changed = !was || JSON.stringify(was.content) !== JSON.stringify(content) || Math.abs(was.height - h) > 0.5;
    doc.preview({ items: replace(id, { content, height: h }) });
    if (editRemote !== doc.remoteVersion) doc.adjust({});
    else if (changed || made) doc.commit(before);
    else doc.preview(before);
  }

  function onStop() {
    const id = editing;
    editing = null;
    if (id) focusItem(id);
  }

  /** Enter or double-click: type in it, or open what it points to. */
  function activate(id: string, mod = false) {
    const i = byId.get(id);
    if (!i) return;
    if (hasText(i.kind)) return startEdit(id);
    if (i.kind === 'image') return describe(i);
    // A video plays or pauses where it is; an embed card loads its page (Item.svelte), only now,
    // or, when the site can't be shown there, opens it in the browser.
    if (i.kind === 'video') {
      const v = elementOf(id)?.querySelector('video');
      if (v) void (v.paused ? v.play().catch(() => {}) : v.pause());
      return;
    }
    if (i.kind === 'embed') {
      const el = elementOf(id);
      return (el?.querySelector<HTMLButtonElement>('[data-play]') ?? el?.querySelector<HTMLButtonElement>('[data-open]'))?.click();
    }
    if (i.page) {
      const p = store.byId.get(i.page);
      if (!p || p.deletedAt) return;
      if (mod) split.show(i.page);
      else void tabs.openPage(i.page);
      return;
    }
    // Only a web or mail address opens (a card from an imported file could say anything).
    const url = i.kind === 'link' ? normalizeUrl(i.url) : '';
    if (url) openUrl(url).catch(ui.error);
  }

  async function describe(i: Item) {
    const video = i.kind === 'video';
    const r = await ui.prompt({
      title: t(video ? 'canvas.describeVideo.title' : 'canvas.describe.title'),
      message: t(video ? 'canvas.describeVideo.message' : 'canvas.describe.message'),
      value: i.title,
      placeholder: t(video ? 'canvas.describeVideo.placeholder' : 'canvas.describe.placeholder'),
      icon: video ? 'film' : 'image',
    });
    if (r) doc.change(() => ({ items: replace(i.id, { title: r.value.trim() }) }));
  }

  // ---------------------------------------------------------------- changes
  function removeSelection() {
    const ids = new Set(selection);
    const edgeIds = new Set(edgeSel ? [edgeSel] : []);
    const count = ids.size || edgeIds.size;
    if (!count) return;
    doc.change((b) => ({
      items: b.items.filter((i) => !ids.has(i.id)),
      edges: b.edges.filter((e) => !edgeIds.has(e.id) && !ids.has(e.fromNode) && !ids.has(e.toNode)),
    }));
    selection = new Set();
    edgeSel = null;
    focusBoard();
    ui.toast(ids.size ? t('canvas.deleted', { count }) : t('canvas.deletedConnector'), { label: t('common.actions.undo'), run: () => doc.undo() });
  }

  function duplicateSelection() {
    const items = doc.items.filter((i) => selection.has(i.id));
    if (!items.length) return;
    const copy = cloneWithNewIds(items, doc.edges, 24, 24, maxZ(doc.items) + 1);
    add(copy.items, { edges: copy.edges });
  }

  function nudge(dx: number, dy: number) {
    if (!selection.size) return;
    doc.change((b) => ({ items: b.items.map((i) => (selection.has(i.id) ? { ...i, x: i.x + dx, y: i.y + dy } : i)) }));
  }

  function restack(front: boolean) {
    const ids = doc.items.filter((i) => selection.has(i.id)).sort((a, b) => a.z - b.z);
    if (!ids.length) return;
    const base = front ? maxZ(doc.items) + 1 : minZ(doc.items) - ids.length;
    const z = new Map(ids.map((i, n) => [i.id, base + n]));
    doc.change((b) => ({ items: b.items.map((i) => (z.has(i.id) ? { ...i, z: z.get(i.id)! } : i)) }));
  }

  function setColor(color: string) {
    doc.change((b) => ({ items: b.items.map((i) => (selection.has(i.id) && i.kind === 'sticky' ? { ...i, color } : i)) }));
  }

  function connect(from: string, to: string, fromSide: Side | '' = '', toSide: Side | '' = '') {
    if (from === to) return;
    const e = makeEdge({ fromNode: from, toNode: to, fromSide, toSide });
    doc.change((b) => ({ edges: [...b.edges, e] }));
    selection = new Set();
    edgeSel = e.id;
    say(t('canvas.connected', { from: nameOf(byId.get(from)), to: nameOf(byId.get(to)) }));
  }

  function setEdge(id: string, fields: Partial<Edge>) {
    doc.change((b) => ({ edges: b.edges.map((e) => (e.id === id ? { ...e, ...fields } : e)) }));
  }

  function startConnect(from: string) {
    connectMode = { from, target: null };
    say(t('canvas.connecting', { item: nameOf(byId.get(from)) }));
  }

  // ---------------------------------------------------------------- pointer
  function hitAt(x: number, y: number): { item: string | null; edge: string | null } {
    const el = document.elementFromPoint(x, y);
    if (!el || !viewport?.contains(el)) return { item: null, edge: null };
    const item = (el.closest('[data-item]') as HTMLElement | null)?.dataset.item ?? (el.closest('[data-anchor]') as HTMLElement | null)?.dataset.of ?? null;
    const edge = (el.closest('[data-edge]') as HTMLElement | SVGElement | null)?.dataset.edge ?? null;
    return { item, edge };
  }

  function onPointerDown(e: PointerEvent) {
    ringed = false;
    if (!viewport || e.button === 2) return;
    const target = e.target as Element;
    // Controls on the board (the context bar, a label being typed, a button in a card) work as themselves.
    if (target.closest('.ctx, .label-edit, input, textarea, button')) return;
    const p = screenPoint(e);
    const w = toWorld(cam, p);
    pointer = p;
    if (editing && target.closest(`[data-item="${CSS.escape(editing)}"]`)) return;
    if (labelEdit) commitLabel();
    anim = null;

    if (e.button === 1 || space || tool === 'hand') {
      e.preventDefault();
      g = { kind: 'pan', sx: p.x, sy: p.y, cx: cam.x, cy: cam.y };
      panning = true;
      viewport.setPointerCapture(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    // A video's own controls: the press selects its card and is left to the player (the card moves by its caption).
    if (target.closest('video') && tool === 'select' && !connectMode) {
      const id = (target.closest('[data-item]') as HTMLElement | null)?.dataset.item;
      if (id && !selection.has(id)) select([id]);
      edgeSel = null;
      return;
    }
    e.preventDefault();

    const handle = (target.closest('[data-handle]') as HTMLElement | null)?.dataset.handle as Handle | undefined;
    const endEl = (target.closest('[data-edge-end]') as HTMLElement | null)?.dataset.edgeEnd as 'from' | 'to' | undefined;
    const anchorEl = target.closest('[data-anchor]') as HTMLElement | null;
    const itemId = (target.closest('[data-item]') as HTMLElement | null)?.dataset.item ?? null;
    const edgeId = (target.closest('[data-edge]') as HTMLElement | SVGElement | null)?.dataset.edge ?? null;

    if (connectMode) {
      if (itemId && itemId !== connectMode.from) connect(connectMode.from, itemId);
      connectMode = null;
      focusBoard();
      return;
    }
    if (tool === 'text' || tool === 'sticky' || tool === 'rect' || tool === 'ellipse') {
      placeAt(tool, w);
      return;
    }
    if (handle && single) {
      g = { kind: 'resize', handle, start: w, orig: single, before: doc.board, others: othersFor(new Set([single.id])) };
      resizing = true;
      viewport.setPointerCapture(e.pointerId);
      return;
    }
    if (endEl && selectedEdge) {
      const ed = selectedEdge.e;
      // Dragging one end: the other end stays.
      const fixed = endEl === 'to' ? { id: ed.fromNode, side: ed.fromSide } : { id: ed.toNode, side: ed.toSide };
      g = { kind: 'connect', from: fixed.id, side: fixed.side, edge: ed.id, end: endEl };
      link = { from: fixed.id, fromSide: fixed.side, to: w, target: null, fixed };
      viewport.setPointerCapture(e.pointerId);
      return;
    }
    if (anchorEl || (tool === 'connector' && itemId)) {
      const from = anchorEl?.dataset.of ?? itemId!;
      const side = (anchorEl?.dataset.anchor as Side | undefined) ?? '';
      g = { kind: 'connect', from, side };
      link = { from, fromSide: side, to: w, target: null };
      select([]);
      viewport.setPointerCapture(e.pointerId);
      return;
    }
    if (itemId) {
      const wasSelected = selection.has(itemId);
      if (e.shiftKey) {
        const next = new Set(selection);
        if (wasSelected) next.delete(itemId);
        else next.add(itemId);
        select(next);
        if (wasSelected) return focusBoard();
      } else if (!wasSelected) select([itemId]);
      edgeSel = null;
      focusItem(itemId);
      g = { kind: 'press', id: itemId, sx: p.x, sy: p.y, start: w, wasSelected, shift: e.shiftKey, cover: !!target.closest('[data-cover]') };
      pressing = true;
      viewport.setPointerCapture(e.pointerId);
      return;
    }
    if (edgeId) {
      selection = new Set();
      edgeSel = edgeId;
      focusBoard();
      return;
    }
    // Empty board: a marquee (Shift adds to what's selected).
    if (editing) editing = null;
    edgeSel = null;
    if (!e.shiftKey) selection = new Set();
    g = { kind: 'marquee', start: w, base: e.shiftKey ? new Set(selection) : new Set() };
    focusBoard();
    viewport.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent) {
    const p = screenPoint(e);
    pointer = p;
    const w = toWorld(cam, p);
    if (connectMode) {
      pointerWorld = w;
      const hit = hitAt(e.clientX, e.clientY).item;
      const target = hit && hit !== connectMode.from ? hit : null;
      if (target !== connectMode.target) connectMode = { ...connectMode, target };
    }
    if (!g) {
      if (e.pointerType !== 'touch') {
        const el = e.target as Element;
        const id = (el.closest('[data-item]') as HTMLElement | null)?.dataset.item ?? (el.closest('[data-anchor]') as HTMLElement | null)?.dataset.of ?? null;
        if (id !== hover) hover = id;
      }
      return;
    }
    switch (g.kind) {
      case 'pan':
        cam.x = g.cx + (p.x - g.sx);
        cam.y = g.cy + (p.y - g.sy);
        schedule();
        break;
      case 'press':
        if (Math.hypot(p.x - g.sx, p.y - g.sy) < 3) break;
        startMove(g.start);
        onPointerMove(e);
        break;
      case 'move': {
        let dx = w.x - g.start.x;
        let dy = w.y - g.start.y;
        if (snapOn(e)) {
          const s = snap({ ...g.box, x: g.box.x + dx, y: g.box.y + dy }, g.others, 6 / cam.z, g.space, 16 / cam.z);
          dx += s.dx;
          dy += s.dy;
          guides = s.guides;
          gaps = s.gaps;
          gapValue = s.gap;
        } else clearGuides(true);
        pendingOffset = { dx: Math.round(dx), dy: Math.round(dy) };
        schedule();
        break;
      }
      case 'resize':
        resizeTo(w, e);
        break;
      case 'marquee': {
        const r = { x: Math.min(g.start.x, w.x), y: Math.min(g.start.y, w.y), width: Math.abs(w.x - g.start.x), height: Math.abs(w.y - g.start.y) };
        if (r.width * cam.z < 2 && r.height * cam.z < 2) break;
        marquee = r;
        const next = new Set(g.base);
        for (const i of doc.items) if (intersects(r, i)) next.add(i.id);
        if (next.size !== selection.size || [...next].some((id) => !selection.has(id))) selection = next;
        break;
      }
      case 'connect': {
        const hit = hitAt(e.clientX, e.clientY).item;
        const target = hit && hit !== g.from ? hit : null;
        let side: Side | '' = '';
        const ti = target ? byId.get(target) : undefined;
        if (ti) {
          // Near an anchor (12 screen px): that side; elsewhere on the card: whichever faces.
          for (const s of SIDES) {
            const a = anchor(ti, s);
            if (Math.hypot(a.x - w.x, a.y - w.y) * cam.z <= 12) side = s;
          }
        }
        link = { from: g.from, fromSide: g.side, to: w, target: target ? { id: target, side } : null, fixed: link?.fixed };
        break;
      }
    }
  }

  function startMove(start: Point) {
    if (!g || g.kind !== 'press') return;
    const ids = new Set(selection);
    if (!ids.size) return;
    const items = doc.items.filter((i) => ids.has(i.id));
    const others = othersFor(ids);
    g = { kind: 'move', ids, start, before: doc.board, others, space: spacing(others), box: bounds(items)! };
    moving = ids;
    pendingOffset = { dx: 0, dy: 0 };
    schedule();
  }

  function resizeTo(w: Point, e: PointerEvent) {
    if (!g || g.kind !== 'resize') return;
    const o = g.orig;
    const h = g.handle;
    const lim = sizeLimits(o.kind);
    let dx = w.x - g.start.x;
    let dy = w.y - g.start.y;
    const sx = h.includes('e') ? 1 : h.includes('w') ? -1 : 0;
    const sy = h.includes('s') ? 1 : h.includes('n') ? -1 : 0;
    const centred = e.altKey;
    const widthOnly = o.kind === 'text' || o.kind === 'link';
    // Pictures keep their shape unless Shift is held; a video always does (its frame can't
    // stretch), an embedded site's video too. A page or document resizes freely.
    const media = o.kind === 'video' || (o.kind === 'embed' && !!embedFor(o.url)?.keepRatio);
    const aspect = !widthOnly && (media || (o.kind === 'image' ? !e.shiftKey : e.shiftKey));
    const found: Guide[] = [];
    // Snapping the dragged edges (not while keeping the shape or resizing from the centre).
    if (snapOn(e) && !aspect && !centred) {
      const box = { x: o.x, y: o.y, width: o.width, height: o.height };
      if (sx) {
        const edge = sx > 0 ? o.x + o.width + dx : o.x + dx;
        const s = snapEdge('x', edge, box, g.others, 6 / cam.z, 16 / cam.z);
        dx += s.delta;
        if (s.guide) found.push(s.guide);
      }
      if (sy && !widthOnly) {
        const edge = sy > 0 ? o.y + o.height + dy : o.y + dy;
        const s = snapEdge('y', edge, box, g.others, 6 / cam.z, 16 / cam.z);
        dy += s.delta;
        if (s.guide) found.push(s.guide);
      }
    }
    const k = centred ? 2 : 1;
    let nw = o.width + sx * dx * k;
    let nh = widthOnly ? o.height : o.height + sy * dy * k;
    if (aspect) {
      const cap = o.kind === 'image' || o.kind === 'video' || o.kind === 'embed' ? CAPTION : 0;
      const ratio = (o.height - cap) / o.width;
      if (sx && sy) {
        const fw = nw / o.width;
        const fh = (nh - cap) / (o.height - cap);
        const f = Math.abs(fw - 1) > Math.abs(fh - 1) ? fw : fh;
        nw = o.width * f;
      } else if (sy) nw = (nh - cap) / ratio;
      nw = Math.min(lim.maxW, Math.max(lim.minW, nw, (lim.minH - cap) / ratio));
      nh = nw * ratio + cap;
    } else {
      nw = Math.min(lim.maxW, Math.max(lim.minW, nw));
      nh = Math.max(lim.minH, nh);
    }
    nw = Math.round(nw);
    nh = Math.round(nh);
    let x = o.x;
    let y = o.y;
    if (centred) {
      x = o.x + (o.width - nw) / 2;
      y = o.y + (o.height - nh) / 2;
    } else {
      if (sx < 0) x = o.x + o.width - nw;
      if (sy < 0) y = o.y + o.height - nh;
      if (aspect && !sx) x = o.x + (o.width - nw) / 2;
      if (aspect && !sy) y = o.y + (o.height - nh) / 2;
    }
    x = Math.round(x);
    y = Math.round(y);
    doc.preview({ items: replace(o.id, { x, y, width: nw, height: nh }) });
    guides = found;
    gaps = [];
    gapValue = null;
    sizePill = { x, y, width: nw, height: o.kind === 'text' ? (elementOf(o.id)?.offsetHeight ?? nh) : nh };
  }

  async function onPointerUp(e: PointerEvent) {
    const done = g;
    g = null;
    pressing = false;
    if (viewport?.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId);
    if (!done) return;
    switch (done.kind) {
      case 'pan':
        panning = false;
        break;
      case 'press':
        // A click on one of several selected items selects just it.
        if (done.wasSelected && !done.shift && selection.size > 1) select([done.id]);
        // A click on the cover over a selected card's player (Item.svelte): play it, as the
        // player would. The first click on an unselected card only selects it.
        else if (done.cover && done.wasSelected && !done.shift) activate(done.id);
        break;
      case 'move': {
        const { dx, dy } = pendingOffset ?? offset;
        pendingOffset = null;
        if (dx || dy) {
          doc.preview({ items: doc.items.map((i) => (done.ids.has(i.id) ? { ...i, x: i.x + dx, y: i.y + dy } : i)) });
          doc.commit(done.before);
        }
        moving = null;
        offset = { dx: 0, dy: 0 };
        world?.style.setProperty('--dx', '0px');
        world?.style.setProperty('--dy', '0px');
        clearGuides();
        break;
      }
      case 'resize': {
        resizing = false;
        sizePill = null;
        clearGuides();
        const id = done.orig.id;
        if (done.orig.kind === 'text') {
          await tick();
          const h = elementOf(id)?.offsetHeight;
          if (h) doc.preview({ items: replace(id, { height: h }) });
        }
        doc.commit(done.before);
        break;
      }
      case 'marquee':
        marquee = null;
        break;
      case 'connect': {
        const l = link;
        link = null;
        if (!l?.target) break;
        if (done.edge) {
          const ed = doc.edges.find((x) => x.id === done.edge);
          if (!ed) break;
          const fields = done.end === 'to' ? { toNode: l.target.id, toSide: l.target.side } : { fromNode: l.target.id, fromSide: l.target.side };
          if ((done.end === 'to' ? ed.fromNode : ed.toNode) !== l.target.id) setEdge(ed.id, fields);
        } else connect(done.from, l.target.id, done.side, l.target.side);
        tool = 'select';
        break;
      }
    }
  }

  function clearGuides(now = false) {
    clearTimeout(guideTimer);
    if (now || reduced()) {
      guides = [];
      gaps = [];
      gapValue = null;
      guidesOut = false;
      return;
    }
    if (!guides.length && !gaps.length) return;
    guidesOut = true;
    guideTimer = setTimeout(() => {
      guides = [];
      gaps = [];
      gapValue = null;
      guidesOut = false;
    }, 130);
  }

  function onDblClick(e: MouseEvent) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    // A video's double-click is the player's (full screen); on its cover, each click already
    // counted (the second one, on a selected card, plays it).
    if (!el || !viewport?.contains(el) || el.closest('.ctx, .label-edit, button, input, video, iframe, [data-cover]')) return;
    const itemId = (el.closest('[data-item]') as HTMLElement | null)?.dataset.item;
    if (itemId) {
      if (editing !== itemId) activate(itemId, e.ctrlKey || e.metaKey);
      return;
    }
    const edgeId = (el.closest('[data-edge]') as HTMLElement | SVGElement | null)?.dataset.edge;
    if (edgeId) return editLabel(edgeId);
    if (tool !== 'select') return;
    // Double-click on the empty board: a text card, ready to type in.
    placeAt('text', toWorld(cam, screenPoint(e)));
  }

  function onWheel(e: WheelEvent) {
    // Ctrl+wheel and touchpad pinch would zoom the whole app (zoom.svelte.ts listens on the window): here they zoom the board.
    e.preventDefault();
    e.stopPropagation();
    anim = null;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
    if (e.ctrlKey || e.metaKey) {
      const z = cam.z * Math.exp(-e.deltaY * unit * 0.0022);
      Object.assign(cam, zoomAround(cam, z, screenPoint(e)));
    } else {
      const sideways = e.shiftKey && !e.deltaX;
      cam.x -= (sideways ? e.deltaY : e.deltaX) * unit;
      cam.y -= (sideways ? 0 : e.deltaY) * unit;
    }
    schedule();
  }

  // ---------------------------------------------------------------- keys
  const TOOL_KEYS: Partial<Record<CanvasShortcut, Tool>> = {
    canvasSelect: 'select',
    canvasHand: 'hand',
    canvasText: 'text',
    canvasSticky: 'sticky',
    canvasRect: 'rect',
    canvasEllipse: 'ellipse',
    canvasConnector: 'connector',
  };
  const ACTION_KEYS: Partial<Record<CanvasShortcut, Action>> = { canvasImage: 'image', canvasVideo: 'video', canvasPage: 'page', canvasDatabase: 'database', canvasLink: 'link', canvasEmbed: 'embed' };
  const CANVAS_IDS: CanvasShortcut[] = [
    'canvasSelect',
    'canvasHand',
    'canvasText',
    'canvasSticky',
    'canvasRect',
    'canvasEllipse',
    'canvasConnector',
    'canvasImage',
    'canvasVideo',
    'canvasPage',
    'canvasDatabase',
    'canvasLink',
    'canvasEmbed',
    'canvasZoomIn',
    'canvasZoomOut',
    'canvasZoom100',
    'canvasZoomFit',
    'canvasZoomSelection',
  ];

  function pickTool(next: Tool) {
    // The toolbar is glass like a popover, so a press on it doesn't close one: a new tool does.
    picker = null;
    linkField = null;
    if (next === 'rect' || next === 'ellipse') shapeKind = next;
    tool = next;
    connectMode = null;
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.defaultPrevented || ui.anyModalOpen || ui.menu) return;
    const target = e.target as Element;
    if (editing || target.closest('input, textarea, [contenteditable="true"]')) return;
    // A focused video takes its own keys (space plays, arrows seek); Escape hands the keyboard back to its card.
    if (target.closest('video')) {
      const id = (target.closest('[data-item]') as HTMLElement | null)?.dataset.item;
      if (e.key === 'Escape' && id) {
        e.preventDefault();
        focusItem(id);
      }
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key;
    const handled = () => {
      e.preventDefault();
      e.stopPropagation();
    };

    if (connectMode) {
      const dirs: Record<string, 'left' | 'right' | 'up' | 'down'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
      if (dirs[key]) {
        const fromItem = byId.get(connectMode.target ?? connectMode.from);
        if (fromItem) {
          const next = nearestInDirection(doc.items.filter((i) => i.id !== connectMode!.from), fromItem, dirs[key], fromItem.id);
          if (next) {
            connectMode = { ...connectMode, target: next.id };
            ensureVisible(next);
            say(t('canvas.connectTarget', { item: nameOf(next) }));
          }
        }
        return handled();
      }
      if (key === 'Enter') {
        if (connectMode.target) connect(connectMode.from, connectMode.target);
        connectMode = null;
        return handled();
      }
      if (key === 'Escape') {
        connectMode = null;
        say(t('canvas.connectCancelled'));
        return handled();
      }
    }

    if (key === 'Escape') {
      if (tool !== 'select') tool = 'select';
      else if (selection.size || edgeSel) {
        selection = new Set();
        edgeSel = null;
        focusBoard();
      } else return;
      return handled();
    }
    if (key === ' ' && !mod) {
      space = true;
      return handled();
    }
    if (mod && e.code === 'KeyZ') {
      if (e.shiftKey) doc.redo();
      else doc.undo();
      afterHistory();
      return handled();
    }
    if (mod && e.code === 'KeyY') {
      doc.redo();
      afterHistory();
      return handled();
    }
    if (mod && e.code === 'KeyA') {
      select(doc.items.map((i) => i.id));
      return handled();
    }
    if (mod && e.code === 'KeyD') {
      duplicateSelection();
      return handled();
    }
    if (mod && (e.code === 'KeyC' || e.code === 'KeyX')) {
      // The copy/cut events below do the work; this keeps a copy here too, for when the system's clipboard can't be read back.
      clip = clipOf();
      if (e.code === 'KeyX') {
        cutPending = true;
        setTimeout(() => {
          if (cutPending) removeSelection();
          cutPending = false;
        }, 60);
      }
      return;
    }
    if (mod && e.code === 'KeyV') {
      pasted = false;
      setTimeout(() => {
        if (!pasted && clip) pasteBoard(clip);
      }, 60);
      return;
    }
    if ((key === 'Delete' || key === 'Backspace') && !mod) {
      if (!selection.size && !edgeSel) return;
      removeSelection();
      return handled();
    }
    if (key === 'Enter') {
      if (edgeSel) {
        editLabel(edgeSel);
        return handled();
      }
      if (single) {
        activate(single.id, mod);
        return handled();
      }
      return;
    }
    const dirs: Record<string, 'left' | 'right' | 'up' | 'down'> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
    if (dirs[key] && !e.altKey) {
      const d = dirs[key];
      const vx = d === 'left' ? -1 : d === 'right' ? 1 : 0;
      const vy = d === 'up' ? -1 : d === 'down' ? 1 : 0;
      if (mod) {
        const n = e.shiftKey ? 1 : 8;
        nudge(vx * n, vy * n);
        return handled();
      }
      const from = single ?? (focusId ? byId.get(focusId) : undefined);
      if (selection.size && from) {
        const next = nearestInDirection(doc.items, from, d, from.id);
        if (next) {
          select([next.id]);
          focusItem(next.id);
          ensureVisible(next);
        }
        return handled();
      }
      const n = e.shiftKey ? 256 : 64;
      setCamera({ x: cam.x - vx * n, y: cam.y - vy * n, z: cam.z });
      return handled();
    }
    const id = shortcuts.match(e, CANVAS_IDS) as CanvasShortcut | null;
    if (!id) return;
    if (id === 'canvasConnector' && single) startConnect(single.id);
    else if (TOOL_KEYS[id]) pickTool(TOOL_KEYS[id]!);
    else if (ACTION_KEYS[id]) runAction(ACTION_KEYS[id]!);
    else if (id === 'canvasZoomIn') zoomStep(1);
    else if (id === 'canvasZoomOut') zoomStep(-1);
    else if (id === 'canvasZoom100') zoomTo(1);
    else if (id === 'canvasZoomFit') fitAll();
    else if (id === 'canvasZoomSelection') fitSelection();
    handled();
  }

  /** After undo or redo: let go of what's gone, and keep the keys on the board if the focused card went with it. */
  function afterHistory() {
    const ids = new Set(doc.items.map((i) => i.id));
    if ([...selection].some((id) => !ids.has(id))) selection = new Set([...selection].filter((id) => ids.has(id)));
    if (edgeSel && !doc.edges.some((x) => x.id === edgeSel)) edgeSel = null;
    if (focusId && !ids.has(focusId)) focusId = null;
    void tick().then(() => {
      if (!viewport?.contains(document.activeElement)) focusBoard();
    });
  }

  function onKeyUp(e: KeyboardEvent) {
    if (e.key === ' ') space = false;
  }

  function onFocusIn(e: FocusEvent) {
    ringed = lastInput === 'key';
    const id = ((e.target as Element).closest?.('[data-item]') as HTMLElement | null)?.dataset.item;
    if (!id || editing) return;
    focusId = id;
    // Tabbing onto the board selects what it lands on.
    if (!selection.has(id) && !g) select([id]);
  }

  // ---------------------------------------------------------------- clipboard
  let clip: Board | null = null;
  let pasted = false;
  let cutPending = false;
  let pastes = 0;

  function clipOf(): Board | null {
    const items = doc.items.filter((i) => selection.has(i.id));
    if (!items.length) return null;
    const ids = new Set(items.map((i) => i.id));
    return { items, edges: doc.edges.filter((e) => ids.has(e.fromNode) && ids.has(e.toNode)) };
  }

  /** Whether the board has the keyboard (and isn't typing): copy and paste are its. */
  function owns(): boolean {
    const a = document.activeElement;
    return !!viewport && !!a && viewport.contains(a) && !editing && !a.closest('input, textarea, [contenteditable="true"]');
  }

  function pastePoint(): Point {
    return pointer && pointer.x >= 0 && pointer.y >= 0 && pointer.x <= width && pointer.y <= height ? toWorld(cam, pointer) : centreWorld();
  }

  function pasteBoard(b: Board) {
    const box = bounds(b.items);
    if (!box) return;
    const at = pastePoint();
    pastes++;
    const inView = intersects(viewRect(cam, width, height), box);
    const dx = inView ? 24 * pastes : at.x - (box.x + box.width / 2);
    const dy = inView ? 24 * pastes : at.y - (box.y + box.height / 2);
    const copy = cloneWithNewIds(b.items, b.edges, Math.round(dx), Math.round(dy), maxZ(doc.items) + 1);
    add(copy.items, { edges: copy.edges });
  }

  function onCopy(e: ClipboardEvent) {
    if (!owns()) return;
    const b = clipOf();
    if (!b) return;
    e.preventDefault();
    clip = b;
    pastes = 0;
    e.clipboardData?.setData(MIME, JSON.stringify(b));
    e.clipboardData?.setData('text/plain', boardText(b));
    if (e.type === 'cut') {
      cutPending = false;
      removeSelection();
    }
  }

  function onPaste(e: ClipboardEvent) {
    if (!owns()) return;
    pasted = true;
    const data = e.clipboardData;
    if (!data) return;
    e.preventDefault();
    const ours = data.getData(MIME);
    if (ours) {
      try {
        const b = JSON.parse(ours) as Board;
        if (Array.isArray(b.items) && Array.isArray(b.edges)) return pasteBoard({ items: b.items.map((i) => makeItem(i)), edges: b.edges.map((x) => makeEdge(x)) });
      } catch {
        /* not ours after all */
      }
    }
    const files = Array.from(data.files ?? []);
    if (files.length) return void addFiles(files, pastePoint());
    const item = textItem(data.getData('text/plain'), pastePoint(), maxZ(doc.items) + 1);
    if (item) add([item]);
  }

  // ---------------------------------------------------------------- dropping
  function onDragOver(e: DragEvent) {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (!treeDrag.id && !types.includes('Files') && !types.includes('text/uri-list') && !types.includes('text/plain')) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = treeDrag.id ? 'move' : 'copy';
  }

  function onDrop(e: DragEvent) {
    const at = toWorld(cam, screenPoint(e));
    const data = e.dataTransfer;
    if (treeDrag.id) {
      e.preventDefault();
      const id = treeDrag.id;
      if (id !== pageId) addPage(id, at);
      return;
    }
    if (!data) return;
    e.preventDefault();
    const files = Array.from(data.files ?? []);
    if (files.length) return void addFiles(files, at);
    // An address: shown in a card when the site can be (an embed card), a link card otherwise.
    const uri = data.getData('text/uri-list').split('\n').find((l) => l && !l.startsWith('#'));
    const item = uri ? urlItem(uri.trim(), '', at, maxZ(doc.items) + 1) : textItem(data.getData('text/plain'), at, maxZ(doc.items) + 1);
    if (item) add([item]);
  }

  // ---------------------------------------------------------------- labels
  function editLabel(id: string) {
    const ed = doc.edges.find((x) => x.id === id);
    if (!ed) return;
    selection = new Set();
    edgeSel = id;
    labelEdit = { id, value: ed.label };
  }

  function commitLabel(cancel = false) {
    const l = labelEdit;
    labelEdit = null;
    if (!l || cancel) return focusBoard();
    const ed = doc.edges.find((x) => x.id === l.id);
    if (ed && ed.label !== l.value.trim()) setEdge(l.id, { label: l.value.trim() });
    focusBoard();
  }

  function focusOnMount(el: HTMLInputElement) {
    el.focus();
    el.select();
  }

  // ---------------------------------------------------------------- menus
  function zoomMenu(anchorEl: HTMLElement) {
    ui.openMenuAt(anchorEl, [
      { header: t('canvas.zoom.title') },
      { label: t('canvas.zoom.in'), icon: 'plus', hint: shortcuts.label('canvasZoomIn'), action: () => zoomStep(1) },
      { label: t('canvas.zoom.out'), icon: 'minus', hint: shortcuts.label('canvasZoomOut'), action: () => zoomStep(-1) },
      { label: t('canvas.zoom.actual'), hint: shortcuts.label('canvasZoom100'), action: () => zoomTo(1) },
      { label: t('canvas.zoom.fit'), icon: 'fit', hint: shortcuts.label('canvasZoomFit'), action: () => fitAll() },
      { label: t('canvas.zoom.selection'), hint: shortcuts.label('canvasZoomSelection'), disabled: !selection.size, action: fitSelection },
      { separator: true },
      {
        label: t('canvas.zoom.snap'),
        checked: canvasSettings.snap,
        action: () => {
          canvasSettings.snap = !canvasSettings.snap;
          canvasSettings.save();
        },
      },
      { header: t('canvas.zoom.background') },
      { label: t('canvas.zoom.dots'), checked: canvasSettings.dots, action: () => ((canvasSettings.dots = true), canvasSettings.save()) },
      { label: t('canvas.zoom.plain'), checked: !canvasSettings.dots, action: () => ((canvasSettings.dots = false), canvasSettings.save()) },
    ]);
  }

  function onContextMenu(e: MouseEvent) {
    const el = e.target as Element;
    if (el.closest('.ctx, input, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
    const at = toWorld(cam, screenPoint(e));
    const itemId = (el.closest('[data-item]') as HTMLElement | null)?.dataset.item;
    const edgeId = (el.closest('[data-edge]') as HTMLElement | SVGElement | null)?.dataset.edge;
    let items: MenuItem[];
    if (itemId) {
      if (!selection.has(itemId)) select([itemId]);
      const i = byId.get(itemId)!;
      const one = selection.size === 1;
      items = [
        ...(one && hasText(i.kind) ? [{ label: t('canvas.menu.edit'), icon: 'pencil', hint: t('settings.keys.enter'), action: () => startEdit(i.id) }] : []),
        ...(one && i.page ? [{ label: t('common.actions.open'), icon: 'arrow-right', action: () => activate(i.id) }, { label: t('canvas.menu.openSide'), icon: 'split', action: () => activate(i.id, true) }] : []),
        ...(one && i.kind === 'link' && i.url && !i.page
          ? [
              { label: t('common.actions.open'), icon: 'external', action: () => activate(i.id) },
              { label: t('canvas.ctx.editLink'), icon: 'pencil', action: () => editLink(i) },
              ...(embedFor(i.url) ? [{ label: t('canvas.embed.showAsEmbed'), icon: 'browser', action: () => showAs(i, 'embed') }] : []),
            ]
          : []),
        ...(one && i.kind === 'embed' ? embedMenu(i) : []),
        ...(one && (i.kind === 'image' || i.kind === 'video') ? [{ label: t('canvas.ctx.describe'), icon: i.kind === 'video' ? 'film' : 'image', action: () => describe(i) }] : []),
        ...(one && i.kind === 'sticky'
          ? [{ separator: true } as const, ...STICKY_COLORS.map((c) => ({ label: t(c.label), checked: stickyColor(i.color) === c.key, action: () => setColor(c.key) }))]
          : []),
        { separator: true },
        ...(one ? [{ label: t('canvas.ctx.connect'), icon: 'connector', hint: shortcuts.label('canvasConnector'), action: () => startConnect(i.id) }] : []),
        { label: t('canvas.ctx.duplicate'), icon: 'copy', hint: comboLabel('Mod+KeyD'), action: duplicateSelection },
        { label: t('canvas.menu.front'), icon: 'front', action: () => restack(true) },
        { label: t('canvas.menu.back'), icon: 'back', action: () => restack(false) },
        { separator: true },
        { label: t('canvas.ctx.delete'), icon: 'trash', danger: true, hint: t('settings.keys.delete'), action: removeSelection },
      ];
    } else if (edgeId) {
      selection = new Set();
      edgeSel = edgeId;
      const ed = doc.edges.find((x) => x.id === edgeId)!;
      const ends = ed.fromEnd === 'arrow' && ed.toEnd === 'arrow' ? 'both' : ed.toEnd === 'arrow' ? 'end' : ed.fromEnd === 'arrow' ? 'start' : 'none';
      items = [
        { label: ed.label ? t('canvas.menu.editLabel') : t('canvas.menu.addLabel'), icon: 'text', hint: t('settings.keys.enter'), action: () => editLabel(edgeId) },
        { header: t('canvas.menu.arrows') },
        { label: t('canvas.menu.arrowNone'), checked: ends === 'none', action: () => setEdge(edgeId, { fromEnd: 'none', toEnd: 'none' }) },
        { label: t('canvas.menu.arrowEnd'), checked: ends === 'end', action: () => setEdge(edgeId, { fromEnd: 'none', toEnd: 'arrow' }) },
        { label: t('canvas.menu.arrowBoth'), checked: ends === 'both', action: () => setEdge(edgeId, { fromEnd: 'arrow', toEnd: 'arrow' }) },
        { label: t('canvas.menu.reverse'), action: () => setEdge(edgeId, { fromNode: ed.toNode, toNode: ed.fromNode, fromSide: ed.toSide, toSide: ed.fromSide, fromEnd: ed.toEnd, toEnd: ed.fromEnd }) },
        { separator: true },
        { label: t('canvas.ctx.delete'), icon: 'trash', danger: true, hint: t('settings.keys.delete'), action: removeSelection },
      ];
    } else {
      items = [
        { label: t('canvas.menu.addText'), icon: 'text', hint: shortcuts.label('canvasText'), action: () => placeAt('text', at) },
        { label: t('canvas.menu.addSticky'), icon: 'sticky', hint: shortcuts.label('canvasSticky'), action: () => placeAt('sticky', at) },
        ...(clip ? [{ label: t('canvas.menu.paste'), icon: 'clipboard', action: () => pasteBoard(clip!) }] : []),
        { separator: true },
        { label: t('canvas.menu.selectAll'), disabled: empty, action: () => select(doc.items.map((i) => i.id)) },
        { label: t('canvas.zoom.fit'), icon: 'fit', hint: shortcuts.label('canvasZoomFit'), action: () => fitAll() },
      ];
    }
    ui.openMenu({ x: e.clientX, y: e.clientY, items });
  }

  function editLink(i: Item) {
    const el = elementOf(i.id);
    linkField = { anchor: el ?? viewport!, at: { x: i.x, y: i.y }, edit: i.id, url: i.url, title: i.title, mode: i.kind === 'embed' ? 'embed' : 'link' };
  }

  /** An embed card's menu: load or play it, load it again, the browser, back to a link card, its address. */
  function embedMenu(i: Item): MenuItem[] {
    const el = elementOf(i.id);
    const standIn = el?.querySelector('[data-play]');
    const again = el?.querySelector<HTMLButtonElement>('[data-reload]');
    const e = embedFor(i.url);
    const url = normalizeUrl(i.url);
    return [
      ...(standIn
        ? [{ label: t(e?.plays ? 'canvas.embed.play' : 'canvas.embed.load'), icon: e?.plays ? 'play' : 'browser', hint: t('settings.keys.enter'), action: () => activate(i.id) }]
        : []),
      ...(again ? [{ label: t('canvas.embed.reload'), icon: 'reload', action: () => again.click() }] : []),
      ...(url ? [{ label: t('canvas.embed.openBrowser'), icon: 'external', action: () => openOutside(i) }] : []),
      { label: t('canvas.embed.showAsLink'), icon: 'link', action: () => showAs(i, 'link') },
      { label: t('canvas.ctx.editLink'), icon: 'pencil', action: () => editLink(i) },
    ];
  }

  /** An embed card's address in the system browser (only an http(s) address ever goes there). */
  function openOutside(i: Item) {
    const url = normalizeUrl(i.url);
    if (url) openUrl(url).catch(ui.error);
  }

  /**
   * An embed card as a link card, or a link card as an embed card: the same address and
   * title, the place kept (its top left), the size of the new kind (a site's own size for
   * an embed). One step to undo.
   */
  function showAs(i: Item, kind: 'link' | 'embed') {
    let fields: Partial<Item>;
    if (kind === 'link') {
      const lim = sizeLimits('link');
      fields = { kind: 'link', width: Math.min(lim.maxW, Math.max(lim.minW, defaultSize('link').width)), height: LINK_HEIGHT };
    } else {
      const e = embedFor(i.url);
      if (!e) return;
      fields = { kind: 'embed', url: e.url, ...embedCard(e, CAPTION) };
    }
    doc.change(() => ({ items: replace(i.id, fields) }));
    focusItem(i.id);
  }

  // ---------------------------------------------------------------- life
  onMount(() => {
    const vp = viewport!;
    vp.addEventListener('wheel', onWheel, { passive: false });
    const ro = new ResizeObserver(() => {
      width = vp.clientWidth;
      height = vp.clientHeight;
      if (!ready && width && height) {
        const saved = canvasSettings.view(pageId);
        if (saved) Object.assign(cam, { ...saved, z: clampZoom(saved.z) });
        else fitAll(false);
        ready = true;
      }
      cull(true);
      schedule();
    });
    ro.observe(vp);
    const blur = () => (space = false);
    window.addEventListener('blur', blur);
    const keyInput = (e: KeyboardEvent) => {
      if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Alt' && e.key !== 'Meta') lastInput = 'key';
    };
    const pointerInput = () => (lastInput = 'pointer');
    window.addEventListener('keydown', keyInput, true);
    window.addEventListener('pointerdown', pointerInput, true);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCopy);
    document.addEventListener('paste', onPaste);
    const unregister = register(pageId, {
      doc,
      selected: () => [...selection],
      add(b: Board) {
        const existing = bounds(doc.items);
        const incoming = bounds(b.items);
        if (!incoming) return;
        const dx = existing ? existing.x + existing.width + 120 - incoming.x : -incoming.x;
        const dy = existing ? existing.y - incoming.y : -incoming.y;
        const copy = cloneWithNewIds(b.items, b.edges, Math.round(dx), Math.round(dy), maxZ(doc.items) + 1);
        add(copy.items, { edges: copy.edges });
        void tick().then(fitSelection);
      },
      view: () => ({ ...cam }),
    });
    return () => {
      vp.removeEventListener('wheel', onWheel);
      ro.disconnect();
      window.removeEventListener('blur', blur);
      window.removeEventListener('keydown', keyInput, true);
      window.removeEventListener('pointerdown', pointerInput, true);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCopy);
      document.removeEventListener('paste', onPaste);
      unregister();
    };
  });

  onDestroy(() => {
    cancelAnimationFrame(raf);
    clearTimeout(saveTimer);
    clearTimeout(guideTimer);
    if (ready) canvasSettings.saveView(pageId, cam);
  });

  const cursor = $derived(
    panning || moving ? 'grabbing' : space || tool === 'hand' ? 'grab' : tool === 'text' || tool === 'sticky' || tool === 'rect' || tool === 'ellipse' || connectMode ? 'crosshair' : '',
  );
  const edgeName = (v: EdgeView) => {
    const a = nameOf(byId.get(v.e.fromNode));
    const b = nameOf(byId.get(v.e.toNode));
    return v.e.label ? t('canvas.connectorLabelled', { from: a, to: b, label: v.e.label }) : t('canvas.connector', { from: a, to: b });
  };
  const HANDLE_CURSOR: Record<Handle, string> = { n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', ne: 'nesw-resize', sw: 'nesw-resize', nw: 'nwse-resize', se: 'nwse-resize' };
</script>

<div class="board">
  <Toolbar {tool} shape={shapeKind} onpick={pickTool} onaction={runAction} />

  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div
    class="viewport"
    class:busy={!!moving || resizing || panning}
    class:media-off={mediaOff}
    class:canvas-ring={ringed}
    bind:this={viewport}
    role="group"
    aria-label={t('canvas.label', { title: title || t('common.untitled') })}
    aria-roledescription={t('canvas.roleDescription')}
    tabindex={empty ? 0 : -1}
    style:cursor={cursor || undefined}
    onpointerdown={onPointerDown}
    onpointermove={onPointerMove}
    onpointerup={onPointerUp}
    onpointercancel={onPointerUp}
    onpointerleave={() => (hover = null)}
    ondblclick={onDblClick}
    oncontextmenu={onContextMenu}
    onkeydown={onKeyDown}
    onkeyup={onKeyUp}
    onfocusin={onFocusIn}
    ondragover={onDragOver}
    ondrop={onDrop}
    onscroll={(e) => ((e.currentTarget.scrollLeft = 0), (e.currentTarget.scrollTop = 0))}
  >
    <div class="dots" bind:this={dotsEl} aria-hidden="true"></div>
    <div class="dots" bind:this={fineEl} aria-hidden="true"></div>

    {#if empty}
      <div class="empty" transition:fade={{ duration: 180 }}>
        <svg class="ghost" width="232" height="120" viewBox="0 0 232 120" fill="none" aria-hidden="true">
          <rect x="1" y="14" width="88" height="56" rx="10" fill="var(--fill)" stroke="var(--separator-strong)" />
          <rect x="15" y="30" width="44" height="5" rx="2.5" fill="var(--separator-strong)" /><rect x="15" y="43" width="60" height="5" rx="2.5" fill="var(--separator)" />
          <rect x="143" y="2" width="88" height="56" rx="10" fill="var(--fill)" stroke="var(--separator-strong)" />
          <rect x="157" y="18" width="40" height="5" rx="2.5" fill="var(--separator-strong)" /><rect x="157" y="31" width="58" height="5" rx="2.5" fill="var(--separator)" />
          <rect x="104" y="72" width="64" height="44" rx="6" fill="var(--fill-2)" stroke="var(--separator-strong)" />
          <path d="M91 42 C 112 42, 120 30, 139 30" stroke="var(--text-4)" stroke-width="1.5" stroke-linecap="round" opacity=".7" />
          <path d="M133 25.5 l6 4.5 -6.5 3.2" stroke="var(--text-4)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity=".7" />
          <path d="M60 71 C 66 92, 86 94, 100 94" stroke="var(--text-4)" stroke-width="1.5" stroke-linecap="round" opacity=".7" />
          <path d="M94 89.5 l6 4.5 -5 5" stroke="var(--text-4)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity=".7" />
        </svg>
        <h2>{t('canvas.empty.title')}</h2>
        <p>{t('canvas.empty.body')}</p>
        <div class="acts">
          <button class="btn primary" onclick={() => placeAt('sticky', centreWorld())} data-tip-key={shortcuts.label('canvasSticky')}>{t('canvas.empty.addNote')}</button>
          <button class="btn" onclick={(e) => (picker = { kind: 'page', anchor: e.currentTarget, at: centreWorld() })}>{t('canvas.empty.addPage')}</button>
        </div>
        <p class="hint">{t('canvas.empty.hint')}</p>
      </div>
    {/if}

    <div class="world" bind:this={world}>
      <svg class="links" role="group" aria-label={t('canvas.connectors')}>
        {#each edgeViews as v (v.e.id)}
          <g class="edge" class:selected={edgeSel === v.e.id} data-edge={v.e.id} role="img" aria-label={edgeName(v)}>
            <path class="hit" d={v.d} />
            <path class="line" d={v.d} />
            {#each v.heads as h, n (n)}<path class="line" d={h} />{/each}
          </g>
        {/each}
        {#if preview}
          <g class="edge drawing" aria-hidden="true">
            <path class="line" d={preview.d} />
            <path class="line" d={preview.head} />
          </g>
        {/if}
      </svg>

      <div class="labels">
        {#each edgeViews as v (v.e.id)}
          {#if v.e.label && labelEdit?.id !== v.e.id}
            <div class="edge-label" class:selected={edgeSel === v.e.id} data-edge={v.e.id} style:transform="translate({v.mid.x}px, {v.mid.y}px) translate(-50%, -50%)" aria-hidden="true">{v.e.label}</div>
          {/if}
        {/each}
      </div>

      <div class="items">
        {#each visible as item (item.id)}
          <ItemView
            {item}
            selected={selection.has(item.id) || connectMode?.target === item.id}
            editing={editing === item.id}
            moving={!!moving?.has(item.id)}
            appear={fresh.has(item.id)}
            tabindex={item.id === tabStop ? 0 : -1}
            oncommit={onCommit}
            ongrow={onGrow}
            onstop={onStop}
            onstill={onStill}
          />
        {/each}
      </div>

      <div class="overlay" class:out={guidesOut}>
        {#if single && handles.length && !editing}
          <div class="frame" style:transform="translate({single.x}px, {single.y}px)" style:width="{single.width}px" style:height="{single.height}px">
            {#each handles as h (h)}
              <div class="handle h-{h}" data-handle={h} style:cursor={HANDLE_CURSOR[h]}></div>
            {/each}
          </div>
        {/if}

        {#if anchorsFor}
          {#each SIDES as s (s)}
            {@const a = anchor(anchorsFor, s)}
            <div class="anchor" data-anchor={s} data-of={anchorsFor.id} style:transform="translate({a.x}px, {a.y}px)"></div>
          {/each}
        {/if}

        {#if selectedEdge && !link}
          <div class="end" data-edge-end="from" style:transform="translate({selectedEdge.p0.x}px, {selectedEdge.p0.y}px)"></div>
          <div class="end" data-edge-end="to" style:transform="translate({selectedEdge.p1.x}px, {selectedEdge.p1.y}px)"></div>
        {/if}

        {#each guides as gd, n (n)}
          {#if gd.axis === 'x'}
            <div class="guide v" style:transform="translate({gd.at}px, {gd.from}px)" style:height="{gd.to - gd.from}px"></div>
            {#each gd.ticks as tk, m (m)}<div class="tick h" style:transform="translate({gd.at}px, {tk}px)"></div>{/each}
          {:else}
            <div class="guide h" style:transform="translate({gd.from}px, {gd.at}px)" style:width="{gd.to - gd.from}px"></div>
            {#each gd.ticks as tk, m (m)}<div class="tick v" style:transform="translate({tk}px, {gd.at}px)"></div>{/each}
          {/if}
        {/each}
        {#each gaps as gp, n (n)}
          <div class="gap {gp.axis}" style:transform={gp.axis === 'x' ? `translate(${gp.from}px, ${gp.at}px)` : `translate(${gp.at}px, ${gp.from}px)`} style:width={gp.axis === 'x' ? `${gp.to - gp.from}px` : undefined} style:height={gp.axis === 'y' ? `${gp.to - gp.from}px` : undefined}>
            <i></i><i></i>
          </div>
        {/each}
        {#if gapValue !== null && gaps.length}
          {@const gp = gaps[0]}
          <div class="hud" style:transform={gp.axis === 'x' ? `translate(${(gp.from + gp.to) / 2}px, ${gp.at}px) scale(var(--inv)) translate(-50%, 8px)` : `translate(${gp.at}px, ${(gp.from + gp.to) / 2}px) scale(var(--inv)) translate(8px, -50%)`}>{Math.round(gapValue)}</div>
        {/if}

        {#if marquee}
          <div class="marquee" style:transform="translate({marquee.x}px, {marquee.y}px)" style:width="{marquee.width}px" style:height="{marquee.height}px"></div>
        {/if}

        {#if sizePill}
          <div class="hud" style:transform="translate({sizePill.x + sizePill.width / 2}px, {sizePill.y + sizePill.height}px) scale(var(--inv)) translate(-50%, 12px)">{Math.round(sizePill.width)} × {Math.round(sizePill.height)}</div>
        {/if}

        {#if labelEdit && selectedEdge}
          <input
            class="label-edit"
            style:transform="translate({selectedEdge.mid.x}px, {selectedEdge.mid.y}px) translate(-50%, -50%)"
            bind:value={labelEdit.value}
            aria-label={t('canvas.labelField')}
            placeholder={t('canvas.labelField')}
            use:focusOnMount
            onkeydown={(e) => {
              if (e.key === 'Enter') commitLabel();
              else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                commitLabel(true);
              }
            }}
            onblur={() => labelEdit && commitLabel()}
          />
        {/if}

        {#if ctxItem}
          {@const i = ctxItem}
          <div
            class="ctx popover"
            role="toolbar"
            aria-label={t('canvas.ctx.label')}
            style:transform="translate({i.x + i.width / 2}px, {ctxBelow ? i.y + i.height : i.y}px) scale(var(--inv)) translate(-50%, {ctxBelow ? '12px' : 'calc(-100% - 12px)'})"
          >
            {#if i.kind === 'sticky'}
              {#each STICKY_COLORS as c (c.key)}
                <button class="sw" class:on={stickyColor(i.color) === c.key} data-sticky={c.key} aria-label={t(c.label)} aria-pressed={stickyColor(i.color) === c.key} data-tip={t(c.label)} onclick={() => setColor(c.key)}><i></i></button>
              {/each}
              <span class="sep" aria-hidden="true"></span>
            {:else if i.kind === 'image' || i.kind === 'video'}
              <button class="tool" onclick={() => describe(i)} aria-label={t('canvas.ctx.describe')} data-tip={t('canvas.ctx.describe')}><Icon name="text" size={16} /></button>
              <span class="sep" aria-hidden="true"></span>
            {:else if i.kind === 'link' && !i.page}
              <button class="tool" onclick={() => editLink(i)} aria-label={t('canvas.ctx.editLink')} data-tip={t('canvas.ctx.editLink')}><Icon name="pencil" size={16} /></button>
              <button class="tool" onclick={() => activate(i.id)} aria-label={t('common.actions.open')} data-tip={t('common.actions.open')}><Icon name="external" size={16} /></button>
              <span class="sep" aria-hidden="true"></span>
            {:else if i.kind === 'embed'}
              <!-- Open here means the system browser: the card itself loads with a click or Enter. -->
              <button class="tool" onclick={() => editLink(i)} aria-label={t('canvas.ctx.editLink')} data-tip={t('canvas.ctx.editLink')}><Icon name="pencil" size={16} /></button>
              <button class="tool" onclick={() => openOutside(i)} aria-label={t('canvas.embed.openBrowser')} data-tip={t('canvas.embed.openBrowser')}><Icon name="external" size={16} /></button>
              <span class="sep" aria-hidden="true"></span>
            {:else if i.page}
              <button class="tool" onclick={() => activate(i.id)} aria-label={t('common.actions.open')} data-tip={t('common.actions.open')}><Icon name="arrow-right" size={16} /></button>
              <span class="sep" aria-hidden="true"></span>
            {/if}
            <button class="tool" onclick={duplicateSelection} aria-label={t('canvas.ctx.duplicate')} data-tip={t('canvas.ctx.duplicate')}><Icon name="copy" size={16} /></button>
            <button class="tool" onclick={() => startConnect(i.id)} aria-label={t('canvas.ctx.connect')} data-tip={t('canvas.ctx.connect')} data-tip-key={shortcuts.label('canvasConnector')}><Icon name="connector" size={16} /></button>
            <button class="tool" onclick={removeSelection} aria-label={t('canvas.ctx.delete')} data-tip={t('canvas.ctx.delete')}><Icon name="trash" size={16} /></button>
          </div>
        {/if}
      </div>
    </div>

  </div>

  <ZoomBar {zoom} onin={() => zoomStep(1)} onout={() => zoomStep(-1)} onfit={() => fitAll()} onmenu={zoomMenu} />

  <div class="said" role="status" aria-live="polite">{said}</div>

  <!-- Keyed: opening again while the last one fades out starts a fresh one (its own search), not the fading one. -->
  {#if picker}
    {@const p = picker}
    {#key p}
    <Picker
      anchor={p.anchor}
      kind={p.kind}
      exclude={pageId}
      onpick={(id) => {
        // `p` follows `picker`: read it before closing.
        const at = p.at;
        picker = null;
        addPage(id, at);
      }}
      onclose={() => (picker = null)}
    />
    {/key}
  {/if}
  {#if linkField}
    {@const l = linkField}
    {#key l}
    <LinkField
      anchor={l.anchor}
      url={l.url}
      title={l.title}
      mode={l.mode}
      onsubmit={({ url, title: name }) => {
        // `l` follows `linkField`: read it before closing.
        const { edit, at, mode } = l;
        linkField = null;
        // Another address: a video card's still was the old video's, so it goes (the card asks for the new one).
        if (edit) return doc.change(() => ({ items: replace(edit, { url, title: name, ...(doc.itemById(edit)?.url !== url ? { src: '' } : {}) }) }));
        // The Link tool makes a link card for any address; the Embed tool and the Video tool's
        // address show the site in the card.
        const embed = mode === 'link' ? null : embedFor(url);
        add([embed ? embedItem(embed, name, at, maxZ(doc.items) + 1) : linkItem(url, name, at, maxZ(doc.items) + 1)]);
      }}
      onclose={() => (linkField = null)}
    />
    {/key}
  {/if}
</div>

<style>
  .board {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--canvas-bg);
    user-select: none;
    -webkit-user-select: none;
  }
  .viewport {
    position: absolute;
    inset: 0;
    overflow: hidden;
    outline: none;
    touch-action: none;
  }
  /* Only when the keyboard brought focus here (`ringed`): never after a click. */
  .viewport.canvas-ring:focus-visible {
    box-shadow: inset 0 0 0 2px var(--sel-ink);
  }
  .viewport.media-off :global(.item video),
  .viewport.media-off :global(.item iframe) {
    pointer-events: none;
  }
  .dots {
    position: absolute;
    inset: 0;
    pointer-events: none;
    background-image: radial-gradient(circle, var(--canvas-dot) 0.75px, transparent 1.25px);
    opacity: 0;
  }
  .world {
    position: absolute;
    left: 0;
    top: 0;
    width: 0;
    height: 0;
    transform-origin: 0 0;
    --inv: 1;
    --z: 1;
  }
  .busy .world {
    will-change: transform;
  }
  /* Connectors: above the background, below the cards. */
  .links {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 0;
    width: 1px;
    height: 1px;
    overflow: visible;
    pointer-events: none;
  }
  .edge .line {
    fill: none;
    stroke: var(--text-3);
    stroke-width: calc(clamp(1px, 1.5px * var(--z), 3px) * var(--inv));
    stroke-linecap: round;
    stroke-linejoin: round;
    transition:
      stroke var(--dur-fast) var(--ease),
      stroke-width var(--dur-fast) var(--ease);
  }
  .edge .hit {
    fill: none;
    stroke: transparent;
    stroke-width: calc(24px * var(--inv));
    pointer-events: stroke;
  }
  .edge:hover .line {
    stroke: var(--text-2);
    stroke-width: calc(clamp(1px, 2px * var(--z), 3px) * var(--inv));
  }
  .edge.selected .line {
    stroke: var(--sel-ink);
    stroke-width: calc(clamp(1px, 2px * var(--z), 3px) * var(--inv));
  }
  .edge.drawing .line {
    stroke: var(--sel-ink);
  }
  .labels {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 0;
  }
  /* (Not .pill: that's the app's tag pill, and its dark rule would win.) */
  .edge-label {
    position: absolute;
    left: 0;
    top: 0;
    display: flex;
    align-items: center;
    max-width: 200px;
    height: 22px;
    box-sizing: border-box;
    padding: 0 10px;
    overflow: hidden;
    border-radius: var(--r-full);
    background: var(--bg-elevated);
    box-shadow:
      0 0 0 0.5px var(--hairline),
      var(--shadow-sm);
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    color: var(--text-2);
    white-space: nowrap;
    text-overflow: ellipsis;
    --corner-shape: round;
  }
  .edge-label.selected {
    box-shadow:
      0 0 0 1.5px var(--sel-ink),
      var(--shadow-sm);
    color: var(--text);
  }
  .items {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 1;
  }
  .overlay {
    position: absolute;
    left: 0;
    top: 0;
    z-index: 2;
    pointer-events: none;
  }
  .overlay > * {
    position: absolute;
    left: 0;
    top: 0;
  }
  .frame {
    box-sizing: border-box;
  }
  .handle {
    position: absolute;
    width: calc(8px * var(--inv));
    height: calc(8px * var(--inv));
    margin: calc(-4px * var(--inv)) 0 0 calc(-4px * var(--inv));
    box-sizing: border-box;
    border: calc(1.5px * var(--inv)) solid var(--sel-ink);
    border-radius: calc(2px * var(--inv));
    background: var(--bg-elevated);
    pointer-events: auto;
  }
  /* A 24px target round the 8px mark. */
  .handle::after {
    content: '';
    position: absolute;
    inset: calc(-8px * var(--inv));
  }
  .h-nw { left: 0; top: 0; }
  .h-n { left: 50%; top: 0; }
  .h-ne { left: 100%; top: 0; }
  .h-e { left: 100%; top: 50%; }
  .h-se { left: 100%; top: 100%; }
  .h-s { left: 50%; top: 100%; }
  .h-sw { left: 0; top: 100%; }
  .h-w { left: 0; top: 50%; }
  .anchor,
  .end {
    box-sizing: border-box;
    border-radius: 50%;
    background: var(--bg-elevated);
    pointer-events: auto;
    cursor: crosshair;
    --corner-shape: round;
  }
  .anchor {
    width: calc(8px * var(--inv));
    height: calc(8px * var(--inv));
    margin: calc(-4px * var(--inv)) 0 0 calc(-4px * var(--inv));
    border: calc(1.5px * var(--inv)) solid var(--sel-ink);
  }
  .end {
    width: calc(10px * var(--inv));
    height: calc(10px * var(--inv));
    margin: calc(-5px * var(--inv)) 0 0 calc(-5px * var(--inv));
    border: calc(1.5px * var(--inv)) solid var(--sel-ink);
    cursor: grab;
  }
  .anchor::after,
  .end::after {
    content: '';
    position: absolute;
    inset: calc(-8px * var(--inv));
    border-radius: 50%;
  }
  .guide,
  .tick {
    background: var(--sel-ink);
    transition: opacity var(--dur-fast) var(--ease);
  }
  .guide.v {
    width: calc(1px * var(--inv));
    margin-left: calc(-0.5px * var(--inv));
  }
  .guide.h {
    height: calc(1px * var(--inv));
    margin-top: calc(-0.5px * var(--inv));
  }
  .tick.h {
    width: calc(8px * var(--inv));
    height: calc(1px * var(--inv));
    margin: calc(-0.5px * var(--inv)) 0 0 calc(-4px * var(--inv));
  }
  .tick.v {
    width: calc(1px * var(--inv));
    height: calc(8px * var(--inv));
    margin: calc(-4px * var(--inv)) 0 0 calc(-0.5px * var(--inv));
  }
  .gap {
    transition: opacity var(--dur-fast) var(--ease);
  }
  .gap.x {
    height: 0;
  }
  .gap.y {
    width: 0;
  }
  .gap::before {
    content: '';
    position: absolute;
    background: var(--sel-ink);
  }
  .gap.x::before {
    left: 0;
    right: 0;
    top: calc(-0.5px * var(--inv));
    height: calc(1px * var(--inv));
  }
  .gap.y::before {
    top: 0;
    bottom: 0;
    left: calc(-0.5px * var(--inv));
    width: calc(1px * var(--inv));
  }
  .gap i {
    position: absolute;
    background: var(--sel-ink);
  }
  .gap.x i {
    top: calc(-4px * var(--inv));
    width: calc(1px * var(--inv));
    height: calc(8px * var(--inv));
  }
  .gap.x i:first-child {
    left: 0;
  }
  .gap.x i:last-child {
    right: 0;
  }
  .gap.y i {
    left: calc(-4px * var(--inv));
    width: calc(8px * var(--inv));
    height: calc(1px * var(--inv));
  }
  .gap.y i:first-child {
    top: 0;
  }
  .gap.y i:last-child {
    bottom: 0;
  }
  .overlay.out .guide,
  .overlay.out .tick,
  .overlay.out .gap,
  .overlay.out .hud {
    opacity: 0;
  }
  .hud {
    display: flex;
    align-items: center;
    height: 20px;
    padding: 0 8px;
    transform-origin: 0 0;
    border-radius: var(--r-full);
    background: var(--ink);
    color: var(--on-ink);
    font-size: var(--fs-caption);
    font-weight: var(--fw-550);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    --corner-shape: round;
  }
  .marquee {
    box-sizing: border-box;
    border: calc(1px * var(--inv)) solid color-mix(in srgb, var(--sel-ink) 50%, transparent);
    border-radius: calc(2px * var(--inv));
    background: color-mix(in srgb, var(--sel-ink) 6%, transparent);
  }
  .label-edit {
    width: 160px;
    height: 22px;
    box-sizing: border-box;
    padding: 0 10px;
    border: none;
    border-radius: var(--r-full);
    background: var(--bg-elevated);
    box-shadow:
      0 0 0 1.5px var(--sel-ink),
      var(--shadow-sm);
    font-size: var(--fs-footnote);
    font-weight: var(--fw-500);
    text-align: center;
    outline: none;
    pointer-events: auto;
    user-select: text;
    --corner-shape: round;
  }
  .ctx {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    transform-origin: 0 0;
    border-radius: var(--r-xl);
    pointer-events: auto;
    animation: ctx-in var(--dur-fast) var(--ease);
  }
  @keyframes ctx-in {
    from {
      opacity: 0;
    }
  }
  .ctx .tool {
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: max(0px, calc(var(--r-xl) - 4px));
    color: var(--text-2);
    transition:
      background-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }
  .ctx .tool:hover {
    background: var(--fill);
    color: var(--text);
  }
  .ctx .tool:focus-visible,
  .ctx .sw:focus-visible {
    outline: 2px solid var(--sel-ink);
    outline-offset: 2px;
  }
  .sw {
    display: grid;
    place-items: center;
    width: 24px;
    height: 32px;
  }
  .sw i {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: var(--st-fill);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 22%, transparent);
    --corner-shape: round;
  }
  .sw.on i {
    box-shadow:
      inset 0 0 0 1px color-mix(in srgb, var(--text) 22%, transparent),
      0 0 0 2px var(--bg-elevated),
      0 0 0 3.5px var(--sel-ink);
  }
  .ctx .sep {
    flex: none;
    width: 1px;
    height: 16px;
    margin: 0 4px;
    background: var(--separator-strong);
    opacity: 0.7;
  }
  .empty {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding-bottom: 56px;
    text-align: center;
    pointer-events: none;
  }
  .ghost {
    margin-bottom: 28px;
  }
  .empty h2 {
    margin: 0;
    font-size: 17px;
    font-weight: var(--fw-650);
    letter-spacing: -0.016em;
  }
  .empty p {
    max-width: 340px;
    margin: 8px 0 0;
    font-size: var(--fs-body-ui);
    line-height: 1.5;
    color: var(--text-3);
  }
  .acts {
    display: flex;
    gap: 8px;
    margin-top: 20px;
    pointer-events: auto;
  }
  .empty .hint {
    margin-top: 16px;
    font-size: var(--fs-footnote);
  }
  .said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  @media (pointer: coarse) {
    .handle {
      width: calc(12px * var(--inv));
      height: calc(12px * var(--inv));
      margin: calc(-6px * var(--inv)) 0 0 calc(-6px * var(--inv));
    }
    .handle::after {
      inset: calc(-16px * var(--inv));
    }
  }
</style>
