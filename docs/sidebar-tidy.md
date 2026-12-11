# Sidebar tidy (branch `sidebar-tidy`)

The owner's ask (2026-12-07): fewer things in the sidebar. Remove the Galaxy for
good, put Assignments, Flashcards and Courses together as one **Study Hub**, and
add **New canvas** and **New database** to the top section.

## What was there

- **Top section** (`Sidebar.svelte`, `nav.views`): Home, (the assistant), Assignments
  (count, red when something is overdue), Calendar, Files, Flashcards, Cowork, Galaxy.
  Each row is an app view (`store.go(view)`), Ctrl/middle-click opens it in a new tab.
- **Courses** lived in three places: a sidebar *section* (list of courses with open
  assignment counts, drag or menu to reorder, + to add), Settings → Courses (rename,
  colour, delete), and as filter chips in Assignments. A course opens its own hub
  (`view: 'course'`, `CourseView.svelte`). There was no "all courses" view.
- **Views** are `store.view` values (`store.svelte.ts`: `View`, `AppView`, `VIEWS`).
  A place is `{ view, id }`; tabs persist each tab's place in `prefs.tabs`
  (`{ id, view, target, live }`), and the last place in `prefs.lastView`.
- **Sidebar customisation** is only on/off (`prefs.sidebarHidden[key] = true`), from
  Settings → Sidebar or right-click → Hide. There is no reordering; the order is fixed.
- **Shortcuts**: `goAssignments` Ctrl+2, `goCards` Ctrl+5, `goGalaxy` Ctrl+7.
  Palette "Go to" commands for each view.
- **Split view**: the side pane only ever holds a page, database or canvas (never an
  app view). App views live in the main pane and its tabs.
- **Galaxy**: `src/lib/galaxy/*` (layout + web worker, WebGL renderer, sky),
  `GalaxyView`, `GalaxyIntro`, `prefs.galaxyOn`, "Show in Galaxy" in three page
  menus, a sidebar item, Ctrl+7, a palette command, the `galaxy` icon, `d3-force`
  (only the layout used it), and three Rust commands only it called:
  `link_graph`, `page_words`, `galaxy_seed` (with `count_words`, its Unicode
  helpers, and `fnv1a`).

## Decisions

1. **Galaxy is deleted**, code, strings, tests, docs and the Rust commands above
   (with their unit tests). Kept: the `page_links` table (backlinks use it),
   `pages_fts`, and the sync `device` id (sync names its stamps with it; only a
   test's message mentioned Galaxy). No user data is touched: Galaxy only read pages.
2. **Study Hub is one view, `study`**, whose place id is the hub's tab:
   `{ view: 'study', id: 'assignments' | 'cards' | 'courses' }`. So each browser-like
   tab (and its history) remembers its own hub tab, and a restored session comes back
   on the right one. `prefs.studyTab` remembers the last tab used, for opening the hub
   from the sidebar. Switching tabs inside the hub replaces the history entry (Back
   leaves the hub, as with a segmented control on macOS) rather than pushing one.
3. **The hub reuses the views**: `AssignmentsView` and `FlashcardsView` unchanged,
   under a segmented control (the app's `Segmented`, given an optional count per
   segment). Courses had no list view, so `CoursesView` is new: the sidebar's course
   list moved into the hub (same drag and menu reordering, + New Course), each course
   still opening its own hub. Settings → Courses stays as it is.
4. **Counts**: the Study Hub row shows assignments due within a week (red when one is
   overdue), as the Assignments row did. Segments show assignments due, cards due and
   the number of courses. The sidebar row stays highlighted inside a course too.
5. **Shortcuts and palette**: `goAssignments` (Ctrl+2) opens the hub on Assignments,
   `goCards` (Ctrl+5) on Flashcards: same ids, same keys, labels "Assignments" and
   "Flashcards" (they still say where you land). New palette commands "Study Hub" and
   "Courses"; "Assignments" and "Flashcards" route to the hub. Ctrl+7 is freed.
6. **Create rows**: "New canvas" (only when `canvasAvailable()`) and "New database",
   straight after the views with no divider. The owner's review: "like other ones
   with icon. Don't separate them." So they use the places' own markup
   (`.nav-row` > `.nav-main`, a tinted `.lead`): the same text colour, weight,
   height, padding and hover, and each kind's own icon (`canvas`, `database`: what
   `store.defaultIcon` gives those pages in the tree, the sections and the tabs),
   not a plus. They sit in their own `role="group"` ("Create") after the `nav`, only
   for screen readers; on screen it is one list at the same 2px rhythm. Buttons, not
   links: no badge, never "current", 44px tall on touch screens. New canvas makes and
   opens a canvas (as Ctrl+Shift+N does); New database opens the New Database sheet,
   which is how every other path makes one (pick Empty or a template; it then opens).
   The top rows are the always-visible way in. (The Canvases and Databases sections
   kept their own hover + at first; the second round dropped it, see 10.)
   The create rows are not hideable: nothing to customise.
