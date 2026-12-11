# Canvas

An infinite board that can hold many kinds of things: text, sticky notes, pictures,
video files, web pages shown live in the card (YouTube, Vimeo, Google Docs, Figma,
Spotify… or any site that allows it), live previews of pages, links (to the web or to a
database), rectangles and ellipses, and arrows between them. A canvas is a **page kind** (`kind = 'canvas'`), so it lives
in the page tree, syncs, is found by search, can be linked, trashed, restored and
duplicated like any page.

Status: v1, behind a build flag (no setting). Free, no limits.

## Goals

- Think spatially next to the notes you already have: drop a page on the board, see
  a live preview, open it with a click.
- Fast with hundreds of items: panning and zooming never re-render the board.
- Nothing new to learn about storage: a canvas is saved, synced, backed up and
  searched through the same paths as a page.
- Open data: export and import [JSON Canvas 1.0](https://jsoncanvas.org/spec/1.0/)
  (`.canvas`, what Obsidian uses), and PNG.
- Restrained, monochrome, easy to restyle: every colour comes from app tokens,
  except the six muted sticky colours.

No libraries: the board, connectors, snapping and the PNG renderer are hand-written
(DOM + one SVG layer, Canvas 2D for export). Nothing available was small enough and
fast enough on a DOM board with live page previews to be clearly better.

## Turning it on

One switch, the **build flag** (`src/lib/canvas-flag.ts`, a copy of
`publish-flag.ts`): `VITE_CANVAS === '1'`, or in a dev build
`window.__canvasBeta === true` (read each time, no reload). A release build ignores
`__canvasBeta`; `release.yml` does not set `VITE_CANVAS`.

| Flag | What shows |
|---|---|
| off | Nothing canvas-related: no sidebar section, palette command, `/canvas`, shortcut or canvas keys in Settings → Keyboard. A canvas page that came from elsewhere (sync, a dev build) opens as a quiet "not available in this version" note, never in the text editor (which would write over it). |
| on | Everything below. |

`canvasAvailable()` decides both how a page renders and whether there are ways to make
one. There used to be a *Show Canvas* setting (`prefs.canvasOn`); it is gone. An old
saved value is dropped when prefs are read, so it changes nothing.

## Making one

- **Sidebar**: a top-level *Canvases* section (before Tags) lists every canvas, oldest
  first, wherever it sits in the page tree; empty, it shows *Add a canvas*. The **+**
  in its header makes one in one click. It shows when the header is hovered or
  anything in it has keyboard focus (it's always in the tab order), and always on a
  touch screen, where its target is 44×44. The section folds, and can be hidden from
  its right-click menu or Settings → Sidebar (*Show Canvases in the sidebar*), like
  the other sections.
- **Search palette**: the *New Canvas* command, and a *New canvas “…”* row under
  Create that names it after what was typed.
- **Shortcut**: *New canvas*, Ctrl+Shift+N (⌘⇧N), works anywhere, including on a
  board. It's listed, and can be changed, with the canvas keys in the shortcuts help
  and Settings → Keyboard.
- **In a page**: `/canvas` makes one inside the page and links it where it was typed.
- A page's sidebar menu: *Add Canvas Inside*.

## Data model

A canvas body is stored in `page_content` as editor JSON, like every page. The
document's children are the board's items and connectors, as two node types that
the editor schema knows (`src/lib/canvas/nodes.ts`, added to `buildExtensions`):

```jsonc
{ "type": "doc", "content": [
  { "type": "canvasItem", "attrs": { "id": "k3j9x2a1q0zt", "kind": "sticky",
      "x": 120, "y": -40, "width": 176, "height": 176, "z": 3, "color": "sand",
      "shape": "", "src": "", "page": "", "url": "", "title": "" },
    "content": [ { "type": "paragraph", "content": [ { "type": "text", "text": "Revise ch. 4" } ] } ] },
  { "type": "canvasEdge", "attrs": { "id": "p0d8s7a6f5g4", "fromNode": "k3j9x2a1q0zt", "fromSide": "",
      "fromEnd": "none", "toNode": "…", "toSide": "", "toEnd": "arrow", "color": "", "label": "" } }
] }
```

**Item** `{ id, kind, x, y, width, height, z, color, shape, src, page, url, title, content }`

| kind | what | uses |
|---|---|---|
| `text` | rich text, no fill; as tall as its words | `content` |
| `sticky` | rich text on a muted colour | `content`, `color` (a palette name) |
| `shape` | `rect` or `ellipse` with a centred label | `shape`, `content` |
| `image` | a picture from the file library, with a caption | `src` = `tdfile://localhost/<stored>`, `title` = description |
| `video` | a video file (mp4, m4v, webm, mov) from the file library, played in the card | `src` = `tdfile://localhost/<stored>`, `title` = description |
| `embed` | a web page shown in the card (a video, a document, a board, any site): a still stand-in until clicked, then the page in a frame | `url` = the address a browser would open, in the site's canonical form (`embedFor(url).url`), `title` (optional; the caption falls back to the site's name or host), `src` = a YouTube or Vimeo video's still, `tdfile://localhost/<stored>` (or `''`; see *Video stills*) |
| `page` | live preview of a page (title, icon, first lines, "Edited …"); opens it | `page` = page id |
| `link` | a web address, or a database to open (no network fetch, ever) | `url` + `title`, or `page` = database id |

Databases are link cards, not live tables: v1 never edits cells on the board.

The card keeps only the address. What the frame loads (`src`), the size it starts at,
its glyph and its `allow` list are worked out from it each time (`canvas/providers.ts`),
so a fix to a site's embed form reaches every card already made.

**`youtube` (round 2) is now `embed`.** `kindOf()` in `canvas/model.ts` reads a stored
`youtube` item as `embed` (`fromDoc` and `makeItem` go through it, and JSON Canvas import
reads a `youtube` extra as `embed`), and the next save writes `embed`. Its address was already canonical, so nothing else
changes. An app from before this change would read an `embed` item as a text card; that's
acceptable while canvases are behind the build flag, and must be kept in mind before they
ship.

**Connector** `{ id, fromNode, fromSide, fromEnd, toNode, toSide, toEnd, color, label }`.
Sides are `top|right|bottom|left`, or `''` for "the side facing the other item"
(worked out when drawn, written out on export). Ends are `none|arrow`. A connector
always joins two items: one let go over empty space is cancelled (no free ends in v1).
`color` is kept for JSON Canvas but not shown or set in v1.

- Field names follow JSON Canvas (`width`, `height`, `fromNode`, `fromEnd`…).
- Ids are 12 characters of base 36, **never UUIDs**: Rust treats every UUID in a body as
  a link (`link_targets` in `db.rs`), and `duplicate_page` rewrites UUIDs it knows.
  Page ids inside items *are* UUIDs, which is exactly what makes backlinks work.
- Coordinates are world units (1 unit = 1 CSS px at 100%), rounded when committed.
  No rotation in v1 (JSON Canvas has none either).
- `z` is a number, not the array order: "bring to front" is one attribute change, which
  merges; moving the node would be a delete and an insert in Yjs. Export sorts by `z`.
- Unknown attributes make `Node.fromJSON` throw, which the sync engine treats as "a
  block this version does not know" and leaves alone: a newer app's canvas is never
  mangled by an older one.

### Why editor JSON and not a new store

- **Sync for free, and CRDT-friendly.** Page text syncs as a Yjs document diffed with
  `updateYFragment`. Each item is its own `Y.XmlElement`, each field its own attribute,
  so two computers moving different items, or one moving and one recolouring the same
  item, both survive. Words inside a sticky merge character by character.
- **Search, backlinks, file usage for free.** The canvas sends its items' words (and
  link titles and addresses) as the page's search text, so global search finds them and
  opens the canvas.
