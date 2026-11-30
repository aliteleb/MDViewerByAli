//! Everything the backend tracks about documents: which files the user has
//! opened (and may therefore be saved in place), which folders the page may
//! load images from, file watching, and recognizing our own saves so they do
//! not bounce back as "changed on disk".

use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use serde::Serialize;
use tao::event_loop::EventLoopProxy;

use crate::{
    UserEvent,
    bridge::Page,
    folder::{self, path_key},
    markdown::{self, RenderedDoc},
    recent::{RecentItem, RecentKind, RecentList},
    save::{self, SaveError},
    session::{SavedPrintSettings, SavedTab, SessionState},
    watcher::FileWatcher,
    web_assets::{AllowedDirs, url_decode},
};

/// Path the UI uses for the built-in welcome document.
pub const DEMO_PATH: &str = "Welcome-Demo.md";

/// Watcher events this soon after our own save are echoes of it.
const SELF_SAVE_ECHO_WINDOW: Duration = Duration::from_millis(1200);

pub struct Documents {
    allowed_dirs: AllowedDirs,
    /// path_key of every file opened by the user or saved through a dialog.
    known: HashSet<String>,
    /// path_key of every folder opened by the user (searchable, refreshable).
    known_folders: HashSet<String>,
    watcher: Option<FileWatcher>,
    last_self_saves: HashMap<String, Instant>,
    recent: RecentList,
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RestoredTab {
    NewTab,
    Doc { doc: Box<RenderedDoc>, scroll_top: f64 },
}

#[derive(Debug, Serialize)]
pub struct RestoredPayload {
    tabs: Vec<RestoredTab>,
    active_index: usize,
    dark: bool,
    toc_visible: bool,
    zoom: u32,
    folder: Option<folder::FolderTree>,
    sidebar_tab: String,
    wide_mode: bool,
    print: SavedPrintSettings,
    font_family: String,
    line_height: String,
}

pub fn demo_doc() -> RenderedDoc {
    markdown::render_document(markdown::demo_markdown(), Path::new(DEMO_PATH))
}

impl Documents {
    pub fn new(proxy: EventLoopProxy<UserEvent>) -> Self {
        Self {
            allowed_dirs: Arc::new(Mutex::new(HashSet::new())),
            known: HashSet::new(),
            known_folders: HashSet::new(),
            watcher: FileWatcher::new(proxy).ok(),
            last_self_saves: HashMap::new(),
            recent: RecentList::load(),
        }
    }

    /// Shared with the custom-protocol handler, which serves images from these.
    pub fn allowed_dirs(&self) -> AllowedDirs {
        Arc::clone(&self.allowed_dirs)
    }

    /// Takes ownership of a file the user opened or saved via a dialog:
    /// it may be saved in place, its folder's images may load, and it is watched.
    fn adopt(&mut self, path: &Path) {
        self.known.insert(path_key(path));
        if let Some(parent) = path.parent()
            && let Ok(mut dirs) = self.allowed_dirs.lock()
        {
            dirs.insert(parent.to_path_buf());
        }
        if let Some(w) = self.watcher.as_mut() {
            w.watch(path);
        }
    }

    /// Reads, renders and starts tracking a supported file.
    pub fn load(&mut self, raw_path: &Path) -> Option<RenderedDoc> {
        if !markdown::is_supported_file(raw_path) {
            return None;
        }
        let path = fs::canonicalize(raw_path).unwrap_or_else(|_| raw_path.to_path_buf());
        let content = fs::read_to_string(&path).ok()?;
        self.adopt(&path);
        Some(markdown::render_document(&content, &path))
    }

    /// Scans a folder and remembers it as the user's (searchable, refreshable).
    fn register_folder(&mut self, dir: &Path) -> Option<folder::FolderTree> {
        let tree = folder::scan_folder(dir)?;
        self.known_folders.insert(path_key(Path::new(&tree.root_path)));
        Some(tree)
    }

    /// A folder the user chose to open now: registered and added to Recent.
    pub fn open_folder(&mut self, dir: &Path) -> Option<folder::FolderTree> {
        let tree = self.register_folder(dir)?;
        self.recent.record(Path::new(&tree.root_path), RecentKind::Folder);
        Some(tree)
    }

    /// The page may only refresh or search folders the user opened.
    pub fn known_folder(&self, dir: &str) -> Option<PathBuf> {
        let path = PathBuf::from(dir);
        self.known_folders.contains(&path_key(&path)).then_some(path)
    }

    /// Opens files as tabs; the first folder in the list becomes the file tree.
    pub fn open_paths(&mut self, paths: &[PathBuf], page: &Page) {
        let mut folder_sent = false;
        for raw_path in paths {
            if raw_path.is_dir() {
                if !folder_sent && let Some(tree) = self.open_folder(raw_path) {
                    page.set_folder(&tree);
                    folder_sent = true;
                }
            } else if let Some(doc) = self.load(raw_path) {
                self.recent.record(Path::new(&doc.path), RecentKind::File);
                page.open_doc(&doc);
            }
        }
    }

    /// Opens an entry from the Recent list. Paths not on the list are ignored.
    pub fn open_recent(&mut self, path: &str, page: &Page) {
        let Some(entry) = self.recent.find(path).cloned() else { return };
        match entry.kind {
            RecentKind::File => self.open_paths(&[PathBuf::from(&entry.path)], page),
            RecentKind::Folder => {
                if let Some(tree) = self.open_folder(Path::new(&entry.path)) {
                    page.set_folder(&tree);
                }
            }
        }
    }

