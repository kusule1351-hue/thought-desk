<script lang="ts" module>
  /** A page preview's first lines, kept per page while its body hasn't changed. */
  const excerpts = new Map<string, { at: number; lines: string[] }>();
  /** What sites said about being framed (embed.rs), until the app closes: a page asked once isn't asked again. */
  const verdicts = new Map<string, 'allowed' | 'blocked'>();
  /** Video stills already shown this session: drawn again, they appear at once (no fade). */
  const shownStills = new Set<string>();
</script>

<script lang="ts">
  /**
   * One item on a canvas, drawn in world units (Board.svelte scales the whole
   * world). It's placed with a transform, so moving it lays out nothing else.
   * Only the item being edited mounts an editor. Pointer and keys are handled
   * by the board, which knows every item; this only draws.
   *
   * The look follows docs/canvas.md (Design): white cards with --shadow-card,
   * sticky notes in their muted colour (app.css [data-sticky]), outlined
   * shapes, and the selection drawn outside the edge in --sel-ink at a
   * constant 2 screen px (--inv is 1/zoom, set on the world by the board).
   */
  import type { Editor } from '@tiptap/core';
  import { openUrl } from '@tauri-apps/plugin-opener';
  import { untrack } from 'svelte';
  import { normalizeFileUrl, storedName, api } from '../api';
  import { t, type TextKey } from '../i18n';
  import { prefs } from '../prefs.svelte';
  import { store } from '../store.svelte';
  import { textOf } from '../sync/text';
  import { relativeWhen } from '../time';
  import { ui } from '../ui.svelte';
  import Icon from '../components/Icon.svelte';
  import PageIcon from '../components/PageIcon.svelte';
  import { stickyColor } from './colors';
  import { hasText, hostOf, normalizeUrl, plainText, type Item, type Json } from './model';
  import { embedFor } from './providers';
  import { contentHtml, editorContent, mountEditor } from './richtext';
  import { forgetStill, isStill, rememberStill, stillFor, stillKey } from './thumbs';
  import { library } from '../library.svelte';

  let {
    item,
    selected = false,
    editing = false,
    moving = false,
    appear = false,
    tabindex = -1,
    oncommit,
    ongrow,
    onstop,
    onstill,
  }: {
    item: Item;
    selected?: boolean;
    editing?: boolean;
    moving?: boolean;
    /** Just made here: it grows in. */
    appear?: boolean;
    /** The board's one tab stop (roving): 0 for the item that takes focus. */
    tabindex?: number;
    /** Typing ended: the words and the height they need. */
    oncommit: (id: string, content: Json[], height: number) => void;
    /** While typing: the words need this much height. */
    ongrow: (id: string, height: number) => void;
    onstop: () => void;
    /** A video card's still came (a library address), or its file is gone (''): kept without an undo step. */
    onstill?: (id: string, src: string) => void;
  } = $props();

  const meta = $derived(item.page ? store.byId.get(item.page) : undefined);
  const isDb = $derived(item.kind === 'link' && !!item.page);
  const KIND_KEYS: Record<string, TextKey> = {
    text: 'canvas.kinds.text',
    sticky: 'canvas.kinds.sticky',
    image: 'canvas.kinds.image',
    video: 'canvas.kinds.video',
    embed: 'canvas.kinds.embed',
    page: 'canvas.kinds.page',
    link: 'canvas.kinds.link',
  };
  const kindKey = $derived<TextKey>(
    item.kind === 'shape' ? (item.shape === 'ellipse' ? 'canvas.kinds.ellipse' : 'canvas.kinds.rect') : isDb ? 'canvas.kinds.database' : (KIND_KEYS[item.kind] ?? 'canvas.kinds.text'),
  );
  const kindName = $derived(t(kindKey));
  const words = $derived(hasText(item.kind) ? plainText(item.content) : '');
  /** An embed card's site and frame (providers.ts); null for an address no card can show. */
  const embed = $derived(item.kind === 'embed' ? embedFor(item.url) : null);
  /** The site's host, without "www." (an embed card's caption and notes). */
  const site = $derived(embed?.host ?? hostOf(item.url));
  const title = $derived.by(() => {
    if (item.kind === 'page' || isDb) return meta?.title || (isDb ? t('common.untitledDatabase') : t('common.untitled'));
    if (item.kind === 'link') return item.title || hostOf(item.url);
    if (item.kind === 'image') return item.title || t('canvas.kinds.image');
    if (item.kind === 'video') return item.title || t('canvas.kinds.video');
    if (item.kind === 'embed') return item.title || embed?.label || site || t('canvas.kinds.embed');
    return words.replace(/\s+/g, ' ').trim();
  });

  // Web embeds (docs/canvas.md, Web embeds). Nothing from the site until the card is
  // clicked. Then a site with its own embed form (a video, a document) loads at once; any
  // other page is first asked whether it may be framed (embed.rs), and one that says no,
  // or never finishes loading, shows a link card instead. The frame goes when the card is
  // drawn no more (scrolled far off, or deleted): nothing keeps playing out of sight.
  /** The card was clicked: its frame is shown. */
  let loaded = $state(false);
  /** Asking the site whether it may be framed. */
  let checking = $state(false);
  /** Why the page can't show here: the site refused, or it took too long. */
  let failure = $state<'' | 'refused' | 'slow'>(untrack(() => (embed && verdicts.get(embed.src) === 'blocked' ? 'refused' : '')));
  /** Bumped by Reload: a fresh frame. */
  let nonce = $state(0);
  const fallback = $derived(item.kind === 'embed' && (!embed || !!failure));
  // Another address (Edit Link): back to the still stand-in.
  let shownUrl = untrack(() => item.url);
  $effect(() => {
    const url = item.url;
    if (url === shownUrl) return;
    shownUrl = url;
    untrack(() => {
      loaded = false;
      checking = false;
      failure = embed && verdicts.get(embed.src) === 'blocked' ? 'refused' : '';
    });
  });

  async function start() {
    const e = embed;
    if (!e || loaded || checking) return;
    failure = '';
    const known = verdicts.get(e.src);
    if (e.known || known === 'allowed') {
      loaded = true;
      return;
    }
    if (known === 'blocked') {
      failure = 'refused';
      return;
    }
    checking = true;
    let verdict: 'allowed' | 'blocked' | 'unknown' = 'unknown';
    try {
      verdict = (await api.embedCheck(e.src)).verdict;
    } catch {
      // No answer: the frame is tried, and the load timer below still catches a page that never comes.
    }
    // The card moved on meanwhile (another address, or Reload).
    if (!checking || embed?.src !== e.src) return;
    checking = false;
    if (verdict !== 'unknown') verdicts.set(e.src, verdict);
    if (verdict === 'blocked') failure = 'refused';
    else loaded = true;
  }

  function reload() {
    if (failure) {
      if (embed) verdicts.delete(embed.src);
      failure = '';
      loaded = false;
      void start();
    } else nonce++;
  }

  // A video card's still (thumbs.ts): the video's own picture behind the play button, from
  // the file library. A card without one asks for it when it's drawn (made, or scrolled to);
  // until it comes, or if it never does, the drawn stand-in stays.
  const videoKey = $derived(item.kind === 'embed' ? stillKey(embed) : null);
  /** The still's file wouldn't show (not here yet, or gone). */
  let stillBroken = $state(false);
  let stillReady = $state(false);
  const still = $derived(videoKey && isStill(item.src) && !stillBroken ? normalizeFileUrl(item.src) : '');
  $effect(() => {
    const key = videoKey;
    const src = item.src;
    untrack(() => {
      stillBroken = false;
      stillReady = shownStills.has(src);
      if (!key) return;
      if (isStill(src)) return rememberStill(embed, src);
      const e = embed!;
      const id = item.id;
      stillFor(e, item.title || e.line)?.then((found) => {
        if (found && embed && stillKey(embed) === key) onstill?.(id, found);
      });
    });
  });
  function onStillLoad() {
    shownStills.add(item.src);
    stillReady = true;
  }
  function onStillError() {
    stillBroken = true;
    // Its file is gone from the library (deleted): the card fetches the still again.
    // Still in the library but not shown (it hasn't synced here yet): it's tried again when drawn again.
    const name = storedName(item.src);
    const file = library.loaded && name ? library.files.find((f) => f.stored === name) : undefined;
    if (library.loaded && (!file || file.deletedAt)) {
      forgetStill(item.src);
      onstill?.(item.id, '');
    }
  }

  /** The card's address in the browser (only a web or mail address). */
  function openOutside() {
    const url = normalizeUrl(item.url);
    if (url) openUrl(url).catch(ui.error);
  }

  let frameTimer: ReturnType<typeof setTimeout> | undefined;
  /** A page that isn't a site's embed form gets 8 s to load (a site's own player is trusted to come, however slowly). */
  function watchFrame(_frame: HTMLIFrameElement) {
    if (embed?.known) return;
    const ms = (window as { __embedTimeoutMs?: number }).__embedTimeoutMs ?? 8000;
    frameTimer = setTimeout(() => (failure = 'slow'), ms);
    return () => clearTimeout(frameTimer);
  }
  function onFrameLoad(e: Event) {
    clearTimeout(frameTimer);
    // Another site's page can't be read from here. One that can be, and is blank, never loaded.
    try {
      if ((e.currentTarget as HTMLIFrameElement).contentWindow?.location.href === 'about:blank') failure = 'refused';
    } catch {
      /* another site's page: it loaded */
    }
  }

  // Video files.
  /** A video file is playing. */
  let running = $state(false);
  let cantPlay = $state(false);
  const onPlayState = (e: Event) => (running = !(e.currentTarget as HTMLVideoElement).paused);
  // Moving a video or embed card: players and pages take every press, so a clear cover lies
  // over one while its card isn't selected, over an embed until it's loaded, and over a paused
  // video (all but its controls). The board treats a press on the cover as one on the card: it
  // selects it, drags it, and a click on a selected card's cover plays or loads it
  // (Board.svelte). The caption row and thin rims along the frame's edges move it at any time.
  const covered = $derived(item.kind === 'embed' ? !selected || !loaded : !selected || !running);
  const coverLeavesControls = $derived(item.kind === 'video' && selected && !cantPlay);
  /** A video file's player lets go of the file when the card goes: stopped, and its source dropped. */
  function letGo(v: HTMLVideoElement) {
    return () => {
      v.pause();
      v.removeAttribute('src');
      v.load();
    };
  }
  const label = $derived(t('canvas.itemLabel', { kind: kindName, text: title.slice(0, 60) || t('canvas.emptyItem') }));
  const gone = $derived((item.kind === 'page' || isDb) && (!meta || !!meta.deletedAt));
  const edited = $derived.by(() => {
    if (!meta) return '';
    const when = relativeWhen(meta.updatedAt);
    if (when.kind === 'now') return t('shell.titleBar.edited.now');
    if (when.kind === 'relative') return t('shell.titleBar.edited.relative', { when: when.text });
    return t('shell.titleBar.edited.date', { date: when.text });
  });

  let host = $state<HTMLDivElement>();
  let excerpt = $state<string[]>([]);

  // A page preview: its first lines, read again whenever the page is saved.
  $effect(() => {
    if (item.kind !== 'page' || !meta || meta.deletedAt) return;
    const id = meta.id;
    const at = meta.updatedAt;
    const known = excerpts.get(id);
    if (known && known.at === at) {
      excerpt = known.lines;
      return;
    }
    let left = false;
    void api
      .getPage(id)
      .then((p) => {
        let text = '';
        try {
          text = textOf(JSON.parse(p.content || '{}'));
        } catch {
          text = p.content.replace(/<[^>]+>/g, ' ');
        }
        const lines = text
          .split('\n')
          .map((l) => l.replace(/\s+/g, ' ').trim())
          .filter(Boolean)
          .slice(0, 12)
          .map((l) => l.slice(0, 240));
        excerpts.set(id, { at, lines });
        if (!left) excerpt = lines;
      })
      .catch(() => {});
    return () => {
      left = true;
    };
  });

  // Typing: a small editor while this item is being edited. Leaving it hands the words back.
  $effect(() => {
    if (!editing || !host) return;
    const el = host;
    // Only `editing` starts and ends this: growing the item as words are typed must not remount the editor.
    let ed: Editor | null = untrack(() =>
      mountEditor(el, item.content, {
        placeholder: t('canvas.placeholder'),
        label: t('canvas.editing', { kind: kindName }),
        onUpdate: () => {
          const need = needed();
          if (Math.abs(need - item.height) > 0.5 && (item.kind === 'text' || need > item.height)) ongrow(item.id, need);
        },
      }),
    );
    ed.view.dom.setAttribute('spellcheck', String(untrack(() => prefs.spellcheck)));
    ed.commands.focus('end');
    /** The height the words need: a text card's own height, or the words and the padding around them. */
    function needed(): number {
      const face = el.closest('.face') as HTMLElement | null;
      if (!face) return item.height;
      if (item.kind === 'text') return Math.ceil(face.offsetHeight);
      const body = el.parentElement!;
      const style = getComputedStyle(body);
      return Math.ceil(el.scrollHeight + (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0));
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onstop();
      }
    };
    const onOut = (e: FocusEvent) => {
      const to = e.relatedTarget as Node | null;
      if (to && el.closest('.item')?.contains(to)) return;
      // Menus opened from the editor (a link's) keep it.
      if (to instanceof Element && to.closest('.menu, .popover')) return;
      // Focus also leaves when the editor itself is taken away (Escape, a deletion), mid-update: that's no reason to stop.
      queueMicrotask(() => {
        if (ed && el.isConnected) onstop();
      });
    };
    el.addEventListener('keydown', onKey);
    el.addEventListener('focusout', onOut);
    return () => {
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('focusout', onOut);
      if (!ed) return;
      const content = editorContent(ed);
      const height = item.kind === 'text' ? needed() : Math.max(item.height, needed());
      ed.destroy();
      ed = null;
      oncommit(item.id, content, height);
    };
  });