- Backups, trash, duplicate, the workspace export and the Galaxy work unchanged.
- No schema migration: `pages.kind` already exists and syncs.

### Rust changes (small)

- `create_page` takes an optional `kind` (`''` or `'canvas'`, anything else refused).
- `export_document` also accepts `png` and `canvas`.
- `embed_check` (`src-tauri/src/embed.rs`): whether a site allows being framed, asked
  only after a click (see *Web embeds*).

## Design

Following the designer's spec (canvas-design-spec.md and its mockups).

- **Tokens** (`app.css`): `--canvas-bg` (light: `--bg-grouped`, dark: `--bg`),
  `--canvas-dot`, `--shadow-card`, `--sel-ink` (the accent; plain `--text` for the
  orange, yellow, green and teal accents in light, where the accent is too pale for a
  2px outline). Canvas tabs use `--canvas-bg` as their active colour, so the tab joins
  the board.
- **Sticky palette**: Sand (default), Sage, Sky, Lilac, Blush, Stone, in OKLCH (light
  fills L .915 C .036, dark L .34 C .028; Stone nearly neutral). Stored by name;
  `[data-sticky]` sets the hue. A stack of words starts with a bold first line.
- **Background**: 1.5px dots at a spacing of 24·z kept in [24, 48), a finer layer
  at half spacing fading in; dots fade out between 25% and 10%. Dots or Plain in the
  zoom menu.
- **Toolbar**: frosted pill, bottom centre, 20px up: Select, Hand | Text, Sticky,
  Shapes (caret: Rectangle R / Ellipse O), Connector | Image, Video, Embed, Page,
  Database, Link. Video opens a small menu: *Video File…* or *Video Link…* (YouTube,
  Vimeo or Loom). Embed asks for any address and makes a web card; Link makes a plain
  link card.
  Placing is one-shot (back to Select after one item); double-click empty space makes
  a text card; paste and drop place items.