7. **Order**: Home, (assistant), Study Hub, Calendar, Files, Cowork, New canvas,
   New database.

## Second round: the search gap and one switcher for three lists

The owner's review (same day): "trim this space" (between Search and Home), and "give
favorites, databases, canvases their horizontal navigation bar. 3 separated buttons that
switch between them. Add icons."

8. **The gap**: it came from the search field's own bottom margin (16px), not from a
   leftover element: nothing sits between the field and the places' list. That margin is
   now 6px, the same gap there is between the switcher and its list. (The 16px under the
   top rows stays: it separates the places from the lists, as sections were separated.)
9. **The switcher**: Favorites, Databases and Canvases are no longer stacked sections
   with folding headings. Under the top rows there is one bar of separate buttons, each
   with its kind's icon (`star`, `database`, `canvas`: the same as the pages' own icons),
   then the chosen list; Tags and Pages follow as before. It is the app's `Segmented`
   (ui/Segmented.svelte) with three new options rather than a one-off:
   - `tabs`: a real tablist (`role=tablist/tab`, `aria-selected`, `aria-controls` on the
     one `tabpanel`, which is labelled by the chosen tab). One Tab stop; Left and Right go
     round, Home and End go to the ends, and the choice follows the focus.
   - `plain` and `fill`: no track; equal buttons across the rows' width (8px in, like the
     rows), 2px apart, 28px tall (44px on touch screens). The chosen one gets the fill of
     a chosen sidebar row (`--fill-2`, as Home has when open): no lift, no accent.
   - `iconOnly: 'auto'`: labels show while every one fits its share of the width, and the
     bar turns to icons, with the names as tooltips and accessible names, once one
     wouldn't. It measures the real words, so it works for every language and never
     flips back and forth. In English the labels show from a sidebar about 320px wide;
     the default width (260px) shows icons. (Spanish needs about 400px.)
   - Right-click on a button is the sections' old menu: Hide from Sidebar, Customize.
     Hiding takes the button away (and its list); Settings → Sidebar still has the three
     switches. With the canvas build flag off there are two buttons.
   - The lists keep what they had: Favorites and Canvases are the same tree rows (not
     draggable, as before), Databases keeps its row counts, … menu, right-click menu and
     dragging into the page tree. Favorites, which used to vanish when empty, now says
     "Star a page to keep it here"; Databases and Canvases keep their "Add a database" /
     "Add a canvas" rows.
10. **The +**: dropped from Databases and Canvases. The always-visible New canvas and New
    database rows sit right above the switcher, a + in the bar would crowd it, and an
    empty list still offers its own Add row. Pages keeps its + (its section is unchanged).
11. **Remembered**: `prefs.sidebarList` (`favorites` | `databases` | `canvases`, default
    Favorites). If the saved one is hidden, or Canvases in a build without them, the first
    shown list is shown and the saved choice is kept for when it's back.