    pub fn remove_recent(&mut self, path: &str) {
        self.recent.remove(path);
    }

    pub fn clear_recent(&mut self) {
        self.recent.clear();
    }

    pub fn recent_items(&self) -> Vec<RecentItem> {
        self.recent.items()
    }

    /// True once after the Recent list changed (the page needs a refresh).
    pub fn take_recent_changed(&mut self) -> bool {
        self.recent.take_changed()
    }

    pub fn unwatch(&mut self, path: &Path) {
        if let Some(w) = self.watcher.as_mut() {
            w.unwatch(path);
        }
    }

    fn mark_self_save(&mut self, path: &Path) {
        self.last_self_saves.insert(path_key(path), Instant::now());
    }

    /// Re-renders a file the watcher reported, unless the change was our own save.
    pub fn reload_changed(&self, path: &Path) -> Option<RenderedDoc> {
        if let Some(t) = self.last_self_saves.get(&path_key(path))
            && t.elapsed() < SELF_SAVE_ECHO_WINDOW
        {
            return None;
        }
        let content = fs::read_to_string(path).ok()?;
        Some(markdown::render_document(&content, path))
    }

    /// Saves over a file the user opened. See [`save::save_in_place`].
    pub fn save_in_place(
        &mut self,
        path: &str,
        content: &str,
        base_hash: Option<&str>,
        force: bool,
    ) -> Result<RenderedDoc, SaveError> {
        let target = PathBuf::from(path);
        if !self.known.contains(&path_key(&target)) {
            return Err(SaveError::Io(
                "Refused to save: this file was not opened in the viewer".to_string(),
            ));
        }
        save::save_in_place(&target, content, base_hash, force)?;
        self.mark_self_save(&target);
        Ok(markdown::render_document(content, &target))
    }

    /// Writes to a path the user chose in the Save As dialog and adopts it.
    pub fn save_as(&mut self, new_path: &Path, content: &str) -> Result<RenderedDoc, String> {
        let canonical = fs::canonicalize(new_path).unwrap_or_else(|_| new_path.to_path_buf());
        save::write_atomic(&canonical, content).map_err(|e| e.to_string())?;
        self.adopt(&canonical);
        self.mark_self_save(&canonical);
        self.recent.record(&canonical, RecentKind::File);
        Ok(markdown::render_document(content, &canonical))
    }

    /// Rebuilds the saved tabs; files that no longer exist are dropped.
    pub fn restore(&mut self, saved: &SessionState) -> RestoredPayload {
        let mut tabs = Vec::new();
        let mut active_index = 0usize;

        for (i, saved_tab) in saved.tabs.iter().enumerate() {
            let restored = match saved_tab {
                SavedTab::NewTab => Some(RestoredTab::NewTab),
                SavedTab::Demo { scroll_top } => Some(RestoredTab::Doc {
                    doc: Box::new(demo_doc()),
                    scroll_top: *scroll_top,
                }),
                SavedTab::File { path, scroll_top } => {
                    self.load(Path::new(path)).map(|doc| RestoredTab::Doc {
                        doc: Box::new(doc),
                        scroll_top: *scroll_top,
                    })
                }
            };

            if let Some(tab) = restored {
                if i == saved.active_index {
                    active_index = tabs.len();
                }
                tabs.push(tab);
            }
        }

        if tabs.is_empty() {
            tabs.push(RestoredTab::NewTab);
            active_index = 0;
        } else if active_index >= tabs.len() {
            active_index = tabs.len() - 1;
        }

        let folder = saved
            .open_folder
            .as_deref()
            .and_then(|p| self.register_folder(Path::new(p)));

        RestoredPayload {
            tabs,
            active_index,
            dark: saved.dark,
            toc_visible: saved.toc_visible,
            zoom: saved.zoom,
            folder,
            sidebar_tab: saved.sidebar_tab.clone(),
            wide_mode: saved.wide_mode,
            print: saved.print.clone(),
            font_family: saved.font_family.clone(),
            line_height: saved.line_height.clone(),
        }
    }
}

/// Resolves a link clicked inside a document (`other.md#part`, `../docs/`,
/// `C:/abs/file.md`) to a filesystem path, relative to that document.
pub fn resolve_link(current_path: &str, href: &str) -> Option<PathBuf> {
    let raw_rel = href.split(['#', '?']).next().unwrap_or("");
    let decoded = url_decode(raw_rel);
    let trimmed = decoded.trim();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = Path::new(trimmed);
    if candidate.is_absolute() {
        Some(candidate.to_path_buf())
    } else {
        Path::new(current_path).parent().map(|p| p.join(candidate))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_relative_links_against_the_current_document() {
        let base = if cfg!(windows) { r"C:\docs\guide\index.md" } else { "/docs/guide/index.md" };
        let got = resolve_link(base, "../api/Read%20Me.md#install").unwrap();
        let expected = Path::new(base).parent().unwrap().join("../api/Read Me.md");
        assert_eq!(got, expected);
        assert!(resolve_link(base, "#only-anchor").is_none());
        assert!(resolve_link(base, "  ").is_none());
    }

    #[test]
    fn keeps_absolute_links() {
        let abs = if cfg!(windows) { r"D:\other\x.md" } else { "/other/x.md" };
        assert_eq!(resolve_link("whatever.md", abs).unwrap(), PathBuf::from(abs));
    }
}
