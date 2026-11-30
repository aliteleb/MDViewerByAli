use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};

use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use tao::event_loop::EventLoopProxy;

use crate::{UserEvent, folder::path_key};

/// Quiet period after the last change event before the file is re-read, so
/// editors that write in several chunks (or write-then-rename) are reloaded
/// once, with their final content.
const SETTLE_DELAY: Duration = Duration::from_millis(200);

pub struct FileWatcher {
    watcher: RecommendedWatcher,
    /// path_key -> (path passed to notify, number of open tabs using it)
    watched: HashMap<String, (PathBuf, usize)>,
}

impl FileWatcher {
    pub fn new(proxy: EventLoopProxy<UserEvent>) -> notify::Result<Self> {
        // path_key -> generation of the latest event; a pending reload only
        // fires if no newer event arrived during the settle delay.
        let pending: Arc<Mutex<HashMap<String, u64>>> = Arc::new(Mutex::new(HashMap::new()));

        let watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            let Ok(event) = res else { return };
            if !matches!(event.kind, EventKind::Modify(_) | EventKind::Create(_)) {
                return;
            }
            for path in event.paths {
                let key = path_key(&path);
                let generation = {
                    let Ok(mut map) = pending.lock() else { continue };
                    let g = map.entry(key.clone()).or_insert(0);
                    *g += 1;
                    *g
                };
                let pending = Arc::clone(&pending);
                let proxy = proxy.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(SETTLE_DELAY);
                    let is_latest = pending
                        .lock()
                        .map(|mut map| {
                            if map.get(&key) == Some(&generation) {
                                map.remove(&key);
                                true
                            } else {
                                false
                            }
                        })
                        .unwrap_or(false);
                    if is_latest {
                        let _ = proxy.send_event(UserEvent::FileChanged(path));
                    }
                });
            }
        })?;

        Ok(Self {
            watcher,
            watched: HashMap::new(),
        })
    }

    pub fn watch(&mut self, path: &Path) {
        let entry = self
            .watched
            .entry(path_key(path))
            .or_insert_with(|| (path.to_path_buf(), 0));
        if entry.1 == 0 {
            let _ = self.watcher.watch(&entry.0, RecursiveMode::NonRecursive);
        }
        entry.1 += 1;
    }

    /// Accepts any spelling of the path (canonical `\\?\` form or the
    /// normalized form the UI sends back when a tab closes).
    pub fn unwatch(&mut self, path: &Path) {
        let key = path_key(path);
        let Some(entry) = self.watched.get_mut(&key) else {
            return;
        };
        entry.1 = entry.1.saturating_sub(1);
        if entry.1 == 0
            && let Some((watched_path, _)) = self.watched.remove(&key)
        {
            let _ = self.watcher.unwatch(&watched_path);
        }
    }
}