- **Cards**: text 260 wide; sticky 176²; image ≤ 480 long edge plus a 36px caption;
  video the file's shape, long edge 320–480, plus the caption (16:9 if it can't be
  read); a web card its site's size plus the caption (a video 480×270, a Short upright,
  a Spotify track 480×152, a document 480×620, any other site 640×480: see the table
  under *Web embeds*);
  page 320×196 (44 header, fading excerpt, 32 footer "Edited …", a trashed page shows
  Restore); link 320×72 with a 40px tile (globe, or the database's icon); shapes
  160×96, 1.5px `--text-3` stroke on `--bg-elevated` at 55%. Smallest sizes: text 120
  wide, sticky 120², image 64, video and web card 160 wide, page 220×120, link 240–480
  wide (height fixed), shape 48.
- **Selection**: 2px `--sel-ink` outline and 8 square handles (fewer on small items;
  text cards and links only change width); Shift keeps the shape (pictures and videos
  always do, even from a side handle),
  Alt resizes from the centre, Ctrl/⌘ turns snapping off. A size pill ("176 × 176")
  while resizing. Several selected: outlines only. The marquee picks whatever it
  touches. One item selected gets a context bar 12px above (below if there's no room):
  sticky colours, Describe (images, videos), Edit Link / Open (links), Edit Link /
  Open in Browser (web cards), Duplicate, Connect, Delete.
- **Snapping**: within 6 screen px to other items' edges and centres, with guides
  running 16px past and 8px ticks; equal spacing shows brackets and a number.
- **Connectors**: drawn below the cards; a Bézier from 4px off the card, control length
  clamp(0.45·distance, 48, 160), an open 9px chevron at ±28°. 1.5px `--text-3`
  (kept between 1 and 3 screen px), 2px `--text-2` on hover, `--sel-ink` with end
  circles when selected. Labels are pills at the middle of the curve. Dots on a hovered
  card's sides start one.
- **Zoom**: 10–400%, buttons and keys step through 10, 25, 50, 75, 100, 150, 200, 300,
  400%; the wheel pans and Ctrl+wheel or pinch zooms (z·e^(−dy·0.0022)) around the
  pointer; Fit uses 64px of margin and never goes past 100%; steps and Fit glide for
  320ms. The camera is kept per canvas on this computer.
- **Empty state**: a flat ghost sketch, "A blank canvas", a line about what it's for,
  *Add a note* / *Add a page*, and the double-click hint. It sits under the board's
  items and lets the pointer through.
- **Motion**: new items scale .96 → 1 over 320ms (none with reduced motion).

## Rendering and performance

Performance comes first. The board is one transformed layer:

```
.board
  Toolbar                                   (screen space)
  .viewport  (clips; two dot layers)
    .world  (transform: translate(x, y) scale(z))   <- the only thing pan/zoom touches
      svg.links   connectors (world units, below cards)
      .labels     connector label pills
      .items      Item × visible
      .overlay    handles, side dots, guides, marquee, size pill, context bar
  ZoomBar, live region, popovers            (screen space)
```

- **Pan and zoom never go through Svelte.** The camera is a plain object; wheel, pinch,
  Space-drag, middle-drag and the hand tool change it and ask for one animation frame,
  which writes the world's transform, `--inv`/`--z`, and the dot layers. Only the zoom
  readout re-renders.
- **Culling with slack.** Drawn items are those meeting the view grown by half a view
  each way; that area is worked out again only when the view leaves it, zooms in 3×
  past it, or an animated move comes to rest. Selected, focused and edited items are
  always kept.
- **Moving is one offset.** Moving items carry `translate: var(--dx) var(--dy)`; a frame
  writes `--dx/--dy` on the world. Only connectors touching moving items are recomputed.
  The model is written once, on drop. `will-change` is on only while something moves.
- Items are immutable objects in `$state.raw` arrays: an edit replaces one object, so
  Svelte touches one card; undo keeps references, not copies.
- Only the item being typed in mounts a small TipTap editor; the rest show HTML.
- A text card's height in the model follows what it draws (fonts differ between
  computers). That correction stays on this computer, so two computers with different
  fonts don't keep sending each other heights.

`tests/e2e/canvas-perf.spec.ts` lays out 300 items and 150 connectors, then pans and
zooms with the wheel while timing frames: at 100% only about 60 of the 300 cards are in
the page, and frames average ~17–20 ms (95th percentile 17–33 ms) on a laptop.

## Interactions

| | |
|---|---|
| Pan | the wheel or two-finger scroll, Space + drag, middle mouse, the hand tool (H), arrow keys with nothing selected |
| Zoom | Ctrl + wheel or pinch, `=` / `-`, Shift+0 100%, Shift+1 fit, Shift+2 the selection, the zoom pill and its menu. Ctrl+= / Ctrl+- / Ctrl+0 stay the app's own zoom. |
| Select | click, Shift+click toggles, drag on empty space for a marquee, Ctrl+A |
| Move / resize | drag (a video or web card: anywhere while it isn't playing or loaded, or isn't selected, and always by its caption row or the edges of its frame); handles on one item; Ctrl+arrows nudge 8, Ctrl+Shift+arrows 1 |
| Edit | double-click or Enter on a text, sticky or shape; Escape or a click outside finishes. A card made and typed in is one undo step; a new text card left empty isn't kept. |
| Create | V select, H hand, T text, N sticky, R rectangle, O ellipse, A connector (from the selected item), I picture, M video, E embed, P page, D database, L link; double-click empty space; paste or drop pictures, videos, addresses (see *Pasting an address*) and text; drag a page or database from the sidebar |
| Play / load | a video's own controls on a selected card; a click on a selected card's player (while paused) or Enter plays it, Enter again pauses; a web card loads its page the same way (a click on a selected card, Enter, or Play/Load in its menu); Escape on a player gives the keys back to its card |
| Arrange | Ctrl+D duplicate, Ctrl+C/X/V, Delete (a toast offers Undo), Bring to Front / Send to Back in the menu |
| Undo | Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y (the board's own history) |
| Export | the canvas's page menu: PNG of everything or the selection, JSON Canvas export and import |

The canvas keys are bare letters, listed (and changeable) in Settings → Keyboard and the
shortcuts help under Canvas, with *New canvas* (Ctrl+Shift+N); they don't clash with
other groups' bare keys, which never work at the same time. Without the build flag the
group isn't listed and its keys can't clash with anything.

Menus: on an item, Edit / Open / Open to the Side; on a web card Play or Load (while
it's a still), Reload (once loaded, or after it was refused), Open in Browser, Show as
Link, Edit Link; on a link card to the web, Show as Embed when the address can be one;
Describe or Edit Link, Connect,
Duplicate, Bring to Front, Send to Back, Delete. On a connector, Edit/Add Label, Arrows
(none, at the end, both ends), Reverse Direction, Delete. On empty space, Add Text Here,
Add Sticky Note Here, Paste, Select All, Zoom to Fit.

**Menu buttons are toggles** (`src/lib/trigger.ts`, shared by every `Menu` and
`db/Popover` in the app): the toolbar's shape caret, Video, Page, Database, Link and
Embed buttons, and the zoom pill, close their menu or box when pressed again (a click,
Enter or Space); Escape and a press anywhere else still close it; another button closes
it and opens its own. A menu closes on a press outside it, before the button's click; the
press on its own button is remembered and that press's click is swallowed (a capturing
listener on `window`), so it can't open the menu again. Menus and popovers listen for
`pointerdown`, not `mousedown`: the board cancels `pointerdown` (no text selection while
dragging), so Chromium never sent it a `mousedown` and a press on the board left a menu
open. Only a menu anchored to a button toggles; one opened at the pointer (right-click)
behaves as before. The toolbar is glass like a popover, so a press on it doesn't close a
box by itself; picking a tool or another button's box does.

There is no title on the board itself: the tab and the page menu (Rename…) name it.

## Videos

**Files** (`canvas/video.ts`, `canvas/insert.ts`): mp4, m4v, webm and mov, from the
Video tool's *Video File…*, a drop or a paste. They go into the file library exactly
like pictures (`library.add`), so the same rules apply:

- The library's cap, 250 MB a file, refuses bigger ones with "“name” is larger than
  250 MB". Files that are neither pictures nor videos are refused with "Only pictures
  and videos can be added here."
- With sync on, the file travels like any attachment (sealed 4 MB chunks) and counts
  against the sync quota (1 GB free). The card only stores the `tdfile://` address, so
  file usage, Files and backups see it as they see a picture.
- The card plays inline: `<video controls preload="metadata">` on `<src>#t=0.1`, so only
  the file's start is read and the first frame shows as a still. The card keeps the
  video's shape when resized. Moving it is covered under *Moving a video or web card*.
- A card scrolled out of the drawn area lets go of its file: the element is paused, its
  `src` removed and `load()` called, so nothing keeps decoding or holding memory.
- A file the computer can't play shows "This video can't be played here." in the card.
  (Which codecs play depends on the system's web view; H.264 mp4 and VP9/AV1 webm are
  the safe choices.)

**Video links** (YouTube, Vimeo, Loom) are web cards: see below. *Video Link…* in the
Video tool's menu is the Embed tool limited to those three.

**The play button** (`Icon.svelte`'s `play`, shared by video cards, video web cards and
the PNG export) is optically centred: a triangle's middle by its outline sits left of
where the eye puts it, so the path's box sits 1 unit (about 7% of the triangle's width)
right of the icon's centre. The disc has no padding of its own.

## Web embeds

A web card (`kind: 'embed'`) shows a page inside the board: a YouTube or Vimeo video, a
Google Doc, a Figma file, a Spotify playlist, a CodePen, a Wikipedia article, or any
https site that allows being framed. `canvas/providers.ts` decides what an address
becomes, `Item.svelte` draws the card, and `src-tauri/src/embed.rs` answers "may this
site be framed?".

### Click to load

- Until clicked, the card is a **still stand-in drawn by the app**: a disc with a play
  triangle (videos) or the site's glyph on a quiet tile, a line ("vimeo.com · 76979871",
  or the host and path), and "Click to play" / "Click to load" under it while selected.
  The caption row has the glyph, the title and the host. **Nothing of the page is
  fetched** until a click: no favicon, no frame, no request to the site (the tests
  listen for requests and check that none leaves for a non-local address before it).
  The one exception, approved by the owner on 2026-12-07: a YouTube or Vimeo card's
  still, fetched once when the card is made or first drawn (*Video stills*).