</script>

<!-- One item at a time takes the board's tab stop; arrows move between them (Board.svelte). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="item k-{item.kind}"
  class:ellipse={item.shape === 'ellipse'}
  class:selected
  class:editing
  class:moving
  class:appear
  data-item={item.id}
  data-sticky={item.kind === 'sticky' ? stickyColor(item.color) : undefined}
  {tabindex}
  role="group"
  aria-label={label}
  style:transform="translate({item.x}px, {item.y}px)"
  style:width="{item.width}px"
  style:height={item.kind === 'text' ? undefined : `${item.height}px`}
  style:z-index={item.z}
>
  {#if gone}
    <div class="face gone">
      <Icon name={meta?.deletedAt ? 'trash' : isDb ? 'database' : 'page'} size={15} />
      <span class="gone-text">{meta?.deletedAt ? t('canvas.inTrash', { title }) : isDb ? t('canvas.databaseMissing') : t('canvas.pageMissing')}</span>
      {#if meta?.deletedAt}
        <button class="btn small raised" onclick={() => void store.restore(meta.id)}>{t('common.actions.restore')}</button>
      {/if}
    </div>
  {:else if item.kind === 'image'}
    <div class="face">
      <div class="pic"><img src={normalizeFileUrl(item.src)} alt={item.title} draggable="false" decoding="async" /></div>
      <div class="cap"><Icon name="image" size={14} /><span>{item.title}</span></div>
    </div>
  {:else if item.kind === 'video'}
    <div class="face">
      <div class="pic">
        {#if cantPlay}
          <p class="cant"><Icon name="film" size={18} />{t('canvas.video.cantPlay')}</p>
        {:else}
          <!-- The first frame shows as the poster (#t=0.1); only the file's start is read until it plays. -->
          <!-- Someone's own video file: there are no caption files to offer with it. -->
          <!-- svelte-ignore a11y_media_has_caption -->
          <video
            src="{normalizeFileUrl(item.src)}#t=0.1"
            controls
            preload="metadata"
            playsinline
            aria-label={title}
            onerror={() => (cantPlay = true)}
            onplay={onPlayState}
            onpause={onPlayState}
            onended={onPlayState}
            {@attach letGo}
          ></video>
        {/if}
        {@render grabAreas()}
      </div>
      <div class="cap"><Icon name="film" size={14} /><span>{item.title}</span>{@render grip()}</div>
    </div>
  {:else if item.kind === 'embed'}
    <div class="face" class:plays={embed?.plays} data-provider={embed?.provider ?? 'none'}>
      <div class="pic">
        {#if fallback || !embed}
          <!-- The site can't be shown here: a link card, inside the card. -->
          <div class="fallback" data-fallback>
            <span class="tile"><Icon name={embed?.glyph ?? 'globe'} size={20} /></span>
            <p class="fb-note">{!embed ? t('canvas.embed.invalid') : failure === 'slow' ? t('canvas.embed.slow', { host: site }) : t('canvas.embed.refused', { host: site })}</p>
            <button class="btn small raised" data-open onclick={openOutside}><Icon name="external" size={14} />{t('canvas.embed.openBrowser')}</button>
          </div>
        {:else if loaded}
          {#key nonce}
            <iframe
              src={embed.src}
              {title}
              allow={embed.allow}
              referrerpolicy={embed.referrer}
              sandbox="allow-scripts allow-same-origin allow-popups allow-forms allow-presentation"
              allowfullscreen
              onload={onFrameLoad}
              {@attach watchFrame}
            ></iframe>
          {/key}
        {:else}
          <!-- Nothing from the site until this is pressed: no frame, no icon, no request. A video
               card's still is the one exception, and it comes from the file library (thumbs.ts). -->
          {#if still}
            <img class="still" class:ready={stillReady} src={still} alt="" draggable="false" decoding="async" data-still onload={onStillLoad} onerror={onStillError} />
          {/if}
          <button
            class="stand-in"
            class:on-still={!!still && stillReady}
            class:busy={checking}
            data-play
            onclick={() => void start()}
            aria-label={t(embed.plays ? 'canvas.embed.playNamed' : 'canvas.embed.loadNamed', { title })}
            aria-busy={checking}
          >
            {#if embed.plays}
              <span class="disc"><Icon name="play" size={22} filled stroke={1.4} /></span>
            {:else}
              <span class="glyph"><Icon name={embed.glyph} size={22} /></span>
            {/if}
            <span class="line">{embed.line}</span>
            <span class="hint">{checking ? t('canvas.embed.loading') : embed.plays ? t('canvas.embed.clickToPlay') : t('canvas.embed.clickToLoad')}</span>
          </button>
        {/if}
        {#if !fallback}{@render grabAreas(!!embed?.plays)}{/if}
      </div>
      <div class="cap">
        <Icon name={embed?.glyph ?? 'globe'} size={14} />
        <span class="cap-title">{title}</span>
        {#if site && site !== title}<span class="cap-host">{site}</span>{/if}
        {#if embed && (loaded || failure)}
          <button class="reload" data-reload onclick={reload} aria-label={t('canvas.embed.reload')} data-tip={t('canvas.embed.reload')}><Icon name="reload" size={13} /></button>
        {/if}
        {@render grip()}
      </div>
    </div>
  {:else if item.kind === 'page'}
    <div class="face">
      <div class="head">
        <span class="head-icon">{#if meta?.icon}<PageIcon icon={meta.icon} />{:else}<Icon name={store.defaultIcon(meta)} size={16} />{/if}</span>
        <span class="head-title">{title}</span>
      </div>
      <div class="excerpt">
        {#each excerpt.slice(0, Math.max(2, Math.floor((item.height - 76) / 20))) as line, n (n)}<p>{line}</p>{/each}
      </div>
      <div class="foot">{edited}</div>
    </div>
  {:else if item.kind === 'link'}
    <div class="face">
      <span class="tile">{#if isDb && meta?.icon}<PageIcon icon={meta.icon} />{:else}<Icon name={isDb ? 'database' : 'globe'} size={20} />{/if}</span>
      <span class="link-text">
        <b>{title}</b>
        <span>{isDb ? t('canvas.kinds.database') : hostOf(item.url)}</span>
      </span>
      <span class="ext"><Icon name={isDb ? 'arrow-right' : 'external'} size={15} /></span>
    </div>
  {:else}
    <div class="face">
      <div class="body">
        {#if editing}
          <div class="editor-host" bind:this={host}></div>
        {:else}
          <div class="canvas-prose">{@html contentHtml(item.content)}</div>
        {/if}
      </div>
    </div>
  {/if}
</div>

<!-- Over a player or page: the cover while it can't be used yet, and rims along its edges to move
     the card by (none on the right of a page: its scroll bar is there). -->
{#snippet grabAreas(right: boolean = true)}
  {#if covered}<div class="cover" class:leaves-controls={coverLeavesControls} data-cover aria-hidden="true"></div>{/if}
  <div class="rim top" aria-hidden="true"></div>
  <div class="rim left" aria-hidden="true"></div>
  {#if right}<div class="rim right" aria-hidden="true"></div>{/if}
{/snippet}

<!-- The caption row is the card's handle: its grip shows on hover and while selected. -->
{#snippet grip()}
  <span class="grip" aria-hidden="true"><Icon name="grip" size={14} /></span>
{/snippet}

<style>
  .item {
    --radius: var(--r-md);
    position: absolute;
    left: 0;
    top: 0;
    box-sizing: border-box;
    contain: layout style;
    outline: none;
    color: var(--text);
    font-family: var(--font-ui);
    -webkit-font-smoothing: antialiased;
  }
  /* Moving: the board writes --dx/--dy on the world once a frame; nothing is laid out again. */
  .item.moving {
    translate: var(--dx, 0) var(--dy, 0);
    will-change: translate;
  }
  .face {
    position: relative;
    box-sizing: border-box;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--bg-elevated);
    box-shadow: var(--shadow-card);
    transition: box-shadow var(--dur-fast) var(--ease);
  }
  .item:not(.selected):not(.moving):hover .face {
    box-shadow:
      0 0 0 calc(1px * var(--inv, 1)) color-mix(in srgb, var(--sel-ink) 35%, transparent),
      var(--shadow-card);
  }
  /* The selection: 2 screen px outside the edge, following the corner. Focus
     rings only while the keyboard brought focus (the board's .canvas-ring). */
  .item.selected::after,
  :global(.canvas-ring) .item:focus-visible::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: var(--radius);
    box-shadow: 0 0 0 calc(2px * var(--inv, 1)) var(--sel-ink);
    pointer-events: none;
  }
  /* Keyboard focus: a second ring, 2px out from the selection. */
  :global(.canvas-ring) .item:focus-visible::before {
    content: '';
    position: absolute;
    inset: calc(-6px * var(--inv, 1));
    border: calc(2px * var(--inv, 1)) solid var(--sel-ink);
    border-radius: calc(var(--radius) + 6px * var(--inv, 1));
    pointer-events: none;
  }
  .item.appear .face {
    animation: canvas-appear var(--dur-slow) var(--spring);
  }
  @keyframes canvas-appear {
    from {
      opacity: 0;
      scale: 0.96;
    }
  }

  /* Text card: grows with its words. */
  .k-text .face {
    height: auto;
  }
  .k-text .body {
    padding: 20px 22px;
    font-size: var(--fs-callout);
    line-height: 1.5;
    color: var(--text-2);
  }

  /* Sticky note: its colour from the palette (app.css [data-sticky]). */
  .k-sticky {
    --radius: var(--r-xs);
  }
  .k-sticky .face {
    background: var(--st-fill);
    color: var(--st-text);
    box-shadow: var(--shadow-sticky);
  }
  .k-sticky:not(.selected):not(.moving):hover .face {
    box-shadow:
      0 0 0 calc(1px * var(--inv, 1)) color-mix(in srgb, var(--sel-ink) 35%, transparent),
      var(--shadow-sticky);
  }
  .k-sticky .body {
    height: 100%;
    padding: 16px;
    font-size: var(--fs-callout);
    line-height: 1.45;
  }
  /* A note with more than one line: the first reads as its title. */
  .k-sticky .body :global(.canvas-prose > p:first-child:not(:only-child)) {
    margin-bottom: 4px;
    font-weight: var(--fw-600);
  }

  /* Shapes: an outline, a label in the middle. */
  .k-shape {
    --radius: var(--r-sm);
  }
  .k-shape .face {
    border: 1.5px solid var(--text-3);
    background: color-mix(in srgb, var(--bg-elevated) 55%, transparent);
    box-shadow: none;
  }
  .k-shape.ellipse .face {
    border-radius: 50%;
    /* A true ellipse: the app's squircle corners would flatten it into a rounded box. */
    --corner-shape: round;
  }
  .k-shape.ellipse {
    --radius: var(--r-xs);
  }
  .k-shape:not(.selected):not(.moving):hover .face {
    box-shadow: 0 0 0 calc(1px * var(--inv, 1)) color-mix(in srgb, var(--sel-ink) 35%, transparent);
  }
  .k-shape .body {
    display: grid;
    place-items: center;
    height: 100%;
    padding: 0 20px;
    text-align: center;
    font-size: var(--fs-body-ui);
    font-weight: var(--fw-500);
    line-height: 1.3;
  }
  .k-shape .body > * {
    width: 100%;
  }

  /* Picture, video and embed: the image, player or page, then a caption row inside the card (a video's or page's handle for moving it). */
  .k-image .face,
  .k-video .face,
  .k-embed .face {
    display: flex;
    flex-direction: column;
  }
  .pic video,
  .pic iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    object-fit: contain;
  }
  .cant {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    height: 100%;
    margin: 0;
    padding: 0 16px;
    text-align: center;
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  /* An embed card before it loads: a still, one-colour stand-in (a video's play button, or the site's symbol). */
  .stand-in {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    width: 100%;
    height: 100%;
    padding: 0 16px;
    box-sizing: border-box;
    color: var(--text-3);
  }
  /* The play button: the triangle is optically centred by the icon itself (Icon.svelte). */
  .disc {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    --corner-shape: round;
    background: var(--text);
    color: var(--bg-elevated);
    transition: scale var(--dur-fast) var(--ease);
  }
  .glyph {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: var(--r-md);
    background: var(--fill);
    color: var(--text-2);
    transition: scale var(--dur-fast) var(--ease);
  }
  /* The cover lies over the button: a selected card's press on it plays or loads (Board.svelte). */
  .k-embed.selected .pic:hover .disc,
  .k-embed.selected .pic:hover .glyph {
    scale: 1.05;
  }
  .stand-in:focus-visible {
    outline: 2px solid var(--sel-ink);
    outline-offset: -4px;
  }
  /* A video's still: the picture fills the frame, under a light scrim so the play button and
     its hint read on any picture. It fades in once decoded (at once if already shown this
     session), so the drawn stand-in never flickers to a blank. */
  .pic img.still {
    position: absolute;
    inset: 0;
    opacity: 0;
    transition: opacity var(--dur) var(--ease);
  }
  .pic img.still.ready {
    opacity: 1;
  }
  .stand-in {
    position: relative;
    transition: background-color var(--dur) var(--ease);
  }
  .stand-in.on-still {
    background: linear-gradient(to bottom, rgb(0 0 0 / 0.1), rgb(0 0 0 / 0.32));
  }
  .stand-in.on-still .line {
    visibility: hidden;
  }
  /* Over a picture the button is the same in both themes: dark glass with a white triangle. */
  .stand-in.on-still .disc {
    background: rgb(0 0 0 / 0.5);
    color: #ffffff;
    box-shadow: inset 0 0 0 0.5px rgb(255 255 255 / 0.28);
    backdrop-filter: blur(12px) saturate(1.3);
    -webkit-backdrop-filter: blur(12px) saturate(1.3);
  }
  .stand-in.on-still .hint {
    color: rgb(255 255 255 / 0.88);
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.4);
  }
  .line {
    max-width: 100%;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-size: var(--fs-footnote);
    font-variant-numeric: tabular-nums;
  }
  /* "Click to load": only on a selected card (the first click selects), and while asking the site. */
  .hint {
    margin-top: -4px;
    font-size: var(--fs-caption);
    color: var(--text-4);
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease);
  }
  .item.selected .hint,
  .stand-in.busy .hint {
    opacity: 1;
  }
  .stand-in.busy .glyph,
  .stand-in.busy .disc {
    animation: embed-wait 1.2s var(--ease) infinite alternate;
  }
  @keyframes embed-wait {
    to {
      opacity: 0.45;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .stand-in.busy .glyph,
    .stand-in.busy .disc {
      animation: none;
    }
  }
  /* The site can't be shown here: its address, why, and the way out. */
  .fallback {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    height: 100%;
    padding: 0 20px;
    box-sizing: border-box;
    text-align: center;
  }
  .fb-note {
    max-width: 320px;
    margin: 0;
    font-size: var(--fs-footnote);
    line-height: 1.4;
    color: var(--text-3);
    /* Two even lines, not a long one and a lone last word. */
    text-wrap: balance;
  }
  .fallback .btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .cap .cap-title {
    flex: 0 1 auto;
    min-width: 0;
  }
  .cap .cap-host {
    flex: 0 10 auto;
    min-width: 0;
    color: var(--text-4);
  }
  .reload {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    margin-left: auto;
    border-radius: var(--r-xs);
    color: var(--text-3);
    cursor: default;
  }
  .reload:hover {
    background: var(--fill);
    color: var(--text);
  }
  .reload:focus-visible {
    outline: 2px solid var(--sel-ink);
    outline-offset: 0;
  }
  .reload + .grip {
    margin-left: 0;
  }
  .pic {
    flex: 1;
    min-height: 0;
    background: var(--bg-sidebar);
  }
  .pic img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    user-select: none;
    pointer-events: none;
  }
  .cap {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    height: 36px;
    padding: 0 14px;
    font-size: var(--fs-footnote);
    color: var(--text-3);
    white-space: nowrap;
  }
  .cap span {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* Moving a video card (`covered` above): a clear cover over the player, and rims
     along its edges that stay above it, playing or not. The players' own control bar
     (about 64px tall at the bottom) stays uncovered on a selected card. */
  .k-video .pic,
  .k-embed .pic {
    position: relative;
    --controls: 64px;
    --rim: min(calc(10px * var(--inv, 1)), 8%);
  }
  /* A page or document has no control bar: its left rim runs to the bottom. */
  .k-embed .face:not(.plays) .pic {
    --controls: 0px;
  }
  .cover {
    position: absolute;
    inset: 0;
    z-index: 1;
  }
  .cover.leaves-controls {
    bottom: var(--controls);
  }
  .item.selected .cover {
    cursor: pointer;
  }
  .rim {
    position: absolute;
    z-index: 2;
  }
  .rim.top {
    top: 0;
    left: 0;
    right: 0;
    height: var(--rim);
  }
  .rim.left,
  .rim.right {
    top: 0;
    bottom: var(--controls);
    width: var(--rim);
  }
  .rim.left {
    left: 0;
  }
  .rim.right {
    right: 0;
  }
  .k-video .cap,
  .k-embed .cap,
  .rim {
    cursor: grab;
  }
  .item.moving .cap,
  .item.moving .rim {
    cursor: grabbing;
  }
  .grip {
    display: flex;
    flex: none;
    margin: 0 -4px 0 auto;
    color: var(--text-4);
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease);
  }
  .item:hover .grip,
  .item.selected .grip {
    opacity: 1;
  }

  /* A page preview: read-only. */
  .k-page .face {
    display: flex;
    flex-direction: column;
  }
  .head {
    display: flex;
    flex: none;
    align-items: center;
    gap: 8px;
    height: 44px;
    padding: 0 14px;
    font-size: var(--fs-body-ui);
    font-weight: var(--fw-600);
    letter-spacing: -0.006em;
  }
  .head-icon {
    display: grid;
    flex: none;
    place-items: center;
    color: var(--text-2);
    font-size: 15px;
  }
  .head-title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .excerpt {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    padding: 0 16px;
    font-size: var(--fs-ui);
    line-height: 1.55;
    color: var(--text-2);
    -webkit-mask-image: linear-gradient(#000 60%, transparent);
    mask-image: linear-gradient(#000 60%, transparent);
  }
  .excerpt p {
    margin: 0 0 6px;
  }
  .foot {
    display: flex;
    flex: none;
    align-items: center;
    height: 32px;
    padding: 0 16px;
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }

  /* Link card: a web address, or a database to open. */
  .k-link .face {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 0 16px 0 14px;
  }
  .tile {
    display: grid;
    flex: none;
    place-items: center;
    width: 40px;
    height: 40px;
    border-radius: var(--r-sm);
    background: var(--fill);
    color: var(--text-2);
    font-size: 20px;
  }
  .link-text {
    flex: 1;
    min-width: 0;
  }
  .link-text b,
  .link-text span {
    display: block;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .link-text b {
    font-size: var(--fs-body-ui);
    font-weight: var(--fw-600);
  }
  .link-text span {
    font-size: var(--fs-footnote);
    color: var(--text-3);
  }
  .ext {
    display: grid;
    flex: none;
    color: var(--text-4);
  }

  /* A page or database that's gone (DatabaseBlock's pattern). */
  .face.gone {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 14px;
    background: var(--bg-grouped);
    box-shadow: inset 0 0 0 1px var(--separator);
    font-size: var(--fs-ui);
    color: var(--text-3);
  }
  .gone-text {
    flex: 1;
    min-width: 0;
  }
  .gone .btn {
    flex: none;
  }

  .editing .body {
    cursor: text;
  }

  /* The words: a quiet version of the page's prose. */
  .item :global(.canvas-prose) {
    outline: none;
    overflow-wrap: break-word;
  }
  .item :global(.canvas-prose > :first-child) {
    margin-top: 0;
  }
  .item :global(.canvas-prose > :last-child) {
    margin-bottom: 0;
  }
  .item :global(.canvas-prose p) {
    margin: 0 0 0.4em;
  }
  .item :global(.canvas-prose h1),
  .item :global(.canvas-prose h2),
  .item :global(.canvas-prose h3) {
    margin: 0 0 6px;
    color: var(--text);
    font-weight: var(--fw-650);
  }
  .item :global(.canvas-prose h1) {
    font-size: 22px;
    line-height: 1.2;
    letter-spacing: -0.022em;
  }
  .item :global(.canvas-prose h2) {
    font-size: 18px;
    line-height: 1.25;
    letter-spacing: -0.016em;
  }
  .item :global(.canvas-prose h3) {
    font-size: var(--fs-callout);
    line-height: 1.3;
  }
  .k-sticky :global(.canvas-prose h1),
  .k-sticky :global(.canvas-prose h2),
  .k-sticky :global(.canvas-prose h3) {
    color: inherit;
  }
  .item :global(.canvas-prose ul),
  .item :global(.canvas-prose ol) {
    margin: 0 0 0.4em;
    padding-left: 1.3em;
  }
  .item :global(.canvas-prose blockquote) {
    margin: 0 0 0.4em;
    padding-left: 0.8em;
    border-left: 2px solid var(--separator-strong);
  }
  .item :global(.canvas-prose code) {
    padding: 0.1em 0.3em;
    border-radius: var(--r-2xs);
    background: var(--fill-2);
    font-family: var(--font-mono);
    font-size: 0.88em;
  }
  .item :global(.canvas-prose pre) {
    margin: 0 0 0.4em;
    padding: 8px 10px;
    border-radius: var(--r-xs);
    background: var(--fill-2);
    white-space: pre-wrap;
  }
  .item :global(.canvas-prose pre code) {
    padding: 0;
    background: none;
  }
  .item :global(.canvas-prose a) {
    color: inherit;
    text-decoration: underline;
    text-decoration-color: var(--text-4);
    text-underline-offset: 2px;
  }
  .item :global(.canvas-prose hr) {
    border: none;
    border-top: 1px solid var(--separator);
  }
  .item :global(.canvas-prose p.is-editor-empty:first-child::before) {
    content: attr(data-placeholder);
    float: left;
    height: 0;
    color: var(--text-4);
    pointer-events: none;
  }
</style>
