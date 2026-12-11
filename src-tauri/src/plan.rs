//! Plan: boards of cards in columns (To do, In progress, Review, Done).
//!
//! A card is either the app's own (a title, notes, a checklist…) or stands for
//! a Study Hub assignment (`assignment_id`): then the assignment keeps its
//! title, dates and status, and the card only says where on the board it sits.
//! Which column a linked card shows in follows the assignment's status; the
//! app moves both together (docs/plan.md).
//!
//! Boards, columns and cards sync like everything else (sync/records.rs lists
//! them). Nothing here is ever deleted for good: `deleted` hides it, so a
//! delete and an edit on two computers merge field by field like any edit.
//!
//! Every copy makes the same first board with the same ids, marked as older
//! than anything a person does (`records::stamp_as_seed`), so two computers
//! that each made it agree, and an edit anywhere wins over it.

use crate::db::{fail, now, Db, Result};
use crate::planner::{check_date, nullable};
use crate::sync::{order, records};
use rusqlite::{params, OptionalExtension, ToSql, Transaction};
use serde::{Deserialize, Serialize};

/// Plan's tables: `Db::migrate` makes them whenever one is missing, whatever
/// the version says (another build used 15 too).
pub const TABLES: [&str; 3] = ["plan_boards", "plan_columns", "plan_cards"];

