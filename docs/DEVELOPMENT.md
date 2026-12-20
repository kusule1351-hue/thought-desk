# Development

Building Thought Desk from source, where your notes are stored, and how the code is laid out. See also [CONTRIBUTING.md](../CONTRIBUTING.md).

## Build and test

Requirements: Node 20+, Rust (stable, MSVC toolchain on Windows), WebView2 runtime (preinstalled on Windows 10/11).

```bash
git clone https://github.com/kusule1351-hue/thought-desk.git
cd thought-desk
npm install
npm run app        # desktop app with hot reload (tauri dev)
npm run dev        # UI only, in a browser, with an in-memory fake backend
npm run check      # type-check the frontend
npm run e2e        # interface tests: drive the UI in Chromium (tests/e2e); starts the relay in test mode too
npm run bundle     # release build + Windows installer
```

The iPhone app uses the same interface and Rust crate. On a Mac with Xcode:

```bash
rustup target add aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
npm run tauri ios init          # once: writes src-tauri/gen/apple
npm run tauri ios dev           # simulator, or a connected iPhone
npm run tauri ios build -- --target aarch64-sim --debug
```

```bash
cd src-tauri && cargo test   # storage tests
cd src-tauri && cargo test --release stress -- --ignored --nocapture --exact stress::stress   # heavy-workspace benchmark
cd src-tauri && cargo test --release stress_databases -- --ignored --nocapture                # 55,000-row database benchmark
```

## Trying accounts and writing together by hand

Sign-in needs the steps in [supabase/SETUP.md](../supabase/SETUP.md) (redirect URLs, the email code template, Google and GitHub). With those done:

```bash
npm --prefix server install
npm --prefix server run dev   # the relay, on localhost:8787, checking real sign-ins
npm run dev                   # the interface, on localhost:1420
```

Open http://localhost:1420 in a normal window and in a private window (each has its own workspace and its own sign-in). Sign in as two different people, add each other as friends, and invite one to a page. The interface tests do all of this without accounts: they use a fake cloud shared by two browser profiles (`tests/e2e/fake-cloud.ts`) and the relay in test mode.

## The `thoughtdesk://` link

The page the browser shows after signing in with Google or GitHub has an **Open Thought Desk** button, a link to `thoughtdesk://open`. The scheme is declared once, in `src-tauri/tauri.conf.json` (`plugins.deep-link`), and registered by the installers only: the Windows installer writes it to the registry, the Mac app carries it in its `Info.plist`, and the `.deb` in its `.desktop` file. A build run from source (`npm run app`) and an AppImage that was never integrated into the desktop don't register it, so there the button does nothing and the page's text still says to go back to the app.

Any website can open such a link, so it does one thing whatever it says: bring the window forward (or start the app). Nothing in the app reads the link, and a test in `src-tauri/src/auth.rs` fails if something starts to.

## Data

Everything lives in one SQLite database (`thoughtdesk.db`, WAL mode) plus a `files/` folder for the file library (stored under random names; the database keeps their real names). On Windows that's `%APPDATA%\app.thoughtdesk.desktop\`, and **Settings → Storage** shows the exact path. Back up that folder to back up your notes and files.

**Backups.** About once a day while it's open (a minute after start-up, then looking every hour), the app writes a consistent copy of the database with `VACUUM INTO` into a `Backups` folder in its own folder, whatever folder the notes are in, so a damaged notes folder can't take the backups with it (`src-tauri/src/backups.rs`). The copy is made on a read-only connection of its own, so saving never waits for it. A copy the same as the newest one isn't kept; the database is checked first (`PRAGMA quick_check`), and one that fails is never copied: the older backups stay and the app says so. Seven daily backups and four weekly ones are kept, named `thoughtdesk 2026-10-24 0930.db` (UTC). Only the database is in them, not `files/`. **Settings → Storage → Restore…** puts one back at the next start, before the database is opened: the current `thoughtdesk.db` (with its `-wal`) is moved into a "Replaced" folder beside it, never written over, and the files stay (while that folder is there the stray-file cleanup doesn't run, since the database in it still counts on files added after the backup). With `THOUGHTDESK_DATA_DIR` set, the `Backups` folder is inside that folder instead, so a scratch or portable copy never mixes with the installed app's.

**Settings → Storage → Change…** keeps your notes in another folder, such as a USB drive or a second disk: they're copied there (a consistent copy of the database, taken while the app runs, and the files folder) and the app restarts using it; the old folder keeps its copy. A folder that already has Thought Desk notes is opened instead, never overwritten. *Use Default* copies them back (older notes in the app's folder are put aside in a "Replaced" folder). The choice is remembered in `location.json` in the app's own folder; if the chosen folder isn't there at start-up (a drive not plugged in), the app opens its own folder and says so. Don't open one folder from two computers at once.

