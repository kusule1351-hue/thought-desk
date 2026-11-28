//! Importing notes from a folder the person chose (an Obsidian vault, or a
//! folder Thought Desk exported): the UI asks what the folder holds, reads
//! its Markdown files, and has the pictures and files they use copied into
//! the library. The paths come from the UI, so each one is checked to stay
//! inside that folder, and a link that leads out of it is not followed.

use crate::db::{Error, Result};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// More files than this isn't a folder of notes (a whole disk, a code project).
const MAX_FILES: usize = 50_000;
/// Folders inside folders, this deep at most.
const MAX_DEPTH: usize = 24;
/// A note longer than this is left out; the UI says how many were.
const MAX_NOTE_BYTES: u64 = 2 << 20;

/// The folder the import under way reads from, as the disk names it.
#[derive(Default)]
pub struct Import(Mutex<Option<PathBuf>>);

#[derive(Serialize, Debug, PartialEq)]
pub struct ImportFile {
    /// Where it is, from the folder, with `/` between names ("Biology/Cells.md").
    pub path: String,
    pub size: u64,
}

#[derive(Serialize, Debug)]
pub struct ImportFolder {
    /// The folder's own name ("My vault").
    pub name: String,
    pub files: Vec<ImportFile>,
}

/// Folders that hold an app's own things, not notes.
fn skipped(name: &str) -> bool {
    name.starts_with('.') || name == "node_modules"
}

impl Import {
    /// Lists every file in `dir` and sends the next reads there. Hidden
    /// files and folders (`.obsidian`, `.trash`, `.git`) are left out, and so
    /// are links to somewhere else.
    pub fn begin(&self, dir: &Path) -> Result<ImportFolder> {
        let root = std::fs::canonicalize(dir).map_err(|_| Error("That folder can't be opened".into()))?;
        if !root.is_dir() {
            return Err(Error("That isn't a folder".into()));
        }
        let mut files = Vec::new();
        let mut todo = vec![(root.clone(), String::new(), 0usize)];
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
        let name = root.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
        *self.0.lock().unwrap_or_else(|p| p.into_inner()) = Some(root);
        Ok(ImportFolder { name, files })
    }

    fn dir(&self) -> Result<PathBuf> {
        self.0
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .clone()
            .ok_or_else(|| Error("No import under way".into()))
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

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn lists_what_a_folder_holds_without_hidden_things() {
        let dir = folder();
        let import = Import::default();
        assert!(import.read(&["Home.md".into()]).is_err(), "nothing to read before begin");
        let found = import.begin(&dir.join("vault")).unwrap();
        assert_eq!(found.name, "vault");
        let paths: Vec<_> = found.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["Biology/Cells.md", "Biology/cell.png", "Home.md"]);
        assert_eq!(found.files[1].size, 3);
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
}