/// All `IF NOT EXISTS`, so it can run again on a database that has some or all
/// of it: one set back to an older version (tests do), or one whose 15 was
/// another build's (see `Db::migrate`).
pub const SCHEMA_V15: &str = "
CREATE TABLE IF NOT EXISTS plan_boards (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  sort_key   TEXT NOT NULL DEFAULT 'a0',
  deleted    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS plan_columns (
  id         TEXT PRIMARY KEY,
  board_id   TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL DEFAULT 'todo',
  sort_key   TEXT NOT NULL DEFAULT 'a0',
  collapsed  INTEGER NOT NULL DEFAULT 0,
  deleted    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS plan_columns_board ON plan_columns(board_id);
CREATE TABLE IF NOT EXISTS plan_cards (
  id            TEXT PRIMARY KEY,
  board_id      TEXT NOT NULL DEFAULT '',
  column_id     TEXT,
  sort_key      TEXT NOT NULL DEFAULT 'a0',
  number        INTEGER NOT NULL DEFAULT 0,
  assignment_id TEXT,
  title         TEXT NOT NULL DEFAULT '',
  notes         TEXT NOT NULL DEFAULT '',
  course_id     TEXT REFERENCES courses(id) ON DELETE SET NULL,
  page_id       TEXT REFERENCES pages(id) ON DELETE SET NULL,
  due_date      TEXT,
  priority      INTEGER NOT NULL DEFAULT 0,
  points        INTEGER,
  estimate_min  INTEGER,
  checklist     TEXT NOT NULL DEFAULT '[]',
  deleted       INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS plan_cards_board ON plan_cards(board_id);
CREATE INDEX IF NOT EXISTS plan_cards_assignment ON plan_cards(assignment_id);
CREATE INDEX IF NOT EXISTS plan_cards_course ON plan_cards(course_id);
CREATE INDEX IF NOT EXISTS plan_cards_page ON plan_cards(page_id);
";

/// The first board and its columns: the same on every copy (see the top).
pub const DEFAULT_BOARD: &str = "plan-board-default";
pub const DEFAULT_COLUMNS: [(&str, &str, &str); 4] = [
    ("plan-col-todo", "todo", "a0"),
    ("plan-col-doing", "doing", "a1"),
    ("plan-col-review", "doing", "a2"),
    ("plan-col-done", "done", "a3"),
];

const MAX_NAME: usize = 120;
const MAX_TITLE: usize = 500;
const MAX_NOTES: usize = 100_000;
const MAX_CHECKLIST: usize = 200;
const MAX_ITEM_TEXT: usize = 500;
const MAX_CHANGES: usize = 2000;

// ----------------------------------------------------------------- what's read

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanBoard {
    pub id: String,
    /// Empty for the first board until it's renamed: the app shows its own name.
    pub name: String,
    pub sort_key: String,
    pub created_at: i64,
    pub updated_at: i64,
    /// The number the next new card gets (never one a deleted card had).
    pub next_number: i64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanColumn {
    pub id: String,
    pub board_id: String,
    /// Empty for the first board's columns until renamed.
    pub name: String,
    /// "todo", "doing" or "done": the status a card gets here.
    pub kind: String,
    pub sort_key: String,
    pub collapsed: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PlanCard {
    pub id: String,
    pub board_id: String,
    pub column_id: Option<String>,
    pub sort_key: String,
    pub number: i64,
    pub assignment_id: Option<String>,
    pub title: String,
    pub notes: String,
    pub course_id: Option<String>,
    pub page_id: Option<String>,
    pub due_date: Option<String>,
    /// 0 none, 1 low, 2 medium, 3 high.
    pub priority: i64,
    pub points: Option<i64>,
    pub estimate_min: Option<i64>,
    pub checklist: Vec<ChecklistItem>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlanData {
    pub boards: Vec<PlanBoard>,
    pub columns: Vec<PlanColumn>,
    pub cards: Vec<PlanCard>,
}

// ---------------------------------------------------------------- what's saved

/// A change to a board, or a new one (then `sortKey` is needed).
#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct BoardPatch {
    pub id: String,
    pub name: Option<String>,
    pub sort_key: Option<String>,
    pub deleted: Option<bool>,
}

/// A change to a column, or a new one (then `boardId` and `sortKey` are needed).
#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct ColumnPatch {
    pub id: String,
    pub board_id: Option<String>,
    pub name: Option<String>,
    pub kind: Option<String>,
    pub sort_key: Option<String>,
    pub collapsed: Option<bool>,
    pub deleted: Option<bool>,
}

/// A change to a card, or a new one (then `boardId` and `sortKey` are needed).
#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct CardPatch {
    pub id: String,
    pub board_id: Option<String>,
    #[serde(deserialize_with = "nullable")]
    pub column_id: Option<Option<String>>,
    pub sort_key: Option<String>,
    pub number: Option<i64>,
    #[serde(deserialize_with = "nullable")]
    pub assignment_id: Option<Option<String>>,
    pub title: Option<String>,
    pub notes: Option<String>,
    #[serde(deserialize_with = "nullable")]
    pub course_id: Option<Option<String>>,
    #[serde(deserialize_with = "nullable")]
    pub page_id: Option<Option<String>>,
    #[serde(deserialize_with = "nullable")]
    pub due_date: Option<Option<String>>,
    pub priority: Option<i64>,
    #[serde(deserialize_with = "nullable")]
    pub points: Option<Option<i64>>,
    #[serde(deserialize_with = "nullable")]
    pub estimate_min: Option<Option<i64>>,
    pub checklist: Option<Vec<ChecklistItem>>,
    pub deleted: Option<bool>,
}

/// One save: boards first, then columns, then cards, all or nothing.
#[derive(Deserialize, Default, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct PlanChanges {
    pub boards: Vec<BoardPatch>,
    pub columns: Vec<ColumnPatch>,
    pub cards: Vec<CardPatch>,
}

// ------------------------------------------------------------------ validation

/// Ids are made by the app (UUIDs, or the first board's fixed ones).
fn check_id(id: &str) -> Result<()> {
    if (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-') {
        Ok(())
    } else {
        fail("That isn't a Plan item")
    }
}

fn check_key(key: &str) -> Result<()> {
    if key.len() <= 255 && order::valid_key(key) {
        Ok(())
    } else {
        fail("That isn't a place on the board")
    }
}

fn check_kind(kind: &str) -> Result<()> {
    if matches!(kind, "todo" | "doing" | "done") {
        Ok(())
    } else {
        fail("Unknown column kind")
    }
}

fn clip(text: &str, max: usize) -> String {
    text.trim().chars().take(max).collect()
}

fn checklist_json(items: &[ChecklistItem]) -> Result<String> {
    if items.len() > MAX_CHECKLIST {
        return fail("A checklist can have at most 200 items");
    }
    let clean: Vec<ChecklistItem> = items
        .iter()
        .map(|i| {
            check_id(&i.id)?;
            Ok(ChecklistItem { id: i.id.clone(), text: clip(&i.text, MAX_ITEM_TEXT), done: i.done })
        })
        .collect::<Result<_>>()?;
    Ok(serde_json::to_string(&clean)?)
}

fn exists(tx: &Transaction, table: &str, id: &str) -> Result<bool> {
    Ok(tx
        .prepare_cached(&format!("SELECT 1 FROM {table} WHERE id = ?1"))?
        .query_row([id], |_| Ok(()))
        .optional()?
        .is_some())
}

fn set<T: ToSql>(tx: &Transaction, table: &str, col: &str, id: &str, value: T) -> Result<()> {
    tx.prepare_cached(&format!("UPDATE {table} SET {col} = ?1 WHERE id = ?2"))?.execute(params![value, id])?;
    Ok(())
}

/// A reference to something that isn't here (deleted meanwhile) is dropped.
fn existing(tx: &Transaction, table: &str, id: &Option<String>) -> Result<Option<String>> {
    match id {
        Some(id) if exists(tx, table, id)? => Ok(Some(id.clone())),
        _ => Ok(None),
    }
}

// --------------------------------------------------------------------- writing

fn save_board(tx: &Transaction, p: &BoardPatch, ts: i64) -> Result<()> {
    check_id(&p.id)?;
    const T: &str = "plan_boards";
    if !exists(tx, T, &p.id)? {
        let Some(key) = &p.sort_key else {
            return fail("A new board needs a place");
        };
        check_key(key)?;
        tx.execute(
            "INSERT INTO plan_boards (id, sort_key, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)",
            params![p.id, key, ts],
        )?;
    }
    if let Some(v) = &p.name {
        set(tx, T, "name", &p.id, clip(v, MAX_NAME))?;
    }
    if let Some(v) = &p.sort_key {
        check_key(v)?;
        set(tx, T, "sort_key", &p.id, v)?;
    }
    if let Some(v) = p.deleted {
        set(tx, T, "deleted", &p.id, v)?;
    }
    set(tx, T, "updated_at", &p.id, ts)
}

fn save_column(tx: &Transaction, p: &ColumnPatch, ts: i64) -> Result<()> {
    check_id(&p.id)?;
    const T: &str = "plan_columns";
    if !exists(tx, T, &p.id)? {
        let (Some(board), Some(key)) = (&p.board_id, &p.sort_key) else {
            return fail("A new column needs a board and a place");
        };
        check_key(key)?;
        if !exists(tx, "plan_boards", board)? {
            return fail("That board no longer exists");
        }
        tx.execute(
            "INSERT INTO plan_columns (id, board_id, sort_key, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
            params![p.id, board, key, ts],
        )?;
    }
    if let Some(v) = &p.board_id {
        if !exists(tx, "plan_boards", v)? {
            return fail("That board no longer exists");
        }
        set(tx, T, "board_id", &p.id, v)?;
    }
    if let Some(v) = &p.name {
        set(tx, T, "name", &p.id, clip(v, MAX_NAME))?;
    }
    if let Some(v) = &p.kind {
        check_kind(v)?;
        set(tx, T, "kind", &p.id, v)?;
    }
    if let Some(v) = &p.sort_key {
        check_key(v)?;
        set(tx, T, "sort_key", &p.id, v)?;
    }
    if let Some(v) = p.collapsed {
        set(tx, T, "collapsed", &p.id, v)?;
    }
    if let Some(v) = p.deleted {
        set(tx, T, "deleted", &p.id, v)?;
    }
    set(tx, T, "updated_at", &p.id, ts)
}

fn save_card(tx: &Transaction, p: &CardPatch, ts: i64) -> Result<()> {
    check_id(&p.id)?;
    const T: &str = "plan_cards";
    if !exists(tx, T, &p.id)? {
        let (Some(board), Some(key)) = (&p.board_id, &p.sort_key) else {
            return fail("A new card needs a board and a place");
        };
        check_key(key)?;
        if !exists(tx, "plan_boards", board)? {
            return fail("That board no longer exists");
        }
        // Numbers go up and are never reused, even after a delete.
        let number = match p.number {
            Some(n) if n > 0 => n,
            _ => next_number(tx, board)?,
        };
        tx.execute(
            "INSERT INTO plan_cards (id, board_id, sort_key, number, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5)",
            params![p.id, board, key, number, ts],
        )?;
    } else if let Some(n) = p.number.filter(|n| *n > 0) {
        set(tx, T, "number", &p.id, n.min(9_999_999))?;
    }
    if let Some(v) = &p.board_id {
        if !exists(tx, "plan_boards", v)? {
            return fail("That board no longer exists");
        }
        set(tx, T, "board_id", &p.id, v)?;
    }
    if let Some(v) = &p.column_id {
        if let Some(c) = v {
            check_id(c)?;
        }
        set(tx, T, "column_id", &p.id, v)?;
    }
    if let Some(v) = &p.sort_key {
        check_key(v)?;
        set(tx, T, "sort_key", &p.id, v)?;
    }
    if let Some(v) = &p.assignment_id {
        if let Some(a) = v {
            check_id(a)?;
        }
        set(tx, T, "assignment_id", &p.id, v)?;
    }
    if let Some(v) = &p.title {
        set(tx, T, "title", &p.id, clip(v, MAX_TITLE))?;
    }
    if let Some(v) = &p.notes {
        if v.len() > MAX_NOTES {
            return fail("These notes are too long");
        }
        set(tx, T, "notes", &p.id, v)?;
    }
    if let Some(v) = &p.course_id {
        set(tx, T, "course_id", &p.id, existing(tx, "courses", v)?)?;
    }
    if let Some(v) = &p.page_id {
        set(tx, T, "page_id", &p.id, existing(tx, "pages", v)?)?;
    }
    if let Some(v) = &p.due_date {
        check_date(v)?;
        set(tx, T, "due_date", &p.id, v)?;
    }
    if let Some(v) = p.priority {
        set(tx, T, "priority", &p.id, v.clamp(0, 3))?;
    }
    if let Some(v) = p.points {
        set(tx, T, "points", &p.id, v.map(|n| n.clamp(0, 999)))?;
    }
    if let Some(v) = p.estimate_min {
        set(tx, T, "estimate_min", &p.id, v.map(|n| n.clamp(0, 100_000)))?;
    }
    if let Some(v) = &p.checklist {
        set(tx, T, "checklist", &p.id, checklist_json(v)?)?;
    }
    if let Some(v) = p.deleted {
        set(tx, T, "deleted", &p.id, v)?;
    }
    set(tx, T, "updated_at", &p.id, ts)
}

fn next_number(tx: &rusqlite::Connection, board: &str) -> Result<i64> {
    Ok(tx.query_row("SELECT coalesce(max(number), 0) + 1 FROM plan_cards WHERE board_id = ?1", [board], |r| r.get(0))?)
}

/// Every copy has the first board and its columns (made here if they aren't,
/// even when other boards came from elsewhere first: unchanged, they're never
/// sent, and cards on them would have nowhere to be). And there is always a
/// board to show: if every board is deleted, the latest one comes back.
fn ensure_board(tx: &Transaction) -> Result<()> {
    if !exists(tx, "plan_boards", DEFAULT_BOARD)? {
        tx.execute("INSERT INTO plan_boards (id, name, sort_key) VALUES (?1, '', 'a0')", [DEFAULT_BOARD])?;
        records::stamp_as_seed(tx, "plan_board", &[DEFAULT_BOARD])?;
    }
    let mut made = Vec::new();
    for (id, kind, key) in DEFAULT_COLUMNS {
        if !exists(tx, "plan_columns", id)? {
            tx.execute(
                "INSERT INTO plan_columns (id, board_id, kind, sort_key) VALUES (?1, ?2, ?3, ?4)",
                params![id, DEFAULT_BOARD, kind, key],
            )?;
            made.push(id);
        }
    }
    records::stamp_as_seed(tx, "plan_column", &made)?;
    let live: bool = tx.query_row("SELECT EXISTS (SELECT 1 FROM plan_boards WHERE deleted = 0)", [], |r| r.get(0))?;
    if !live {
        tx.execute(
            "UPDATE plan_boards SET deleted = 0, updated_at = ?1
             WHERE id = (SELECT id FROM plan_boards ORDER BY updated_at DESC, id DESC LIMIT 1)",
            params![now()],
        )?;
    }
    Ok(())
}

// --------------------------------------------------------------------- reading

fn card_from_row(r: &rusqlite::Row) -> rusqlite::Result<PlanCard> {
    let checklist: String = r.get(14)?;
    Ok(PlanCard {
        id: r.get(0)?,
        board_id: r.get(1)?,
        column_id: r.get(2)?,
        sort_key: r.get(3)?,
        number: r.get(4)?,
        assignment_id: r.get(5)?,
        title: r.get(6)?,
        notes: r.get(7)?,
        course_id: r.get(8)?,
        page_id: r.get(9)?,
        due_date: r.get(10)?,
        priority: r.get(11)?,
        points: r.get(12)?,
        estimate_min: r.get(13)?,
        checklist: serde_json::from_str(&checklist).unwrap_or_default(),
        created_at: r.get(15)?,
        updated_at: r.get(16)?,
    })
}

fn read_all(conn: &rusqlite::Connection) -> Result<PlanData> {
    let boards = {
        let mut stmt = conn.prepare(
            "SELECT b.id, b.name, b.sort_key, b.created_at, b.updated_at,
               (SELECT coalesce(max(number), 0) + 1 FROM plan_cards c WHERE c.board_id = b.id)
             FROM plan_boards b WHERE b.deleted = 0 ORDER BY b.sort_key, b.id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(PlanBoard {
                id: r.get(0)?,
                name: r.get(1)?,
                sort_key: r.get(2)?,
                created_at: r.get(3)?,
                updated_at: r.get(4)?,
                next_number: r.get(5)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let columns = {
        let mut stmt = conn.prepare(
            "SELECT c.id, c.board_id, c.name, c.kind, c.sort_key, c.collapsed, c.created_at, c.updated_at
             FROM plan_columns c JOIN plan_boards b ON b.id = c.board_id
             WHERE c.deleted = 0 AND b.deleted = 0 ORDER BY c.board_id, c.sort_key, c.id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(PlanColumn {
                id: r.get(0)?,
                board_id: r.get(1)?,
                name: r.get(2)?,
                kind: r.get(3)?,
                sort_key: r.get(4)?,
                collapsed: r.get(5)?,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
            })
        })?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    let cards = {
        let mut stmt = conn.prepare(
            "SELECT c.id, c.board_id, c.column_id, c.sort_key, c.number, c.assignment_id, c.title, c.notes, c.course_id,
               c.page_id, c.due_date, c.priority, c.points, c.estimate_min, c.checklist, c.created_at, c.updated_at
             FROM plan_cards c JOIN plan_boards b ON b.id = c.board_id
             WHERE c.deleted = 0 AND b.deleted = 0 ORDER BY c.board_id, c.sort_key, c.id",
        )?;
        let rows = stmt.query_map([], card_from_row)?;
        rows.collect::<rusqlite::Result<Vec<_>>>()?
    };
    Ok(PlanData { boards, columns, cards })
}

impl Db {
    /// Every board, column and card that isn't deleted, in order. Makes the
    /// first board if there's none.
    pub fn plan_load(&self) -> Result<PlanData> {
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        ensure_board(&tx)?;
        let data = read_all(&tx)?;
        tx.commit()?;
        Ok(data)
    }

    /// Saves a set of changes at once (one drag, one undo).
    pub fn plan_save(&self, changes: PlanChanges) -> Result<()> {
        if changes.boards.len() + changes.columns.len() + changes.cards.len() > MAX_CHANGES {
            return fail("Too many changes at once");
        }
        let mut conn = self.conn();
        let tx = conn.transaction()?;
        let ts = now();
        for b in &changes.boards {
            save_board(&tx, b, ts)?;
        }
        for c in &changes.columns {
            save_column(&tx, c, ts)?;
        }
        for c in &changes.cards {
            save_card(&tx, c, ts)?;
        }
        tx.commit()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::testkit::{mail, replica};
    use crate::testutil::{TempDb, TempDir};

    const A: &str = "0b9a1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d";
    const B: &str = "1b9a1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d";
    const C: &str = "2b9a1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c2d";

    fn temp_db() -> TempDb {
        TempDb::new("td-plan")
    }

    fn card(id: &str, column: &str, key: &str, title: &str) -> CardPatch {
        CardPatch {
            id: id.into(),
            board_id: Some(DEFAULT_BOARD.into()),
            column_id: Some(Some(column.into())),
            sort_key: Some(key.into()),
            title: Some(title.into()),
            ..Default::default()
        }
    }

    fn cards(changes: Vec<CardPatch>) -> PlanChanges {
        PlanChanges { cards: changes, ..Default::default() }
    }

    #[test]
    fn an_older_database_gains_the_tables() {
        let dir = TempDir::new("td-plan");
        {
            let db = Db::open(&dir).unwrap();
            db.conn()
                .execute_batch("DROP TABLE plan_cards; DROP TABLE plan_columns; DROP TABLE plan_boards; PRAGMA user_version = 14;")
                .unwrap();
        }
        let db = Db::open(&dir).unwrap();
        let version: i64 = db.conn().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(version, 15);
        let data = db.plan_load().unwrap();
        assert_eq!(data.boards.len(), 1);
        assert_eq!(data.columns.len(), 4);
    }

    /// The tables Plan needs, as the database has them.
    fn plan_tables(db: &Db) -> Vec<String> {
        let conn = db.conn();
        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'plan\\_%' ESCAPE '\\' ORDER BY name")
            .unwrap();
        let rows = stmt.query_map([], |r| r.get(0)).unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    }

    /// A database another build took to `version` first, with something else
    /// there and no Plan tables: the shelved Da Vinci branch numbered its
    /// `blueprints` table 15 too. Sync is on, so opening it makes a trigger on
    /// every synced table, Plan's among them.
    fn taken_by_another_build(version: i64) -> TempDir {
        let dir = TempDir::new("td-plan");
        {
            let db = Db::open(&dir).unwrap();
            db.sync_enable().unwrap();
        }
        // Straight to the file, as the other build left it (Da Vinci's SCHEMA_V15).
        let conn = rusqlite::Connection::open(dir.join("thoughtdesk.db")).unwrap();
        conn.execute_batch(&format!(
            "DROP TABLE plan_cards; DROP TABLE plan_columns; DROP TABLE plan_boards;
             CREATE TABLE blueprints (
               id         TEXT PRIMARY KEY,
               title      TEXT NOT NULL,
               data       TEXT NOT NULL,
               created_at INTEGER NOT NULL,
               updated_at INTEGER NOT NULL
             );
             INSERT INTO blueprints VALUES ('bp', 'Kept', '{{}}', 1, 1);
             PRAGMA user_version = {version};"
        ))
        .unwrap();
        dir
    }

    #[test]
    fn a_version_15_from_another_build_gains_the_tables() {
        let dir = taken_by_another_build(15);
        let db = Db::open(&dir).expect("opens (it used to fail making the sync triggers: no such table: main.plan_boards)");
        let version: i64 = db.conn().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(version, 15);
        assert_eq!(plan_tables(&db), vec!["plan_boards", "plan_cards", "plan_columns"]);
        let data = db.plan_load().unwrap();
        assert_eq!(data.boards.iter().map(|b| b.id.as_str()).collect::<Vec<_>>(), vec![DEFAULT_BOARD]);
        assert_eq!(data.columns.len(), 4);
        // Usable, and noticed by sync like any card.
        db.plan_save(cards(vec![card(A, "plan-col-todo", "a0", "First")])).unwrap();
        assert_eq!(db.plan_load().unwrap().cards.len(), 1);
        let noticed: bool = db
            .conn()
            .query_row("SELECT EXISTS (SELECT 1 FROM sync_changed WHERE entity = 'plan_card' AND id = ?1)", [A], |r| r.get(0))
            .unwrap();
        assert!(noticed);
        // The other build's table is left as it was.
        let title: String = db.conn().query_row("SELECT title FROM blueprints WHERE id = 'bp'", [], |r| r.get(0)).unwrap();
        assert_eq!(title, "Kept");
        drop(db);
        // And it opens again, the same.
        let db = Db::open(&dir).unwrap();
        assert_eq!(db.plan_load().unwrap().cards.len(), 1);
    }

    #[test]
    fn a_later_version_without_the_tables_gains_them_and_keeps_its_number() {
        let dir = taken_by_another_build(16);
        let db = Db::open(&dir).unwrap();
        let version: i64 = db.conn().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap();
        assert_eq!(version, 16, "never set back");
        assert_eq!(plan_tables(&db), vec!["plan_boards", "plan_cards", "plan_columns"]);
        assert_eq!(db.plan_load().unwrap().boards.len(), 1);
    }

    #[test]
    fn the_first_board_is_made_once() {
        let db = temp_db();
        let first = db.plan_load().unwrap();
        assert_eq!(first.boards.iter().map(|b| b.id.as_str()).collect::<Vec<_>>(), vec![DEFAULT_BOARD]);
        let kinds: Vec<_> = first.columns.iter().map(|c| (c.id.as_str(), c.kind.as_str())).collect();
        assert_eq!(
            kinds,
            vec![("plan-col-todo", "todo"), ("plan-col-doing", "doing"), ("plan-col-review", "doing"), ("plan-col-done", "done")]
        );
        assert!(first.boards[0].name.is_empty() && first.columns.iter().all(|c| c.name.is_empty()));
        assert_eq!(first.boards[0].created_at, 0, "older than anything a person does");
        let again = db.plan_load().unwrap();
        assert_eq!(again.boards, first.boards);
        assert_eq!(again.columns, first.columns);
    }

    #[test]
    fn the_last_board_comes_back() {
        let db = temp_db();
        db.plan_load().unwrap();
        db.plan_save(PlanChanges {
            boards: vec![BoardPatch { id: A.into(), name: Some("Thesis".into()), sort_key: Some("a1".into()), ..Default::default() }],
            ..Default::default()
        })
        .unwrap();
        db.plan_save(PlanChanges {
            boards: vec![
                BoardPatch { id: DEFAULT_BOARD.into(), deleted: Some(true), ..Default::default() },
                BoardPatch { id: A.into(), deleted: Some(true), ..Default::default() },
            ],
            ..Default::default()
        })
        .unwrap();
        let data = db.plan_load().unwrap();
        assert_eq!(data.boards.len(), 1, "one comes back, and no new one is made");
        let total: i64 = db.conn().query_row("SELECT count(*) FROM plan_boards", [], |r| r.get(0)).unwrap();
        assert_eq!(total, 2);
    }

    #[test]
    fn saves_cards_and_numbers_them() {
        let db = temp_db();
        db.plan_load().unwrap();
        db.plan_save(cards(vec![card(A, "plan-col-todo", "a0", "  Read chapter 4  "), card(B, "plan-col-todo", "a1", "Lab")]))
            .unwrap();
        let data = db.plan_load().unwrap();
        let got: Vec<_> = data.cards.iter().map(|c| (c.title.as_str(), c.number)).collect();
        assert_eq!(got, vec![("Read chapter 4", 1), ("Lab", 2)]);
        assert_eq!(data.boards[0].next_number, 3);
        // A deleted card's number isn't given again.
        db.plan_save(cards(vec![CardPatch { id: B.into(), deleted: Some(true), ..Default::default() }])).unwrap();
        db.plan_save(cards(vec![card(C, "plan-col-done", "a2", "Quiz")])).unwrap();
        let data = db.plan_load().unwrap();
        assert_eq!(data.cards.iter().map(|c| c.number).collect::<Vec<_>>(), vec![1, 3]);
        // The app may say which number it showed.
        db.plan_save(cards(vec![CardPatch { number: Some(9), ..card("x-1", "plan-col-todo", "a3", "Nine") }])).unwrap();
        assert_eq!(db.plan_load().unwrap().cards.iter().find(|c| c.id == "x-1").unwrap().number, 9);
    }

    #[test]
    fn updates_only_what_a_patch_says() {
        let db = temp_db();
        db.plan_load().unwrap();
        let course = db.create_course("Biology", "green").unwrap();
        db.plan_save(cards(vec![CardPatch {
            notes: Some("notes".into()),
            course_id: Some(Some(course.id.clone())),
            due_date: Some(Some("2026-12-14".into())),
            priority: Some(7),
            points: Some(Some(3)),
            estimate_min: Some(Some(90)),
            checklist: Some(vec![
                ChecklistItem { id: "i1".into(), text: " Outline ".into(), done: true },
                ChecklistItem { id: "i2".into(), text: "Draft".into(), done: false },
            ]),
            ..card(A, "plan-col-todo", "a0", "Essay")
        }]))
        .unwrap();
        db.plan_save(cards(vec![CardPatch {
            id: A.into(),
            column_id: Some(Some("plan-col-doing".into())),
            sort_key: Some("a5".into()),
            points: Some(None),
            ..Default::default()
        }]))
        .unwrap();
        let c = db.plan_load().unwrap().cards.remove(0);
        assert_eq!(c.title, "Essay");
        assert_eq!(c.notes, "notes");
        assert_eq!(c.course_id.as_deref(), Some(course.id.as_str()));
        assert_eq!(c.due_date.as_deref(), Some("2026-12-14"));
        assert_eq!(c.priority, 3, "clamped");
        assert_eq!(c.points, None, "cleared");
        assert_eq!(c.estimate_min, Some(90));
        assert_eq!(c.column_id.as_deref(), Some("plan-col-doing"));
        assert_eq!(c.sort_key, "a5");
        assert_eq!(c.checklist.iter().map(|i| (i.text.as_str(), i.done)).collect::<Vec<_>>(), vec![("Outline", true), ("Draft", false)]);
        // Deleting the course leaves the card without one.
        db.delete_course(&course.id).unwrap();
        assert_eq!(db.plan_load().unwrap().cards[0].course_id, None);
    }

    #[test]
    fn refuses_what_it_cant_keep() {
        let db = temp_db();
        db.plan_load().unwrap();
        let bad = [
            CardPatch { id: "../x".into(), ..card("", "plan-col-todo", "a0", "t") },
            CardPatch { sort_key: Some("a 0".into()), ..card(A, "plan-col-todo", "a0", "t") },
            CardPatch { sort_key: None, ..card(A, "plan-col-todo", "a0", "t") },
            CardPatch { board_id: Some("nope".into()), ..card(A, "plan-col-todo", "a0", "t") },
            CardPatch { due_date: Some(Some("12/14/2026".into())), ..card(A, "plan-col-todo", "a0", "t") },
            CardPatch {
                checklist: Some((0..201).map(|i| ChecklistItem { id: format!("i{i}"), text: String::new(), done: false }).collect()),
                ..card(A, "plan-col-todo", "a0", "t")
            },
        ];
        for patch in bad {
            let what = format!("{patch:?}");
            assert!(db.plan_save(cards(vec![patch])).is_err(), "{what}");
        }
        assert!(db.plan_load().unwrap().cards.is_empty(), "nothing half-saved");
        let wrong_kind = PlanChanges {
            columns: vec![ColumnPatch { id: "plan-col-todo".into(), kind: Some("later".into()), ..Default::default() }],
            ..Default::default()
        };
        assert!(db.plan_save(wrong_kind).is_err());
        let long = "x".repeat(300);
        db.plan_save(PlanChanges {
            columns: vec![ColumnPatch { id: "plan-col-todo".into(), name: Some(long), ..Default::default() }],
            ..Default::default()
        })
        .unwrap();
        assert_eq!(db.plan_load().unwrap().columns[0].name.chars().count(), MAX_NAME);
    }

    #[test]
    fn a_deleted_board_hides_its_columns_and_cards() {
        let db = temp_db();
        db.plan_load().unwrap();
        db.plan_save(PlanChanges {
            boards: vec![BoardPatch { id: A.into(), name: Some("Thesis".into()), sort_key: Some("a1".into()), ..Default::default() }],
            columns: vec![ColumnPatch {
                id: B.into(),
                board_id: Some(A.into()),
                name: Some("Ideas".into()),
                kind: Some("todo".into()),
                sort_key: Some("a0".into()),
                ..Default::default()
            }],
            cards: vec![CardPatch { board_id: Some(A.into()), ..card(C, B, "a0", "Find sources") }],
        })
        .unwrap();
        let data = db.plan_load().unwrap();
        assert_eq!((data.boards.len(), data.columns.len(), data.cards.len()), (2, 5, 1));
        db.plan_save(PlanChanges { boards: vec![BoardPatch { id: A.into(), deleted: Some(true), ..Default::default() }], ..Default::default() })
            .unwrap();
        let data = db.plan_load().unwrap();
        assert_eq!((data.boards.len(), data.columns.len(), data.cards.len()), (1, 4, 0));
        // Undo brings all of it back.
        db.plan_save(PlanChanges { boards: vec![BoardPatch { id: A.into(), deleted: Some(false), ..Default::default() }], ..Default::default() })
            .unwrap();
        let data = db.plan_load().unwrap();
        assert_eq!((data.boards.len(), data.columns.len(), data.cards.len()), (2, 5, 1));
    }

    fn dump(db: &Db) -> Vec<String> {
        let conn = db.conn();
        let mut out = Vec::new();
        for sql in [
            "SELECT json_array(id, name, sort_key, deleted) FROM plan_boards ORDER BY id",
            "SELECT json_array(id, board_id, name, kind, sort_key, collapsed, deleted) FROM plan_columns ORDER BY id",
            "SELECT json_array(id, board_id, column_id, sort_key, number, assignment_id, title, notes, course_id, page_id,
               due_date, priority, points, estimate_min, checklist, deleted) FROM plan_cards ORDER BY id",
        ] {
            let mut stmt = conn.prepare(sql).unwrap();
            let rows = stmt.query_map([], |r| r.get::<_, String>(0)).unwrap();
            out.extend(rows.map(|r| r.unwrap()));
        }
        out
    }

    #[test]
    fn two_computers_converge() {
        let a = replica("plan-a");
        let b = replica("plan-b");
        let mut m = mail();
        // Each makes the first board on its own; neither sends it.
        a.plan_load().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.plan_save(PlanChanges {
            boards: vec![BoardPatch { id: DEFAULT_BOARD.into(), name: Some("Thought Desk".into()), ..Default::default() }],
            cards: vec![card(A, "plan-col-todo", "a0", "From A")],
            ..Default::default()
        })
        .unwrap();
        // B makes its first board later than A's rename: the rename still wins.
        std::thread::sleep(std::time::Duration::from_millis(5));
        b.plan_load().unwrap();
        b.plan_save(cards(vec![card(B, "plan-col-doing", "a0", "From B")])).unwrap();
        m.move_records(&a, &b);
        m.move_records(&b, &a);
        m.move_records(&a, &b);
        assert_eq!(dump(&a), dump(&b));
        let data = b.plan_load().unwrap();
        assert_eq!(data.boards[0].name, "Thought Desk");
        assert_eq!(data.cards.len(), 2);

        // Both move the same card; the later move wins everywhere.
        a.plan_save(cards(vec![CardPatch {
            id: A.into(),
            column_id: Some(Some("plan-col-doing".into())),
            sort_key: Some("a1".into()),
            ..Default::default()
        }]))
        .unwrap();
        std::thread::sleep(std::time::Duration::from_millis(5));
        b.plan_save(cards(vec![CardPatch {
            id: A.into(),
            column_id: Some(Some("plan-col-done".into())),
            sort_key: Some("a0".into()),
            ..Default::default()
        }]))
        .unwrap();
        // A renames a column while B deletes it.
        a.plan_save(PlanChanges {
            columns: vec![ColumnPatch { id: "plan-col-review".into(), name: Some("Check".into()), ..Default::default() }],
            ..Default::default()
        })
        .unwrap();
        b.plan_save(PlanChanges {
            columns: vec![ColumnPatch { id: "plan-col-review".into(), deleted: Some(true), ..Default::default() }],
            ..Default::default()
        })
        .unwrap();
        m.move_records(&a, &b);
        m.move_records(&b, &a);
        m.move_records(&a, &b);
        assert_eq!(dump(&a), dump(&b));
        let data = a.plan_load().unwrap();
        let moved = data.cards.iter().find(|c| c.id == A).unwrap();
        assert_eq!(moved.column_id.as_deref(), Some("plan-col-done"));
        assert!(data.columns.iter().all(|c| c.id != "plan-col-review"), "the delete and the rename both hold");
        let renamed: String =
            a.conn().query_row("SELECT name FROM plan_columns WHERE id = 'plan-col-review'", [], |r| r.get(0)).unwrap();
        assert_eq!(renamed, "Check");
    }

    #[test]
    fn a_card_whose_course_is_gone_elsewhere_loses_it() {
        let a = replica("plan-course-a");
        let b = replica("plan-course-b");
        let mut m = mail();
        a.plan_load().unwrap();
        b.plan_load().unwrap();
        let course = a.create_course("History", "red").unwrap();
        m.move_records(&a, &b);
        b.delete_course(&course.id).unwrap();
        a.plan_save(cards(vec![CardPatch { course_id: Some(Some(course.id.clone())), ..card(A, "plan-col-todo", "a0", "Essay") }]))
            .unwrap();
        m.move_records(&b, &a);
        m.move_records(&a, &b);
        m.move_records(&b, &a);
        assert_eq!(dump(&a), dump(&b));
        let bad: i64 = b.conn().query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get(0)).unwrap();
        assert_eq!(bad, 0);
        assert_eq!(b.plan_load().unwrap().cards[0].course_id, None);
    }

    #[test]
    fn a_copy_that_syncs_first_still_has_the_first_board() {
        let a = replica("plan-first-a");
        let b = replica("plan-first-b");
        let mut m = mail();
        a.plan_load().unwrap();
        a.plan_save(PlanChanges {
            boards: vec![BoardPatch { id: C.into(), name: Some("Thesis".into()), sort_key: Some("a1".into()), ..Default::default() }],
            cards: vec![card(A, "plan-col-todo", "a0", "On the first board")],
            ..Default::default()
        })
        .unwrap();
        // B hears of the second board and the card before it ever opens Plan.
        m.move_records(&a, &b);
        let data = b.plan_load().unwrap();
        assert_eq!(data.boards.iter().map(|x| x.id.as_str()).collect::<Vec<_>>(), vec![DEFAULT_BOARD, C]);
        assert_eq!(data.columns.len(), 4);
        assert_eq!(data.cards[0].column_id.as_deref(), Some("plan-col-todo"));
        m.move_records(&b, &a);
        assert_eq!(dump(&a), dump(&b));
        assert!(b.sync_idle().unwrap(), "the first board isn't sent: every copy has it");
    }

    #[test]
    fn turning_sync_on_later_sends_the_first_board_as_old() {
        let a = temp_db();
        a.plan_load().unwrap();
        a.sync_enable().unwrap();
        let b = replica("plan-late-b");
        b.plan_load().unwrap();
        b.plan_save(PlanChanges {
            boards: vec![BoardPatch { id: DEFAULT_BOARD.into(), name: Some("Mine".into()), ..Default::default() }],
            ..Default::default()
        })
        .unwrap();
        let mut m = mail();
        m.move_records(&b, &a);
        m.move_records(&a, &b);
        assert_eq!(dump(&a), dump(&b));
        assert_eq!(a.plan_load().unwrap().boards[0].name, "Mine");
    }
}