- The first click on an unselected card selects it; a click on a selected card, Enter,
  or *Play* / *Load* in its menu loads it.
- A site from the table loads at once. Any other site is asked first (*The header
  check*), then loaded in a frame watched for 8 seconds (`window.__embedTimeoutMs` in
  tests): a frame still loading then, or one that ends on `about:blank`, counts as not
  shown.
- What a site said is kept for the session (`verdicts` in `Item.svelte`), so another card
  for the same page doesn't ask again. Nothing is kept across restarts.
- Scrolled away (culled), the frame is removed and the card is a still again.
- **Reload** in the caption row (once loaded) gives a fresh frame; after a refusal it
  forgets the session's answer and asks again.

### When a site refuses

A site that refuses being framed (X-Frame-Options or CSP `frame-ancestors`), or doesn't
load in time, turns the card into a **link card in place**: the glyph, a short note
("example.com doesn't allow being shown inside other apps." or "… didn't load in time."),
and **Open in Browser**, which opens the address in the system browser through the
opener plugin (`openUrl`, as link cards do; only an http(s) address is ever passed). The
card keeps its size and its `embed` kind, so *Reload* can try again later; *Show as Link*
makes it a plain link card.

### The header check

The board can't tell from outside a frame that a site refused it: Chromium shows its own
error page there, which fires `load` like any page and can't be read (another origin). So
before framing a site that isn't in the table, the card asks `embed_check` (Rust), only
after a click:

