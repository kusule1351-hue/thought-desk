//! Importing notes from what the person chose: a folder (an Obsidian vault,
//! a folder of Markdown, an unzipped Notion export) or a Notion export still
//! in its `.zip`. The UI asks what the folder holds, reads its Markdown files,
//! and has the pictures and files they use copied into the library. The paths
//! come from the UI, so each one is checked to stay inside that folder, and a
//! link that leads out of it is not followed.
//!
//! A zip is unpacked into a folder of its own under the system's temporary
//! folder first, and read from there like any other folder. Unpacking trusts
//! nothing in the archive: every name is checked to stay inside that folder
//! (no `..`, no drive or root, no links), and the files, their sizes and how
//! deep they go are capped as a folder's are. Notion splits a big export into
//! zips inside the zip: those (the ones at its top, or one that is all it
//! holds) are unpacked too, once, and a zip inside them is only a file. The
//! unpacked folder goes when the import ends, is stopped, or fails.

use crate::db::{Error, Result};
use serde::Serialize;
use std::fs::{File, OpenOptions};
use std::io::{Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

/// More files than this isn't a folder of notes (a whole disk, a code project).
const MAX_FILES: usize = 50_000;
/// Folders inside folders, this deep at most.
const MAX_DEPTH: usize = 24;
/// A note longer than this is left out; the UI says which were.
const MAX_NOTE_BYTES: u64 = 2 << 20;
/// A file in an export larger than this stays in the zip: the library takes
/// nothing larger from an import (`MAX_FILE_BYTES` in import/run.ts).
const MAX_ENTRY_BYTES: u64 = 250 << 20;
/// All an export may unpack to.
const MAX_TOTAL_BYTES: u64 = 8 << 30;
/// Where exports are unpacked, under the system's temporary folder.
const TEMP_DIR: &str = "thoughtdesk-import";
/// An unpacked export left behind this long ago (the app was closed mid-import) is cleared away.
const STALE: Duration = Duration::from_secs(12 * 60 * 60);

#[derive(Default)]
struct State {
    /// The folder the import under way reads from, as the disk names it.
    root: Option<PathBuf>,
    /// The folder a zip was unpacked into, removed when the import ends.
    temp: Option<PathBuf>,
}

#[derive(Default)]
pub struct Import {
    state: Mutex<State>,
    /// Set by `end`: an export being unpacked stops at its next file.
    stop: AtomicBool,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ImportFile {
    /// Where it is, from the folder, with `/` between names ("Biology/Cells.md").
    pub path: String,
    pub size: u64,
}

/// Something in a zip that was not unpacked, and why: `unsafe` (its name
/// leads out of the folder, or it is a link), `tooLarge`, `tooDeep`, or
/// `unreadable` (damaged, or locked with a password).
#[derive(Serialize, Debug, PartialEq, Clone)]
pub struct ImportSkip {
    pub path: String,
    pub reason: &'static str,
}

#[derive(Serialize, Debug)]
pub struct ImportFolder {
    /// The folder's own name ("My vault"), or the zip's without `.zip`.
    pub name: String,
    pub files: Vec<ImportFile>,
    /// The folder is an Obsidian vault (it has the `.obsidian` folder that app keeps).
    pub obsidian: bool,
    /// What a zip held that was left in it.
    pub skipped: Vec<ImportSkip>,
}

/// The caps on what an export may unpack to (smaller in the tests).
struct Limits {
    files: usize,
    entry: u64,
    total: u64,
    depth: usize,
}

const LIMITS: Limits = Limits { files: MAX_FILES, entry: MAX_ENTRY_BYTES, total: MAX_TOTAL_BYTES, depth: MAX_DEPTH };

/// Folders and files that hold an app's own things, not notes.
fn skipped(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules" || name == "__MACOSX"
}

fn lock(state: &Mutex<State>) -> std::sync::MutexGuard<'_, State> {
    state.lock().unwrap_or_else(|p| p.into_inner())
}

fn stopped() -> Error {
    Error("The import was stopped".into())
}

/// Every file in `root`, as paths from it. Hidden files and folders
/// (`.obsidian`, `.trash`, `.git`) are left out, and so are links to somewhere else.
fn list(root: &Path) -> Result<Vec<ImportFile>> {
    let mut files = Vec::new();
    let mut todo = vec![(root.to_path_buf(), String::new(), 0usize)];
    while let Some((dir, prefix, depth)) = todo.pop() {
        // A folder that can't be read (no permission) is passed over, like a hidden one.
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if kind.is_symlink() || skipped(name) || name.contains(['/', '\\']) {
                continue;
            }
            let path = if prefix.is_empty() { name.to_string() } else { format!("{prefix}/{name}") };
            if kind.is_dir() {
                if depth < MAX_DEPTH {
                    todo.push((entry.path(), path, depth + 1));
                }
            } else if kind.is_file() {
                if files.len() >= MAX_FILES {
                    return Err(Error("That folder holds too many files to be a folder of notes".into()));
                }
                files.push(ImportFile { path, size: entry.metadata().map(|m| m.len()).unwrap_or(0) });
            }
        }
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

/// Why a name in a zip isn't unpacked (`None` from [`entry_path`] for one left out quietly).
enum Refused {
    /// A hidden file, or another app's (`.DS_Store`, `__MACOSX`): left out without a word, as in a folder.
    Quiet,
    Unsafe,
    TooDeep,
}

/// A name from a zip as a path inside the folder it is unpacked into, or why not.
/// Only plain names are taken: no root, drive, `.` or `..`. Characters a disk
/// can't hold in a name are replaced, so a file isn't lost over one.
fn entry_path(raw: &str, depth: usize) -> std::result::Result<PathBuf, Refused> {
    let raw = raw.replace('\\', "/");
    // From the root, or from a drive ("C:/", "C:name"): an absolute path, whatever system wrote it.
    let drive = raw.as_bytes().get(1) == Some(&b':') && raw.as_bytes()[0].is_ascii_alphabetic();
    if raw.starts_with('/') || drive || raw.contains('\0') {
        return Err(Refused::Unsafe);
    }
    let mut out = PathBuf::new();
    let mut count = 0;
    for part in raw.split('/').filter(|p| !p.is_empty()) {
        if part == "." || part == ".." {
            return Err(Refused::Unsafe);
        }
        if skipped(part) {
            return Err(Refused::Quiet);
        }
        let clean = plain_name(part);
        if clean.is_empty() {
            return Err(Refused::Unsafe);
        }
        out.push(clean);
        count += 1;
    }
    if count == 0 {
        return Err(Refused::Quiet);
    }
    if count > depth + 1 {
        return Err(Refused::TooDeep);
    }
    // Belt and braces: what was built is only names, all the way down.
    if !out.components().all(|c| matches!(c, std::path::Component::Normal(_))) {
        return Err(Refused::Unsafe);
    }
    Ok(out)
}

/// A name as a disk can hold it: `:` (a drive, or a hidden stream on Windows)
/// and, on Windows, the other characters it refuses become `_`, and its
/// device names (`CON`, `NUL`…) and trailing dots and spaces are avoided.
fn plain_name(part: &str) -> String {
    let bad = |c: char| c == ':' || c.is_control() || (cfg!(windows) && matches!(c, '<' | '>' | '"' | '|' | '?' | '*'));
    let mut name: String = part.chars().map(|c| if bad(c) { '_' } else { c }).collect();
    if cfg!(windows) {
        name = name.trim_end_matches(['.', ' ']).to_string();
        let stem = name.split('.').next().unwrap_or_default().to_ascii_uppercase();
        let device = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.as_bytes()[3].is_ascii_digit());
        if device {
            name.insert(0, '_');
        }
    }
    name
}

/// A new file at `path`, or beside it as "name (2).ext" when that name is
/// taken (two names in a zip that differ only by case, on a disk that
/// doesn't tell them apart): nothing unpacked is ever written over.
fn create_new(path: &Path) -> std::io::Result<(File, PathBuf)> {
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
    let ext = path.extension().and_then(|s| s.to_str()).map(|e| format!(".{e}")).unwrap_or_default();
    for n in 1..1000 {
        let candidate = if n == 1 { path.to_path_buf() } else { path.with_file_name(format!("{stem} ({n}){ext}")) };
        match OpenOptions::new().write(true).create_new(true).open(&candidate) {
            Ok(file) => return Ok((file, candidate)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "too many files of that name"))
}

fn is_zip(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("zip"))
}

/// `a/b` with `/` whatever the system's own separator.
fn slashed(path: &Path) -> String {
    path.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")
}

/// What has been unpacked so far, across the zip and the zips inside it.
#[derive(Default)]
struct Budget {
    files: usize,
    bytes: u64,
}

/// Unpacked exports left behind by an app that was closed mid-import.
fn sweep(temps: &Path, stale: Duration) {
    let Ok(entries) = std::fs::read_dir(temps) else { return };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|at| SystemTime::now().duration_since(at).ok())
            .is_some_and(|age| age > stale);
        if old && entry.file_type().is_ok_and(|k| k.is_dir()) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

impl Import {
    /// Lists every file in `dir` and sends the next reads there.
    pub fn begin(&self, dir: &Path) -> Result<ImportFolder> {
        self.end();
        let root = std::fs::canonicalize(dir).map_err(|_| Error("That folder can't be opened".into()))?;
        if !root.is_dir() {
            return Err(Error("That isn't a folder".into()));
        }
        let files = list(&root)?;
        let name = root.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
        let obsidian = root.join(".obsidian").is_dir();
        lock(&self.state).root = Some(root);
        Ok(ImportFolder { name, files, obsidian, skipped: Vec::new() })
    }

    /// Unpacks the zip at `zip` (a Notion export) and lists what it held, as
    /// `begin` does for a folder.
    pub fn begin_zip(&self, zip: &Path) -> Result<ImportFolder> {
        self.begin_zip_with(zip, &LIMITS, &std::env::temp_dir().join(TEMP_DIR))
    }

    fn begin_zip_with(&self, zip: &Path, limits: &Limits, temps: &Path) -> Result<ImportFolder> {
        self.end();
        self.stop.store(false, Ordering::SeqCst);
        sweep(temps, STALE);
        std::fs::create_dir_all(temps)?;
        let temp = temps.join(uuid::Uuid::new_v4().simple().to_string());
        std::fs::create_dir(&temp)?;
        lock(&self.state).temp = Some(temp.clone());

        let unpacked = self.unpack(zip, &temp, limits).and_then(|skipped| {
            let root = std::fs::canonicalize(&temp)?;
            Ok((list(&root)?, root, skipped))
        });
        let mut state = lock(&self.state);
        // Ended while it was unpacking (the sheet was closed): nothing is kept.
        let ended = state.temp.as_deref() != Some(temp.as_path()) || self.stop.load(Ordering::SeqCst);
        match unpacked {
            Ok((files, root, skipped)) if !ended => {
                state.root = Some(root);
                let name = zip.file_stem().and_then(|n| n.to_str()).unwrap_or_default().to_string();
                Ok(ImportFolder { name, files, obsidian: false, skipped })
            }
            other => {
                if state.temp.as_deref() == Some(temp.as_path()) {
                    state.temp = None;
                }
                drop(state);
                let _ = std::fs::remove_dir_all(&temp);
                match other {
                    Err(e) if !ended => Err(e),
                    _ => Err(stopped()),
                }
            }
        }
    }

    /// The zip, then the zips that are part of it: the ones at its top, or the
    /// one it only holds. Those are opened once; a zip inside them stays a file.
    fn unpack(&self, zip: &Path, into: &Path, limits: &Limits) -> Result<Vec<ImportSkip>> {
        let file = File::open(zip).map_err(|_| Error("That file can't be opened".into()))?;
        let mut budget = Budget::default();
        let mut skips = Vec::new();
        let top = self
            .extract(file, into, limits, &mut budget, &mut skips)?
            .ok_or_else(|| Error("That file isn't a zip archive that can be opened".into()))?;
        let inner: Vec<PathBuf> = if top.len() == 1 && is_zip(&top[0]) {
            top
        } else {
            top.into_iter().filter(|p| p.components().count() == 1 && is_zip(p)).collect()
        };
        for rel in inner {
            let path = into.join(&rel);
            let opened = File::open(&path)?;
            match self.extract(opened, into, limits, &mut budget, &mut skips)? {
                Some(_) => {
                    let _ = std::fs::remove_file(&path);
                }
                // Not a zip that opens (damaged, or not a zip at all): it stays a file, said once.
                None => skips.push(ImportSkip { path: slashed(&rel), reason: "unreadable" }),
            }
        }
        Ok(skips)
    }

    /// Writes what one zip holds into `into`. `None` when it isn't a zip that
    /// opens; an error only for what ends the whole import (stopped, too much).
    fn extract<R: Read + Seek>(&self, reader: R, into: &Path, limits: &Limits, budget: &mut Budget, skips: &mut Vec<ImportSkip>) -> Result<Option<Vec<PathBuf>>> {
        let Ok(mut archive) = zip::ZipArchive::new(reader) else { return Ok(None) };
        let too_many = || Error("That export holds too many files to import at once".into());
        let too_much = || Error("That export is too large to import at once".into());
        let mut written = Vec::new();
        for i in 0..archive.len() {
            if self.stop.load(Ordering::SeqCst) {
                return Err(stopped());
            }
            let raw = archive.name_for_index(i).unwrap_or_default().replace('\\', "/");
            let mut skip = |reason| skips.push(ImportSkip { path: raw.trim_end_matches('/').to_string(), reason });
            let rel = match entry_path(&raw, limits.depth) {
                Ok(rel) => rel,
                Err(Refused::Quiet) => continue,
                Err(Refused::Unsafe) => {
                    skip("unsafe");
                    continue;
                }
                Err(Refused::TooDeep) => {
                    skip("tooDeep");
                    continue;
                }
            };
            // Locked with a password, or a kind of compression this can't read.
            let Ok(mut entry) = archive.by_index(i) else {
                skip("unreadable");
                continue;
            };
            let target = into.join(&rel);
            debug_assert!(target.starts_with(into));
            if entry.is_dir() {
                if std::fs::create_dir_all(&target).is_err() {
                    skip("unreadable");
                }
                continue;
            }
            if entry.is_symlink() {
                skip("unsafe");
                continue;
            }
            if entry.encrypted() {
                skip("unreadable");
                continue;
            }
            if entry.size() > limits.entry {
                skip("tooLarge");
                continue;
            }
            budget.files += 1;
            if budget.files > limits.files {
                return Err(too_many());
            }
            if budget.bytes.saturating_add(entry.size()) > limits.total {
                return Err(too_much());
            }
            let made = target.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|_| create_new(&target));
            let Ok((mut out, at)) = made else {
                skip("unreadable");
                continue;
            };
            // The size a zip states is only a claim: no more than the cap is ever read.
            let copied = std::io::copy(&mut (&mut entry).take(limits.entry + 1), &mut out);
            drop(out);
            match copied {
                Ok(n) if n <= limits.entry => {
                    budget.bytes += n;
                    if budget.bytes > limits.total {
                        let _ = std::fs::remove_file(&at);
                        return Err(too_much());
                    }
                    written.push(at.strip_prefix(into).map(Path::to_path_buf).unwrap_or(rel));
                }
                Ok(_) => {
                    let _ = std::fs::remove_file(&at);
                    skip("tooLarge");
                }
                Err(_) => {
                    let _ = std::fs::remove_file(&at);
                    skip("unreadable");
                }
            }
        }
        Ok(Some(written))
    }

    /// Ends the import under way: an export being unpacked stops, and the
    /// folder it was unpacked into is removed. Nothing to end is fine.
    pub fn end(&self) {
        self.stop.store(true, Ordering::SeqCst);
        let temp = {
            let mut state = lock(&self.state);
            state.root = None;
            state.temp.take()
        };
        if let Some(temp) = temp {
            let _ = std::fs::remove_dir_all(temp);
        }
    }

    fn dir(&self) -> Result<PathBuf> {
        lock(&self.state).root.clone().ok_or_else(|| Error("No import under way".into()))
    }

    /// A file of the folder by its listed path: plain names only (no drive,
    /// root, `.` or `..`), and, once links are followed, still inside it.
    pub fn file(&self, path: &str) -> Result<PathBuf> {
        let root = self.dir()?;
        let refused = || Error(format!("Can't import \"{path}\""));
        let mut full = root.clone();
        for part in path.split('/') {
            let plain = !part.is_empty() && part != "." && part != ".." && !part.contains('\\') && !(cfg!(windows) && part.contains(':'));
            if !plain {
                return Err(refused());
            }
            full.push(part);
        }
        let real = std::fs::canonicalize(&full).map_err(|_| refused())?;
        if !real.starts_with(&root) || !real.is_file() {
            return Err(refused());
        }
        Ok(real)
    }

    /// The text of each file, in order. One that can't be read, or is too
    /// long to be a note, comes back as nothing instead of failing the rest.
    pub fn read(&self, paths: &[String]) -> Result<Vec<Option<String>>> {
        self.dir()?;
        Ok(paths.iter().map(|path| self.text(path)).collect())
    }

    fn text(&self, path: &str) -> Option<String> {
        let file = self.file(path).ok()?;
        if std::fs::metadata(&file).ok()?.len() > MAX_NOTE_BYTES {
            return None;
        }
        let bytes = std::fs::read(&file).ok()?;
        // Notes saved by Windows tools start with a mark that isn't part of the text.
        let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
        Some(String::from_utf8_lossy(bytes).into_owned())
    }
}

