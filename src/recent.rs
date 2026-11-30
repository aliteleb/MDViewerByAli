//! Recently opened files and folders, shown on the new-tab page.
//!
//! The list is owned by the backend and stored in its own file (not in the
//! session the page sends back), so the page can only *ask* to open an entry
//! that is already on the list — it can never add paths to it.

use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::folder::{normalize_path_str, path_key};

pub const MAX_FILES: usize = 10;
pub const MAX_FOLDERS: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecentKind {
    File,
    Folder,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecentEntry {
    pub path: String,
    pub kind: RecentKind,
    /// Seconds since the Unix epoch.
    pub opened_at: u64,
}

/// What the page receives: entries that still exist, with display parts.
#[derive(Debug, Clone, Serialize)]
pub struct RecentItem {
    pub path: String,
    pub name: String,
    pub dir: String,
    pub kind: RecentKind,
    pub opened_at: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct RecentList {
    #[serde(default)]
    entries: Vec<RecentEntry>,
    #[serde(skip)]
    file: Option<PathBuf>,
    #[serde(skip)]
    changed: bool,
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn default_store_path() -> PathBuf {
    std::env::var("LOCALAPPDATA")
        .map(|d| PathBuf::from(d).join("MDViewerByAli"))
        .unwrap_or_else(|_| std::env::temp_dir().join("MDViewerByAli"))
        .join("recent.json")
}

impl RecentList {
    pub fn load() -> Self {
        Self::load_from(default_store_path())
    }

    pub fn load_from(file: PathBuf) -> Self {
        let mut list: RecentList = fs::read_to_string(&file)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default();
        list.file = Some(file);
        list
    }

    fn persist(&self) {
        let Some(file) = &self.file else { return };
        if let Some(dir) = file.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_string_pretty(self) {
            let _ = crate::save::write_atomic(file, &json);
        }
    }

    /// Moves `path` to the top of its kind, trimming the oldest entries.
    pub fn record(&mut self, path: &Path, kind: RecentKind) {
        let display = normalize_path_str(path);
        let key = path_key(path);
        self.entries.retain(|e| path_key(Path::new(&e.path)) != key);
        self.entries.insert(
            0,
            RecentEntry {
                path: display,
                kind,
                opened_at: now_secs(),
            },
        );
        let (mut files, mut folders) = (0, 0);
        self.entries.retain(|e| {
            let n = match e.kind {
                RecentKind::File => &mut files,
                RecentKind::Folder => &mut folders,
            };
            *n += 1;
            *n <= if e.kind == RecentKind::File { MAX_FILES } else { MAX_FOLDERS }
        });
        self.changed = true;
        self.persist();
    }

    pub fn remove(&mut self, path: &str) {
        let key = path_key(Path::new(path));
        let before = self.entries.len();
        self.entries.retain(|e| path_key(Path::new(&e.path)) != key);
        if self.entries.len() != before {
            self.changed = true;
            self.persist();
        }
    }

    pub fn clear(&mut self) {
        if !self.entries.is_empty() {
            self.entries.clear();
            self.changed = true;
            self.persist();
        }
    }

    /// The entry for `path`, if it is on the list (the only paths the page
    /// may open through "recent").
    pub fn find(&self, path: &str) -> Option<&RecentEntry> {
        let key = path_key(Path::new(path));
        self.entries.iter().find(|e| path_key(Path::new(&e.path)) == key)
    }

    /// True once after the list changed, so the page can be refreshed.
    pub fn take_changed(&mut self) -> bool {
        std::mem::take(&mut self.changed)
    }

    /// Entries that still exist on disk, newest first.
    pub fn items(&self) -> Vec<RecentItem> {
        self.entries
            .iter()
            .filter(|e| match e.kind {
                RecentKind::File => Path::new(&e.path).is_file(),
                RecentKind::Folder => Path::new(&e.path).is_dir(),
            })
            .map(|e| {
                let p = Path::new(&e.path);
                RecentItem {
                    path: e.path.clone(),
                    name: p
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_else(|| e.path.clone()),
                    dir: p.parent().map(normalize_path_str).unwrap_or_default(),
                    kind: e.kind,
                    opened_at: e.opened_at,
                }
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mdv-recent-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn records_newest_first_dedupes_and_persists() {
        let root = temp_root("order");
        let (a, b) = (root.join("a.md"), root.join("b.md"));
        fs::write(&a, "a").unwrap();
        fs::write(&b, "b").unwrap();
        let store = root.join("recent.json");

        let mut list = RecentList::load_from(store.clone());
        list.record(&a, RecentKind::File);
        list.record(&b, RecentKind::File);
        list.record(&root, RecentKind::Folder);
        list.record(&a, RecentKind::File); // reopened: moves back to the top
        assert!(list.take_changed());
        assert!(!list.take_changed());

        let reloaded = RecentList::load_from(store);
        let names: Vec<_> = reloaded.items().into_iter().map(|i| i.name).collect();
        let root_name = root.file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(names, vec!["a.md".to_string(), root_name, "b.md".to_string()]);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn caps_each_kind_and_hides_missing_paths() {
        let root = temp_root("cap");
        let mut list = RecentList::load_from(root.join("recent.json"));
        for i in 0..(MAX_FILES + 3) {
            let f = root.join(format!("{i}.md"));
            fs::write(&f, "x").unwrap();
            list.record(&f, RecentKind::File);
        }
        list.record(&root, RecentKind::Folder);
        assert_eq!(list.items().len(), MAX_FILES + 1);

        fs::remove_file(root.join(format!("{}.md", MAX_FILES + 2))).unwrap(); // the newest file
        let items = list.items();
        assert_eq!(items.len(), MAX_FILES);
        assert!(items.iter().all(|i| i.name != format!("{}.md", MAX_FILES + 2)));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn find_remove_and_clear() {
        let root = temp_root("remove");
        let f = root.join("doc.md");
        fs::write(&f, "x").unwrap();
        let mut list = RecentList::load_from(root.join("recent.json"));
        list.record(&f, RecentKind::File);
        let shown = list.items()[0].path.clone();
        assert!(list.find(&shown).is_some());
        assert!(list.find(&root.join("other.md").to_string_lossy()).is_none());

        list.remove(&shown);
        assert!(list.find(&shown).is_none());
        list.record(&f, RecentKind::File);
        list.clear();
        assert!(list.items().is_empty());
        let _ = fs::remove_dir_all(&root);
    }
}