- One GET with a 6 s timeout (4 s to connect), no cookies, no referrer, a generic user
  agent and `Sec-Fetch-Dest: iframe` headers. The body is never read.
- Only public https addresses: no IP literals, localhost, `.local`, `.internal` and the
  like, no credentials or ports. A name that resolves only to private, loopback,
  link-local or reserved addresses is refused at lookup (`PublicOnly`), and redirects
  are followed (at most 5) only to addresses that pass the same tests.
- `frame-ancestors` (every enforced policy) wins over X-Frame-Options. The ancestor is
  the app's own address (`webview.url()`): `http://tauri.localhost` on Windows,
  `tauri://localhost` on macOS and Linux, where `frame-ancestors *` doesn't match a
  non-network scheme, so such a site is refused there.
- The answer is `allowed`, `blocked` or `unknown` (offline, slow, an odd redirect). Only
  `blocked` stops the frame; `unknown` tries it and relies on the 8-second watch.
- The HTTP client is reqwest, already built into the app for the updater
  (tauri-plugin-updater uses reqwest 0.13 with rustls and ring). No new crate:
  `Cargo.toml` names the same versions and features so this code can use them, and
  `Cargo.lock` only gained the two names in the app's own dependency list.
- The dev stand-in (`src/dev-mock.ts`) answers with `window.__embedCheck?.(url)`, or
  `unknown`; the Playwright tests set it.

Sites in the table publish an embed form and aren't asked: CodePen, for one, answers a
non-browser request with `X-Frame-Options: SAMEORIGIN` while its embed pages frame fine.

### Sites

`providers.ts` matches an address strictly (the right host, path shape, id length and
alphabet); anything else falls through to "any other site", which must be https on a
public host. Every frame loads from the site's own host over https. Tests:
`tests/e2e/canvas-providers.spec.ts` (no page; it imports the module).

| site | addresses | frame | size | glyph |
|---|---|---|---|---|
| YouTube | watch, `youtu.be`, Shorts, embed | `www.youtube-nocookie.com/embed/ID?autoplay=1&rel=0&playsinline=1` | 480×270 (a Short 270×480) | video |
| Vimeo | `vimeo.com/ID[/hash]`, channels, groups, showcase, player | `player.vimeo.com/video/ID?dnt=1&autoplay=1[&h=hash]` | 480×270 | video |
| Loom | `/share/ID`, `/embed/ID` | `www.loom.com/embed/ID` | 480×270 | video |
| Figma | file, design, proto, board, slides, deck | `www.figma.com/embed?embed_host=thoughtdesk&url=…` | 640×450 | shapes |
| Google Docs | `/document/d/ID`, published `/d/e/ID` | `/preview`, published `/pub?embedded=true` | 480×620 | page |
| Google Sheets | `/spreadsheets/d/ID`, published | `/preview`, published `/pubhtml?widget=true` | 640×400 | sheet |
| Google Slides | `/presentation/d/ID`, published | `/preview`, published `/embed` | 640×389 | presentation |
| Google Forms | `/forms/d/ID`, `/forms/d/e/ID` | `/viewform?embedded=true` | 480×620 | form |
| Google Drive | `/file/d/ID` | `/preview` | 480×620 | file |
| Spotify | track, album, playlist, episode, show, artist (`intl-xx` dropped) | `open.spotify.com/embed/TYPE/ID` | 480×152 (lists 480×352) | music |
| SoundCloud | `user/track`, `user/sets/name` | `w.soundcloud.com/player/?url=…` (grey, no artwork) | 480×166 (sets 480×450) | music |
| CodePen | `user/pen`, `full`, `details`, `embed` + ID | `codepen.io/user/embed/ID?default-tab=result` | 640×400 | code |
| CodeSandbox | `/s/ID`, `/embed/ID`, `/p/sandbox/ID`, `/p/devbox/ID` | `codesandbox.io/embed/ID` | 640×480 | code |
| GitHub Gist | `gist.github.com/user/ID` | `…/ID.pibb`, GitHub's frameable view (`X-Frame-Options: ALLOWALL`) | 560×360 | code |
| Excalidraw | `excalidraw.com/#json=…` or `#room=…`, `link.excalidraw.com/readonly/…` or `/l/…` | the same address | 640×480 | board |
| Miro | `/app/board/ID`, `/app/live-embed/ID` | `miro.com/app/live-embed/ID/` | 640×480 | board |
| Desmos | calculator, geometry, 3d | `…/ID?embed` | 560×420 | function |
| GeoGebra | `/m/ID`, the calculator apps, `/material/show/id/ID` | `www.geogebra.org/material/iframe/id/ID` | 640×480 | function |
| Wikipedia | `LANG.wikipedia.org/wiki/…` (and `.m.`) | `LANG.m.wikipedia.org/wiki/…`: the mobile site frames fine and reads well narrow | 420×600 | book |
| any other site | https, a public host | the address itself | 640×480 | globe |

