//! Rust → page calls. Every `window.__MDV_*__` function the backend invokes
//! lives here, so the JS contract is visible in one place and arguments are
//! always JSON-encoded (never spliced into the script as raw text).

use serde::Serialize;
use wry::WebView;

use crate::{
    folder::FolderTree, markdown::RenderedDoc, printing::PrintersInfo, recent::RecentItem,
    search::SearchResults,
};

pub struct Page<'a>(pub &'a WebView);

impl Page<'_> {
    /// Calls `window.<name>(...args)`, JSON-encoding each argument.
    fn call(&self, name: &str, args: &[&dyn erased::Json]) {
        let mut encoded = Vec::with_capacity(args.len());
        for arg in args {
            match arg.to_json() {
                Some(json) => encoded.push(json),
                None => return,
            }
        }
        let _ = self
            .0
            .evaluate_script(&format!("window.{name}({});", encoded.join(", ")));
    }

    pub fn open_doc(&self, doc: &RenderedDoc) {
        self.call("__MDV_OPEN_DOC__", &[doc]);
    }

    /// The file changed on disk; refresh its tab unless it has unsaved edits.
    pub fn update_doc(&self, doc: &RenderedDoc) {
        self.call("__MDV_UPDATE_DOC__", &[doc]);
    }

    pub fn live_preview(&self, doc: &RenderedDoc) {
        self.call("__MDV_LIVE_PREVIEW__", &[doc]);
    }

    pub fn set_folder(&self, tree: &FolderTree) {
        self.call("__MDV_SET_FOLDER__", &[tree]);
    }

    pub fn restore_session<T: Serialize>(&self, payload: &T) {
        self.call("__MDV_RESTORE_SESSION__", &[payload]);
    }

    pub fn hide_loader(&self) {
        self.call("__MDV_HIDE_LOADER__", &[]);
    }

    pub fn drag_hover(&self, active: bool) {
        self.call("__MDV_DRAG__", &[&active]);
    }

    pub fn set_recent(&self, items: &[RecentItem]) {
        self.call("__MDV_SET_RECENT__", &[&items]);
    }

    pub fn search_results(&self, results: &SearchResults) {
        self.call("__MDV_SEARCH_RESULTS__", &[results]);
    }

    pub fn set_printers(&self, info: &PrintersInfo) {
        self.call("__MDV_SET_PRINTERS__", &[info]);
    }

    pub fn toast(&self, message: &str, is_error: bool) {
        self.call("__MDV_TOAST__", &[&message, &is_error]);
    }

    pub fn print_done(&self, success: bool, message: &str) {
        self.call("__MDV_PRINT_DONE__", &[&success, &message]);
    }

    /// `old_path` identifies the tab that asked to save.
    pub fn file_saved(&self, old_path: &str, doc: &RenderedDoc) {
        self.call(
            "__MDV_FILE_SAVED__",
            &[&old_path, doc, &true, &erased::NULL],
        );
    }

    pub fn file_save_failed(&self, old_path: &str, message: &str, conflict: bool) {
        self.call(
            "__MDV_FILE_SAVED__",
            &[&old_path, &erased::NULL, &false, &message, &conflict],
        );
    }
}

/// Lets differently typed arguments share one slice.
mod erased {
    use serde::Serialize;

    pub trait Json {
        fn to_json(&self) -> Option<String>;
    }

    impl<T: Serialize + ?Sized> Json for T {
        fn to_json(&self) -> Option<String> {
            serde_json::to_string(self).ok()
        }
    }

    pub const NULL: Option<()> = None;
}