impl Drop for Import {
    fn drop(&mut self) {
        self.end();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn folder() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("td-import-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(dir.join("vault").join("Biology")).unwrap();
        std::fs::create_dir_all(dir.join("vault").join(".obsidian")).unwrap();
        std::fs::write(dir.join("vault").join("Home.md"), "\u{feff}# Home\n[[Cells]]").unwrap();
        std::fs::write(dir.join("vault").join("Biology").join("Cells.md"), "A cell.").unwrap();
        std::fs::write(dir.join("vault").join("Biology").join("cell.png"), b"png").unwrap();
        std::fs::write(dir.join("vault").join(".obsidian").join("app.json"), "{}").unwrap();
        std::fs::write(dir.join("secret.txt"), "outside").unwrap();
        dir
    }

    /// A zip of `entries` (name, bytes), written as given: names a real tool would refuse too.
    fn zip_bytes(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut out = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, bytes) in entries {
            if name.ends_with('/') {
                out.add_directory(*name, options).unwrap();
            } else {
                out.start_file(*name, options).unwrap();
                out.write_all(bytes).unwrap();
            }
        }
        out.finish().unwrap().into_inner()
    }

    fn write_zip(dir: &Path, name: &str, entries: &[(&str, &[u8])]) -> PathBuf {
        let path = dir.join(name);
        std::fs::write(&path, zip_bytes(entries)).unwrap();
        path
    }