Videos keep their shape when resized and show a play disc; everything else resizes
freely and shows its glyph. Glyphs are `Icon.svelte`'s one-colour line icons: no logos,
no brand colours. Figma files, Google files and Miro boards only show when they're
shared publicly (or the person is signed in to that site in the app's web view).

### Pasting an address

- **Paste** (and drop) makes a web card when the address can be one: a site from the
  table (also without `https://`), or any https address with its scheme. An http
  address, or a scheme-less one that isn't a known site, stays a link card; words that
  aren't an address stay text.
- The **Embed** tool (E) asks for an address and makes a web card; the **Link** tool (L)
  always makes a link card; *Video Link…* only takes video sites.
- **Show as Link** / **Show as Embed** in the card's menu switch between the two kinds,
  keeping the address, the title and the top-left corner (with the new kind's size), as
  one undo step. Show as Embed is offered only when the address can be one.

### Video stills

A YouTube or Vimeo card shows the video's own picture behind its play button
(`canvas/thumbs.ts`), like a video does on the web, and keeps it, so it shows offline.

- **When the app reaches the web for it (before any click).** When such a card is made,
  or first drawn without a still (cards from before this change, one that failed
  earlier), the app asks for the still once. This is the one canvas request that happens
  before a click, approved by the owner on 2026-12-07. Only the video's id leaves the
  computer, inside the address; no cookies, no referrer, a generic user agent.
- **What is asked, through Rust only** (`thumbnail_fetch` in `src-tauri/src/embed.rs`,
  which refuses every other address; tested):
  - YouTube: `https://i.ytimg.com/vi/<id>/maxresdefault.jpg`, then `hqdefault.jpg` if the
    large one is missing. A missing one comes back as a 404 with a 120×90 grey picture;
    any answer that isn't a 200, or decodes to 120×90 or smaller, counts as missing.
    The id is checked (11 of `A–Z a–z 0–9 _ -`) in the app and again in Rust.
  - Vimeo: `https://vimeo.com/api/oembed.json?url=https://vimeo.com/<id>[/<hash>]&width=1280`,
    then the `thumbnail_url` it names, only if it's on `i.vimeocdn.com` (`/video/<name>`;
    its query is dropped).
  - No redirects, a 6 s timeout, at most 4 MB, the answer's type must be an image (or JSON
    for oEmbed), names must resolve to public addresses (`PublicOnly`), and the bytes
    must be a JPEG, PNG or WebP by their first bytes and decode as a picture.
  - Loom, and every other site, get no still: their stand-in stays drawn.
- **Kept as a file in the library (synced), not a local cache.** The still is added like
  a pasted picture (`library.add`, quietly: no toast if it fails), named "<card title>
  (thumbnail).jpg", and the card's `src` points at it. So it is sealed and synced like any
  attachment (counting a few dozen to ~150 KB against the sync quota), and another
  computer gets the file from sync and never asks YouTube or Vimeo. It shows in Files,
  used by the canvas, like the canvas's pictures; deleting it there makes the card fetch
  it again the next time it's drawn. Setting `src` is saved and synced but isn't an undo
  step (`doc.adjust`). One file per video per session: a second card for the same video
  reuses it.
- **Shown** as the card's background, `object-fit: cover`, under a light dark scrim
  (10% at the top to 32% at the bottom); the play button becomes dark glass with a white
  triangle in both themes; the drawn line ("youtube.com · id") steps aside; the caption
  stays. It fades in once decoded, and at once when it was already shown this session,
  so a card drawn again doesn't flicker. Served from `tdfile:` like any picture, so
  **the CSP is unchanged** (no remote `img-src`); a web address in `src` is never shown.
- **Offline or failed**: the drawn stand-in stays. The card asks again the next time it's
  drawn after 10 minutes, or when the computer comes back online (`online` event), or in
  a later session: never in a loop. At most 3 stills are fetched at once.
- **Edit Link** to another address drops the old still (the card fetches the new one).
  JSON Canvas leaves stills out (the importing app fetches its own). The PNG export draws
  the still as the card shows it.
- In the dev stand-in, `window.__thumbnailFetch(url)` answers (bytes, or a throw for a
  404 or no network); without it, it's offline. `tests/e2e/canvas-stills.spec.ts`.

### Security and CSP

- **CSP** (`src-tauri/tauri.conf.json`, both `csp` and `devCsp`): `frame-src` is now
  `http://tdfile.localhost tdfile: https:`, so **any https page may be framed**. It
  replaced round 2's single `https://www.youtube-nocookie.com`. The `tdfile` entries
  stay (file previews). No http, data, blob or javascript frames.