**Cloud drives.** A folder inside OneDrive, Dropbox, iCloud Drive or Google Drive works on one computer, but must never be open on two at once. The database is in WAL mode: recent saves live in `thoughtdesk.db-wal` beside `thoughtdesk.db`, and a sync client uploads the two separately and makes conflict copies when both sides change, which can leave a database that no longer opens. The app tells such a folder by its path (`cloud_drive` in `location.rs`) and says this when it's chosen and in Settings → Storage; a drive that syncs a plain-looking folder (iCloud's Desktop and Documents on a Mac) can't be told that way. To use notes on two computers, use the app's own sync (`docs/sync.md`), not a shared folder.

Set `THOUGHTDESK_DATA_DIR` to use a different folder, e.g. a portable copy on a USB drive; it wins over the folder chosen in Settings.

**Ready for sync.** Databases are stored so that two copies can be merged without a server deciding who wins: stable ids, fractional order keys (so moving a row never renumbers the others) and tombstones for deleted properties and views, so a deletion can't be undone by an older copy. Each install has a device id and a hybrid logical clock (`src-tauri/src/sync.rs`); the sync engine itself is described in `docs/sync.md`.

## Layout

```
src/                     TypeScript + Svelte UI
  App.svelte             shell, global shortcuts, window show/close handling
  lib/store.svelte.ts    page tree state, navigation history (pages and views), debounced saving
  lib/planner.svelte.ts  courses, assignments and events
  lib/library.svelte.ts  the file library
  lib/tags.svelte.ts     tags; lib/todos.svelte.ts to-dos rolled up from pages; lib/capture.ts Quick Capture
  lib/databases.svelte.ts databases: rows, values, saving, undo, import and export
  lib/export-workspace.ts every note as Markdown in folders, databases as CSV, attachments copied
  lib/import/            bringing notes in from a folder of Markdown (an Obsidian vault): vault.ts works out the
                         pages and what each link means, run.ts makes them
  lib/cowork.svelte.ts   live sessions: invites and requests, starting and ending them, the relay connection, who's here
  lib/account.svelte.ts  signing in and your profile; lib/friends.svelte.ts friends, requests and who's online
  lib/cloud/             the cloud: Supabase (supabase.ts), signing in with Clerk (clerk.ts), and the fake the interface tests share (fake.ts)
  lib/tabs.svelte.ts     tabs: each one a place with its own history (the active one's lives in the store)
  lib/db/                database views (table, board, gallery, list, calendar, chart, timeline, form), pickers, formula
                         language, query engine (filters, sorts, groups), templates, CSV, order keys
  lib/editor/            TipTap editor: slash menu, @-links, block handle, callouts, file blocks…
  lib/views/             Home, Assignments, Calendar (month and week), Files and tag pages
  lib/sheets/            assignment and event editors, file preview
  lib/components/        sidebar, title bar, search, settings, trash, menus
  lib/ui/                shared controls: segmented control, switch, swatches, rows…
  dev-mock.ts            fake backend for `npm run dev` (dev only, not bundled)
tests/e2e/               interface tests (Playwright), run against `npm run dev`
src-tauri/src/
  db.rs                  SQLite schema and migrations, page tree, trash, FTS search (+ tests)
  planner.rs             courses, assignments, events (+ tests)
  library.rs             file library: import, rename, usage (+ tests)
  organize.rs            tags, backlinks, to-dos rolled up from pages (+ tests)
  commands.rs            Tauri commands
  cards.rs               flashcards: decks, reviews (+ tests)
  databases.rs           database schemas, properties, views, automations, rows and templates (+ tests)
  sync.rs                device id and the hybrid logical clock
  export.rs              writing the whole-workspace export into its folder (+ tests)
  import.rs              reading a chosen folder of notes for an import, and nothing outside it (+ tests)
  location.rs            the folder notes are kept in: remembering a chosen one, copying the workspace there, telling a cloud drive's folder (+ tests)
  backups.rs             daily copies of the database in the app's own folder: making, checking, rotating and restoring them (+ tests)
  cowork.rs              pages in a live session: their room and the Yjs state kept for reconnecting (+ tests)
  auth.rs                the 127.0.0.1 listener Google and GitHub sign-in comes back to, and its page's link back to the app (+ tests)
  secrets.rs             the sign-in, kept encrypted by Windows (DPAPI) in the app's own folder (+ tests)
  files.rs               `tdfile://` protocol (byte ranges), stray-file cleanup
  stress.rs              heavy-workspace benchmark (`cargo test --release stress -- --ignored`)
  memory.rs              WebView2 suspend/trim while minimized, idle, or after Settings
server/                  the relay for live sessions: a Cloudflare Worker that checks who may join and keeps nothing (see server/README.md)
supabase/                the cloud schema: migrations, row-level security tests, and how to turn sign-in on (SETUP.md)
site/                    thoughtdesk.org: the website, and the Worker that serves it (see site/README.md)
```