    fn paths(found: &ImportFolder) -> Vec<&str> {
        found.files.iter().map(|f| f.path.as_str()).collect()
    }

    /// Nothing is left where exports are unpacked.
    fn empty(temps: &Path) -> bool {
        std::fs::read_dir(temps).map(|d| d.count() == 0).unwrap_or(true)
    }

    #[test]
    fn lists_what_a_folder_holds_without_hidden_things() {
        let dir = folder();
        let import = Import::default();
        assert!(import.read(&["Home.md".into()]).is_err(), "nothing to read before begin");
        let found = import.begin(&dir.join("vault")).unwrap();
        assert_eq!(found.name, "vault");
        assert!(found.obsidian, "a vault keeps its settings in .obsidian");
        assert_eq!(paths(&found), ["Biology/Cells.md", "Biology/cell.png", "Home.md"]);
        assert_eq!(found.files[1].size, 3);
        assert!(!import.begin(&dir.join("vault").join("Biology")).unwrap().obsidian);
        assert!(import.begin(&dir.join("vault").join("Home.md")).is_err(), "a file is not a folder");
        assert!(import.begin(&dir.join("nowhere")).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_notes_and_stays_inside_the_folder() {
        let dir = folder();
        let import = Import::default();
        import.begin(&dir.join("vault")).unwrap();
        let texts = import
            .read(&["Home.md".into(), "Biology/Cells.md".into(), "Gone.md".into(), "../secret.txt".into()])
            .unwrap();
        assert_eq!(texts[0].as_deref(), Some("# Home\n[[Cells]]"), "the mark Windows tools put first is dropped");
        assert_eq!(texts[1].as_deref(), Some("A cell."));
        assert_eq!(texts[2], None);
        assert_eq!(texts[3], None);
        assert!(import.file("Biology/cell.png").unwrap().ends_with(Path::new("Biology").join("cell.png")));
        for bad in ["", "../secret.txt", "Biology/../../secret.txt", "/secret.txt", "Biology//cell.png", "Biology\\cell.png", "./Home.md", "Biology"] {
            assert!(import.file(bad).is_err(), "{bad} should be refused");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_long_file_is_not_read_as_a_note() {
        let dir = folder();
        std::fs::write(dir.join("vault").join("Huge.md"), vec![b'a'; MAX_NOTE_BYTES as usize + 1]).unwrap();
        let import = Import::default();
        import.begin(&dir.join("vault")).unwrap();
        assert_eq!(import.read(&["Huge.md".into()]).unwrap(), [None]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_folder_is_not_followed() {
        let dir = folder();
        std::os::unix::fs::symlink(dir.join("secret.txt"), dir.join("vault").join("leak.md")).unwrap();
        std::os::unix::fs::symlink(&dir, dir.join("vault").join("up")).unwrap();
        let import = Import::default();
        let found = import.begin(&dir.join("vault")).unwrap();
        assert!(found.files.iter().all(|f| f.path != "leak.md" && !f.path.starts_with("up/")));
        assert!(import.file("leak.md").is_err());
        assert_eq!(import.read(&["leak.md".into(), "up/secret.txt".into()]).unwrap(), [None, None]);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_notion_zip_is_unpacked_read_and_cleared_away() {
        let dir = folder();
        let temps = dir.join("temps");
        let zip = write_zip(
            &dir,
            "Export-1a2b.zip",
            &[
                ("Lecture Notes 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d.md", b"# Lecture Notes\n![](Lecture%20Notes%201a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/cell.png)"),
                ("Lecture Notes 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/", b""),
                ("Lecture Notes 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/cell.png", b"png"),
                ("Tasks 0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f.csv", b"Name,Status\nRead,Done\n"),
                (".DS_Store", b"mac"),
                ("__MACOSX/._cell.png", b"mac"),
            ],
        );
        let import = Import::default();
        let found = import.begin_zip_with(&zip, &LIMITS, &temps).unwrap();
        assert_eq!(found.name, "Export-1a2b");
        assert!(!found.obsidian);
        assert_eq!(
            paths(&found),
            [
                "Lecture Notes 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d.md",
                "Lecture Notes 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/cell.png",
                "Tasks 0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f.csv"
            ]
        );
        assert!(found.skipped.is_empty(), "hidden files are left out quietly: {:?}", found.skipped);
        let texts = import.read(&["Tasks 0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f.csv".into()]).unwrap();
        assert_eq!(texts[0].as_deref(), Some("Name,Status\nRead,Done\n"));
        let png = import.file("Lecture Notes 1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d/cell.png").unwrap();
        assert!(png.starts_with(std::fs::canonicalize(&temps).unwrap()));
        assert!(!empty(&temps));
        import.end();
        assert!(empty(&temps), "ending the import removes what was unpacked");
        assert!(import.read(&["Tasks 0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f0f.csv".into()]).is_err());
        assert!(zip.exists(), "the zip itself is left as it was");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn names_that_lead_out_of_the_folder_are_refused() {
        let dir = folder();
        let temps = dir.join("temps");
        let mut entries: Vec<(&str, &[u8])> = vec![
            ("../evil.md", b"up"),
            ("a/../../evil.md", b"up"),
            ("/abs.md", b"root"),
            ("C:/drive.md", b"drive"),
            ("C:drive2.md", b"drive"),
            ("a\\..\\..\\evil2.md", b"back"),
            ("ok/./x.md", b"dot"),
            ("Fine.md", b"fine"),
            ("Note: colon.md", b"colon"),
        ];
        let deep = format!("{}deep.md", "d/".repeat(MAX_DEPTH + 1));
        entries.push((&deep, b"deep"));
        let zip = write_zip(&dir, "Export.zip", &entries);
        let import = Import::default();
        let found = import.begin_zip_with(&zip, &LIMITS, &temps).unwrap();
        assert_eq!(paths(&found), ["Fine.md", "Note_ colon.md"]);
        let mut refused: Vec<_> = found.skipped.iter().map(|s| (s.path.as_str(), s.reason)).collect();
        refused.sort();
        let mut expected: Vec<(&str, &str)> = vec![
            ("../evil.md", "unsafe"),
            ("a/../../evil.md", "unsafe"),
            ("/abs.md", "unsafe"),
            ("C:/drive.md", "unsafe"),
            ("C:drive2.md", "unsafe"),
            ("a/../../evil2.md", "unsafe"),
            ("ok/./x.md", "unsafe"),
            (deep.as_str(), "tooDeep"),
        ];
        expected.sort();
        assert_eq!(refused, expected);
        assert!(!dir.join("evil.md").exists() && !dir.join("evil2.md").exists() && !temps.join("evil.md").exists());
        // Nothing anywhere under the unpacked folder came from outside it.
        let root = std::fs::canonicalize(&temps).unwrap();
        for f in &found.files {
            assert!(import.file(&f.path).unwrap().starts_with(&root));
        }
        import.end();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn plain_names_are_made_safe_for_the_disk() {
        assert!(matches!(entry_path("a/b.md", MAX_DEPTH), Ok(p) if p == Path::new("a").join("b.md")));
        assert!(matches!(entry_path("a//b.md", MAX_DEPTH), Ok(p) if p == Path::new("a").join("b.md")));
        assert!(matches!(entry_path("..", MAX_DEPTH), Err(Refused::Unsafe)));
        assert!(matches!(entry_path("", MAX_DEPTH), Err(Refused::Quiet)));
        assert!(matches!(entry_path("a/.git/config", MAX_DEPTH), Err(Refused::Quiet)));
        assert!(matches!(entry_path("x\0.md", MAX_DEPTH), Err(Refused::Unsafe)));
        assert_eq!(plain_name("Why: this"), "Why_ this");
        if cfg!(windows) {
            assert_eq!(plain_name("CON.md"), "_CON.md");
            assert_eq!(plain_name("com1"), "_com1");
            assert_eq!(plain_name("Ends with dot."), "Ends with dot");
            assert_eq!(plain_name("What?"), "What_");
            assert_eq!(plain_name("Console.md"), "Console.md");
        }
    }

    #[test]
    fn zips_inside_the_export_are_unpacked_once() {
        let dir = folder();
        let temps = dir.join("temps");
        let innermost = zip_bytes(&[("Never.md", b"not opened")]);
        let part1 = zip_bytes(&[("Workspace 11111111111111111111111111111111.md", b"# Workspace"), ("Workspace 11111111111111111111111111111111/Child 22222222222222222222222222222222.md", b"# Child")]);
        let part2 = zip_bytes(&[("Workspace 11111111111111111111111111111111/Other 33333333333333333333333333333333.md", b"# Other"), ("Workspace 11111111111111111111111111111111/kept.zip", &innermost)]);
        // Notion's large exports: parts at the top of the outer zip.
        let zip = write_zip(&dir, "Export-parts.zip", &[("Export-abc-Part-1.zip", &part1), ("Export-abc-Part-2.zip", &part2), ("broken.zip", b"not a zip")]);
        let import = Import::default();
        let found = import.begin_zip_with(&zip, &LIMITS, &temps).unwrap();
        assert_eq!(
            paths(&found),
            [
                "Workspace 11111111111111111111111111111111.md",
                "Workspace 11111111111111111111111111111111/Child 22222222222222222222222222222222.md",
                "Workspace 11111111111111111111111111111111/Other 33333333333333333333333333333333.md",
                "Workspace 11111111111111111111111111111111/kept.zip",
                "broken.zip"
            ],
            "the parts are opened and gone; a zip inside a part is only a file"
        );
        assert_eq!(found.skipped, [ImportSkip { path: "broken.zip".into(), reason: "unreadable" }]);

        // A zip that only holds another zip, in a folder.
        let lone = write_zip(&dir, "Wrapped.zip", &[("inside/Export-abc.zip", &part1)]);
        let found = import.begin_zip_with(&lone, &LIMITS, &temps).unwrap();
        assert_eq!(found.files.len(), 2);
        assert!(found.files.iter().all(|f| f.path.starts_with("Workspace ")));
        import.end();
        assert!(empty(&temps));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_export_past_the_caps_is_refused_and_leaves_nothing() {
        let dir = folder();
        let temps = dir.join("temps");
        let small = Limits { files: 3, entry: 10, total: 25, depth: 3 };
        let import = Import::default();

        let big = write_zip(&dir, "big.zip", &[("Big.md", &[b'a'; 11]), ("Small.md", b"small")]);
        let found = import.begin_zip_with(&big, &small, &temps).unwrap();
        assert_eq!(paths(&found), ["Small.md"]);
        assert_eq!(found.skipped, [ImportSkip { path: "Big.md".into(), reason: "tooLarge" }]);

        let many = write_zip(&dir, "many.zip", &[("1.md", b"1"), ("2.md", b"2"), ("3.md", b"3"), ("4.md", b"4")]);
        let err = import.begin_zip_with(&many, &small, &temps).unwrap_err();
        assert!(err.0.contains("too many files"), "{}", err.0);
        assert!(empty(&temps), "a refused export leaves nothing unpacked");

        let much = write_zip(&dir, "much.zip", &[("1.md", &[b'a'; 10]), ("2.md", &[b'b'; 10]), ("3.md", &[b'c'; 10])]);
        let err = import.begin_zip_with(&much, &small, &temps).unwrap_err();
        assert!(err.0.contains("too large"), "{}", err.0);
        assert!(empty(&temps));

        std::fs::write(dir.join("not.zip"), b"plain text").unwrap();
        assert!(import.begin_zip_with(&dir.join("not.zip"), &small, &temps).is_err());
        assert!(import.begin_zip_with(&dir.join("gone.zip"), &small, &temps).is_err());
        assert!(empty(&temps));
        assert!(import.read(&["Small.md".into()]).is_err(), "a failed start leaves no import under way");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn names_that_differ_only_by_case_are_both_kept() {
        let dir = folder();
        let temps = dir.join("temps");
        let zip = write_zip(&dir, "case.zip", &[("Notes.md", b"upper"), ("notes.md", b"lower")]);
        let import = Import::default();
        let found = import.begin_zip_with(&zip, &LIMITS, &temps).unwrap();
        assert_eq!(found.files.len(), 2, "{:?}", paths(&found));
        let texts = import.read(&found.files.iter().map(|f| f.path.clone()).collect::<Vec<_>>()).unwrap();
        let mut texts: Vec<_> = texts.into_iter().flatten().collect();
        texts.sort();
        assert_eq!(texts, ["lower", "upper"], "neither was written over the other");
        import.end();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_folder_after_a_zip_clears_the_zip_away_and_stale_exports_go() {
        let dir = folder();
        let temps = dir.join("temps");
        let zip = write_zip(&dir, "one.zip", &[("One.md", b"one")]);
        let import = Import::default();
        import.begin_zip_with(&zip, &LIMITS, &temps).unwrap();
        assert!(!empty(&temps));
        import.begin(&dir.join("vault")).unwrap();
        assert!(empty(&temps), "choosing something else ends the unpacked export");

        // One left by an app that closed mid-import: cleared once it is old enough, not before.
        let stale = temps.join("left-behind");
        std::fs::create_dir_all(stale.join("inside")).unwrap();
        sweep(&temps, STALE);
        assert!(stale.exists(), "a recent one may belong to an import under way");
        std::thread::sleep(Duration::from_millis(30));
        sweep(&temps, Duration::from_millis(10));
        assert!(!stale.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ending_while_unpacking_stops_and_clears_away() {
        let dir = folder();
        let temps = dir.join("temps");
        let entries: Vec<(String, Vec<u8>)> = (0..400).map(|i| (format!("n{i}.md"), vec![b'x'; 2000])).collect();
        let refs: Vec<(&str, &[u8])> = entries.iter().map(|(n, b)| (n.as_str(), b.as_slice())).collect();
        let zip = write_zip(&dir, "slow.zip", &refs);
        let import = std::sync::Arc::new(Import::default());
        let other = import.clone();
        let stopper = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(2));
            other.end();
        });
        let outcome = import.begin_zip_with(&zip, &LIMITS, &temps);
        stopper.join().unwrap();
        // Either it was done before the stop came, or it stopped: never a half-unpacked import left reading.
        match outcome {
            Ok(_) => import.end(),
            Err(e) => assert!(e.0.contains("stopped"), "{}", e.0),
        }
        assert!(empty(&temps));
        assert!(import.read(&["n0.md".into()]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