- **Frame sandbox**: `allow-scripts allow-same-origin allow-popups allow-forms
  allow-presentation`. No `allow-top-navigation` (a frame can't replace the app), no
  `allow-modals`, no `allow-downloads`. Sites need same-origin for their own sign-in
  and storage; a frame from another origin can't reach the app's page either way.
- **Referrer**: `no-referrer`, except `strict-origin-when-cross-origin` (the origin
  only) for YouTube and Vimeo, whose players refuse to play without one.
- **`allow`**: per site and short: autoplay, encrypted media, picture-in-picture and
  fullscreen for players, fullscreen for documents, `clipboard-write` for Excalidraw.
  Never camera, microphone, geolocation, payment or USB.
- **Addresses**: http(s) only, and http only as a link; no credentials, ports, IP
  literals, `localhost`, `*.localhost` or local-network names (`.local`, `.lan`,
  `.internal`, …). `javascript:`, `data:`, `file:`, `blob:` and `tdfile:` are never
  framed or opened. Checked when a card is made or imported, and again every time it
  draws (an address that fails shows the link face).
- **Tauri IPC from a frame: none.** The app's capabilities (`src-tauri/capabilities/`)
  list no `remote` URLs, and `tauri.conf.json` sets no `withGlobalTauri` and no
  `dangerous*` option, so Tauri 2 refuses any command from an origin other than the
  app's own. WebView2 does inject Tauri's bridge script into child frames, but a call
  from an `https://` origin matches no capability and is rejected before it reaches a
  command. A frame can't be pointed at the app's own origin either: those hosts are
  refused as addresses, and `frame-src` doesn't list `tauri.localhost` or
  `localhost:1420`.
- **Popups**: `allow-popups` lets a site open its own links in a new window. There is
  no new-window handler yet, so that's the web view's default (to be checked in the
  real app on each system); the popup gets no app access either way.
- **Requests before a click**: only the video stills (*Video stills*): `i.ytimg.com`,
  `vimeo.com/api/oembed.json` and `i.vimeocdn.com`, through `thumbnail_fetch`, which
  takes nothing else, so neither a framed page (it can't call commands at all) nor a
  synced or imported canvas can point it anywhere else. A card's `src` is shown only when
  it's a `tdfile://localhost/` library address.

### Moving a video or web card

Players and frames take every pointer event over them, so `Item.svelte` lays two things
over them (the same code for both kinds):

- a clear **cover** (`data-cover`) while the card isn't selected, and on a selected card
  while it isn't playing or loaded (a still, a paused video). On a paused video it stops
  64px above the bottom, so the player's control bar stays usable. The board treats a
  press on the cover as one on the card: it selects it and drags it. A plain click on a
  selected card's cover plays or loads it, and the first click on an unselected card
  only selects it. A selected, playing or loaded card has no cover: its controls, or
  the page, take clicks as usual.
- thin **rims** along the frame's top, left and right edges (10 screen px, at most 8% of
  the card), above the cover and the frame, which move the card at any time. Web cards
  that aren't videos leave out the right rim, where a page's scroll bar is.
- The **caption row** is the card's handle: `cursor: grab`, and a grip (`--text-4`)
  appears at its right on hover and while selected.
- While the board drags, resizes, pans, draws a marquee or a connector, during any press
  on an item, while Space is held or a tool other than Select is out, every video and
  frame on the board gets `pointer-events: none` (`.viewport.media-off`), so a gesture
  never stalls inside one.
- A refused card has no frame: it drags from anywhere except its button.

Not yet checked on macOS and Linux, where the app's origin is `tauri://localhost`:
YouTube can refuse to play an embed whose page sends no usable referrer (its "error
153"), and sites that allow `frame-ancestors *` are refused there (see *The header
check*). Windows (`http://tauri.localhost`) is the tested case.

## Persistence and sync

- Every finished gesture is one commit: an undo step, then a debounced save of the body
  (`store.update`, flushed on `td:flush` and when the window hides) with the items'
  words as the search text.
- **Sync on**: like the editor, the canvas binds to the page's Yjs document
  (`docs.open`). A commit is diffed into it (`text.diffInto`); updates from other
  computers rebuild the model, keeping the selection where items still exist. Before
  sync is ready it holds the page "plain" (`syncState.holdPlain`).
- The camera is per computer, in `localStorage` (`td.canvas.view.<page id>`).
- Live sessions (Cowork) refuse canvases in v1 with a short message.

## Export and import

**PNG** (`canvas/export-png.ts`): drawn with Canvas 2D from the model, not a DOM
screenshot, so items off screen are included: card fills and borders, wrapped text,
pictures, page previews, link cards, video and web cards (as stills: a play disc or the
site's glyph, the line and the caption, never a frame and never a request to any site),
connectors with arrowheads and labels, in the
current theme's colours, at up to 2× (capped at 8192 px a side). All of it, or just the
selection. Saved to Downloads through `export_document`.

**JSON Canvas 1.0** (`canvas/jsoncanvas.ts`), saved as `<title>.canvas`:

| ours | JSON Canvas node | extras in `thoughtdesk` |
|---|---|---|
| text | `text`, Markdown | `{ kind, content }` |
| sticky | `text` with `color` (Sand "3", Sage "4", Sky "5", Lilac "6", Blush "1", Stone `#e1e3e6`) | `{ kind: "sticky", color, content }` |
| shape | `text` (the label) | `{ kind: "shape", shape, content }` |
| image | `file`, `attachments/<stored name>` | `{ kind: "image", src, title }` |
| video | `file`, `attachments/<stored name>` | `{ kind: "video", src, title }` |
| web card | `link`, `url` (Obsidian shows a web view) | `{ kind: "embed", z, title }` |
| page | `file`, `<title>.md` | `{ kind: "page", page }` |
| link to a database | `file`, `<title>.md` | `{ kind: "link", page }` |
| link | `link`, `url` | `{ kind: "link", title }` |
| connector | edge, empty sides left out | — |

Obsidian ignores the extra field and still opens the file; importing it back restores
every kind exactly (tests check the round trip). From other apps: `text` → text card
(Markdown made rich), `text` with a colour → a sticky in the nearest palette colour,
`link` → link card (always: only our own `thoughtdesk` extra makes a web card), `group` → a
rectangle behind the rest with the group's label, `file` → a text card naming the file
(🖼, 🎬 or 📄 by its extension). A `thoughtdesk` video keeps only a `tdfile://` address
(anything else is cleared), and a `thoughtdesk` web card (`embed`, or round 2's
`youtube`) whose address can't be one (`javascript:`, an http site not in the table, `localhost`…) comes back as
a plain link. Edges to unknown nodes are dropped. A file that isn't a
canvas (other JSON, not JSON) is refused with a message. Import adds to the open canvas
as one undo step.

## Accessibility

- The board is a `group` named "Canvas: <title>" (`aria-roledescription` "canvas"),
  one tab stop: the first item in reading order (the board itself when empty). Each
  item is a `group` labelled "<kind>: <words>".
- Arrow keys move to the nearest item in that direction (and pan to it); Enter edits or
  opens; Escape stops editing, then clears the selection; Delete removes, with Undo in
  the toast.
- Connecting by keyboard: A on a selected item, arrows choose the target, Enter joins
  them, Escape cancels; a polite live region says each step.
- The focus ring is the canvas's own: a second 2px ring 2px outside the selection, and an
  inset 2px ring round the board when the board itself has focus. Both show only when
  the keyboard brought focus there (the board tracks whether the last input was a key or
  a pointer). Chromium also matches `:focus-visible` when a click calls `focus()` after
  any key press, which used to ring the whole board after a key and then a click.
- Every string is in `src/locales/{en,es}/canvas.json`.

## Restyling

Everything comes from tokens: the canvas ones above, plus `--bg-elevated`, `--text-*`,
`--hairline`, `--shadow-*`, `--r-*`. The only literal colours are the sticky palette's
lightness/chroma (`--st-l`, `--st-c` …) and hues (`[data-sticky]`) in `app.css`, and
the PNG export reads all of these from the live theme.

## Starter boards (v1.1, not built)

Three starter boards (exam revision board, mind map, project plan) would plug in where an
empty canvas shows its actions (`Board.svelte`, the empty state): a row of starter buttons
like an empty page's (`editor/starters.ts`), each a function returning `{ items, edges }`
built with `canvas/model.ts` helpers and laid out around the view's centre, then passed to
`add()` as one undo step. Titles and item text go through `t()` like page starters.

## In v1

Pan/zoom, culling, text, sticky, rectangle/ellipse, picture (picker, drop, paste), video
file (picker, drop, paste), web cards (the sites table plus any https site that allows
it, click to load, a link face when refused), page preview, link (web or database),
connectors with labels and arrowheads, select / marquee /
move / resize / snap, duplicate, copy/paste, z-order, undo/redo, context bar and menus,
toolbar, the sidebar's Canvases section, palette, `/canvas` and Ctrl+Shift+N, keyboard
and screen-reader support, persistence and sync through the page path,
global search, backlinks from embedded pages, PNG and JSON Canvas export, JSON Canvas
import.

## Later

Freehand pen (v2); diamonds; connector and shape colours; elbow routing; resizing a
group; live embedded databases (cell editing on the board); frames/groups as containers;
rotation; find in canvas; starter boards (v1.1); live sessions on a canvas; Share to web
of a canvas; a minimap; a spatial index for thousands of items.

Web cards, still open:

- Try them in the real app on Windows, macOS and Linux (the tests run in Chromium against
  the dev stand-in): YouTube's referrer check and `frame-ancestors *` sites on
  `tauri://localhost`, and what a site's popup does.
- Send popups (`window.open`, `target=_blank`) to the system browser with a new-window
  handler.
- Remember per site, across restarts, that it refuses frames (today it's per session).
- Figma, Google files and Miro boards need public links; a private one shows the site's
  own sign-in page in the card.
- An app from before this change reads an `embed` item as a text card: before canvases
  leave the build flag, release the reading side first (or keep writing `youtube` for
  YouTube cards).
- Some sites answer the header check differently from a browser (bot checks). A wrong
  "allowed" (or "unknown", say offline) shows the web view's own "refused to connect"
  page in the card, since the board can't see that from outside the frame (Open in
  Browser and Show as Link are in its menu); a wrong "blocked" shows the link face
  (Reload asks again).
- Video stills: fetched against the real YouTube and Vimeo only in a one-off check from
  this computer (2026-12-07: maxres 1280×720, a missing one 404 with 120×90, oEmbed's
  `thumbnail_url` on `i.vimeocdn.com` without its query); the tests use the dev stand-in.
  Check in the real app, and on a second computer that the still arrives by sync and
  isn't fetched again. If stills in Files feel like clutter, a hidden kind of file (or a
  local cache keyed by video id) is the alternative; Loom has no still yet (its oEmbed
  could give one).