12. **It turns to what you just did** (`prefs.revealList`): starring a page shows
    Favorites (un-starring changes nothing); making a canvas, however it's made (New
    canvas, the empty list's row, the palette, Ctrl+Shift+N, "/canvas"), shows Canvases;
    making a database (New database and its sheet, a spreadsheet, the palette, "/database")
    shows Databases. An import's many databases don't (`quiet`). A list hidden from the
    sidebar is never turned to. Nothing in these lists is a drop target, so there's no
    "drop onto a hidden tab" case.

## Migrations (prefs.svelte.ts `read()`, once, quietly)

- `galaxyOn` is dropped; a custom `goGalaxy` shortcut is dropped.
- Saved tabs: `assignments` → `study`/`assignments`, `cards` → `study`/`cards`,
  `courses` → `study`/`courses`; `galaxy` tabs are dropped (an active one hands over
  to the last tab; none left gives the usual fresh tab). Unknown views were already
  filtered by `tabs.init`.
- `lastView`: `assignments`/`cards` → `study` (and that tab becomes `studyTab`),
  `galaxy` → `home`.
- `sidebarHidden`: Study Hub is hidden only if both Assignments and Flashcards were
  hidden; the old keys (`assignments`, `cards`, `courses`, `galaxy`) are removed.
  There's no reordering, so the hub simply takes Assignments' place.
- The folded state of the old Courses section (`sections.courses`) is removed.
- A `studyTab` that isn't one of the three tabs falls back to Assignments, and if
  anything in the saved prefs is shaped oddly the migration gives up quietly
  (startup carries on with what it has).
- In memory, a history entry for a view this version doesn't know is skipped, never shown.
- The switcher (`sectionsToSwitcher`): saved before it, it starts on the first of
  Favorites, Databases, Canvases that was left open (a folded one had been set aside),
  or Favorites if all three were folded; their folded states are then removed from
  `sections` (Tags and Pages keep theirs). A `sidebarList` it doesn't know, or a
  `sections` that isn't an object, starts on Favorites.

## Checks

- `tests/e2e/studyhub.spec.ts`: the row, its badge and tip, the three tabs and their
  counts, the remembered tab (also after a reload), Back, a course keeping the row
  current, Ctrl+click, Ctrl+2/Ctrl+5, the palette, Home's links, and the migrations
  above from seeded old prefs.
- `tests/e2e/sidebar-create.spec.ts`: one list in order with nothing between (the
  same step from Cowork to New canvas as between places), drawn like a place
  (colour, weight, size, padding, icon colour, height, hover), the canvas and
  database icons and no plus, no count, the shortcut tip, what each row makes,
  keyboard (Tab, Enter, Space), the build without canvases, and 44px rows on a
  touch screen.
- `tests/e2e/sidebar-switcher.spec.ts`: the three buttons and their icons in order, where
  the bar sits, no old headings left, one panel at a time and its labelling, the chosen
  fill matching a chosen row, the Databases list's counts, menu and dragging, the choice
  kept over a reload, the keyboard (one Tab stop, arrows round, Home, End), labels when
  wide and icons with tips when narrow, turning to Favorites / Canvases / Databases on
  starring and making (not on un-starring, not to a hidden list), the empty lists, the
  migration cases, and two buttons without canvases in the build.
- Tests that opened a database from the sidebar now choose Databases first (`sidebarList`
  in `fixtures.ts`), and those that used the Databases section's + use New database.
  `canvas-kit.ts` has `canvasesList` / `canvasesTab`, and `newCanvas` uses the top row.
- The flag-off tests (sidebar-create "without canvases in the build…", canvas-sidebar
  "without the build flag…") need a dev server started without `VITE_CANVAS`.
- `tests/e2e/galaxy.spec.ts` is deleted. `layout`, `customize`, `i18n`, `math` and `ux`
  now reach Assignments, Flashcards and Courses through the hub.
- Screenshots (not committed): `playwright-report-site/sidebar-shots/` (the second round
  adds `sidebar-switcher-{favorites,databases,canvases,tip,wide}-{dark,light}.png` and
  retakes `sidebar-new-*`), made by
  `npx playwright test --config playwright-report-site/sidebar-shots/shots.config.ts --workers=1`.
