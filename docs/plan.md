# Plan

A calm board for one person: columns (To do, In progress, Review, Done to start with)
and cards, for your own tasks and for Study Hub assignments. No assignees, no avatars,
no swimlanes. Its own place in the sidebar, straight under Study Hub (`Ctrl/Cmd+7`,
hideable in Settings → Sidebar like the others).

Status: on for everyone, no flag. Free, no limits beyond the ones below.

## Data

Three tables (`src-tauri/src/plan.rs`, schema version 15), all synced and in backups
(they're in the database file):

| Table | What | Notes |
|---|---|---|
| `plan_boards` | `name`, `sort_key` | Empty name: the first board is "My plan" in your language, others "Untitled board". |
| `plan_columns` | `board_id`, `name`, `kind` (`todo`/`doing`/`done`), `sort_key`, `collapsed` | Empty name on the first board's columns: their name in your language. |
| `plan_cards` | `board_id`, `column_id`, `sort_key`, `number`, `assignment_id`, `title`, `notes`, `course_id`, `page_id`, `due_date`, `priority` (0–3), `points`, `estimate_min`, `checklist` (JSON) | |

Nothing is deleted for good: every row has `deleted`, so Undo can bring it back and sync
can tell a deletion from a record it hasn't heard of. Deleting a board hides its columns
and cards with it.

- **The first board.** `plan_load` makes it, and its four columns, whenever they're
  missing, with fixed ids (`plan-board-default`, `plan-col-todo`…). Every copy makes the
  same ones, stamped as older than anything (`stamp_as_seed` in `sync/records.rs`) and
  never sent, so the first real change to them wins everywhere. If every board was
  deleted (by two copies at once), the latest is brought back.
- **Keys.** A card's key is the board's code and its number: `MP-12`. The code is the
  initials of the board's name (one word: its first two letters), so renaming a board
  renames its keys. Numbers count up per board and deleted cards keep theirs.
- **Order** is a fractional key (`sort_key`, `src/lib/db/order.ts`) for boards, columns
  and cards: a move rewrites one card.
- **Saving.** The page keeps all three lists in memory (`src/lib/plan.svelte.ts`). Each
  change is made as an edit: what each record was before is kept, the change is sent to
  Rust as a patch (`plan_save`: only the fields that changed, one transaction) and the
  same before-copy is Undo. Typing (titles, notes, checklist text) is sent 400 ms after
  the last key.

### Assignments on a board

A card with `assignment_id` shows the assignment: its title, course, due date, priority
and files are the assignment's, and edits in the card's panel change the assignment.
Where it sits follows the assignment's status: a card in a column whose kind matches the
status stays there; otherwise it shows in the first column of that kind. Dragging it to
a column of another kind changes the assignment's status (in the same Undo step), and
finishing it in Study Hub moves it to Done here. A trashed or deleted assignment's card
doesn't show. An assignment is on a board once at most.

**Pull assignments** lists the open assignments not on this board yet, soonest due
first, by course.

## The page

- **Header**: the board's name is the board menu (switch, New board…, Rename board…,
  Delete board; the last board can't be deleted). Then Pull assignments and New card
  (an empty card on top of the first To do column, open in the panel).
- **Filters**: words (in titles, or a key typed whole), course, priority, due this week
  (the next seven days, and anything late and still open), hide done. Clear filters.
- **Columns**: 248–320 px wide (four across where they fit), scrolling sideways with
  snapping. A header has the name and count; its menu renames, moves, collapses (to a
  44 px strip), sets what the column counts as, and deletes. At most 8 columns, and at
  least one of each kind; deleting a column moves its cards to another of the same kind,
  or the first column. Done shows its latest six and "Show N more". "+" adds a column.
- **Cards**: a round check (done goes to the top of Done; undone to the top of To do),
  up to three lines of title, the key (struck through when done), an "Assignment" badge,
  the course, the due date (bold Today, red and marked when late), a three-bar priority,
  the estimate, points and checklist progress (own cards), the files and a notes page.
- **Quick add** at the foot of each column: Enter adds and stays, Esc closes, Enter
  while an input method is still composing a character is left to it.
- **The card's panel** (380 px, beside the board, not modal): title, status (column),
  course, due date, priority, estimate, points and checklist (own cards), notes. A
  linked card says "Linked to Study Hub" with Open.
- **First run**: "Plan your week", with Add first task, and Load sample study board
  (six example cards, one Undo).

### Keys

| Key | Does |
|---|---|
| `Ctrl/Cmd+7` | Opens Plan |
| `N` | Quick add, in the column of the focused card, else the first To do |
| `/` | The filter field |
| `Enter`/`Space` on a card | Opens it |
| `Alt+↑/↓` on a card | Moves it within its column |
| `Alt+←/→` on a card or column header | Moves it to the next column / moves the column |
| `Esc` | Closes the panel, the quick add, or cancels a drag |

### Dragging

Pointer events, never the browser's drag and drop (`src/lib/plan-drag.svelte.ts`, like
`tab-drag.svelte.ts`). A press becomes a drag after 4 px, so a click still opens the
card. The board then captures the pointer, a copy of the card follows it, tilted 1.2°
with `--shadow-lift`, and the card's place in the list is taken by a gap as tall as the
card, which opens where it would land while the other cards slide (`animate:flip`). Where
it lands is worked out from the layout (offsets), not from cards mid-slide, so the gap
doesn't chase them. Near the board's sides the board scrolls; near a column's top or
bottom, the column. Letting go settles the copy into the gap and makes the move, one
Undo step; Esc, a cancelled pointer or the window losing focus put it back. Columns drag
the same way by their header, along the board. With reduced motion, nothing animates.

## Limits and loose ends

- An older version of the app drops Plan's records when it syncs. A copy that updates
  later gets only what changes on the board after that, not what came before.
- Two copies adding cards to one board before they sync can both hand out the same
  number.
- Renaming a board changes its cards' keys.
- Cards whose assignment was emptied from the Trash stay in the table, hidden.
