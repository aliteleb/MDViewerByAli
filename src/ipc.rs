//! Messages the page sends through `window.ipc.postMessage(JSON)`.

use serde::Deserialize;

use crate::{html_export::HtmlExport, printing::PrintOptions, session::SessionState};

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum IpcMessage {
    Ready,
    OpenDialog,
    OpenFolderDialog,
    OpenFilePath {
        path: String,
    },
    RefreshFolder {
        path: String,
    },
    OpenDemo,
    CloseTab {
        path: String,
    },
    SetTheme {
        dark: bool,
    },
    OpenExternal {
        url: String,
    },
    OpenRelativeLink {
        current_path: String,
        href: String,
    },
    GetPrinters,
    RenderLivePreview {
        path: String,
        content: String,
    },
    SaveFile {
        path: String,
        content: String,
        /// `content_hash` of the document the editor started from.
        #[serde(default)]
        base_hash: Option<String>,
        /// Overwrite even if the file changed on disk (user confirmed).
        #[serde(default)]
        force: bool,
    },
    PrintDocument {
        options: PrintOptions,
    },
    ExportPdf {
        suggested_name: String,
        current_path: Option<String>,
        options: PrintOptions,
    },
    SaveSession {
        session: SessionState,
    },
    /// Full-text search in the open folder; `id` is echoed in the results.
    SearchFolder {
        id: u64,
        root: String,
        query: String,
    },
    /// Open an entry of the Recent list (ignored if the path is not on it).
    OpenRecent {
        path: String,
    },
    RemoveRecent {
        path: String,
    },
    ClearRecent,
    /// Export the rendered document as a standalone .html (asks where to save).
    ExportHtml {
        suggested_name: String,
        current_path: Option<String>,
        export: Box<HtmlExport>,
    },
}

impl IpcMessage {
    /// Unknown or malformed messages are ignored.
    pub fn parse(raw: &str) -> Option<Self> {
        serde_json::from_str(raw).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_save_file_with_and_without_conflict_fields() {
        match IpcMessage::parse(r#"{"type":"save_file","path":"a.md","content":"x"}"#) {
            Some(IpcMessage::SaveFile { base_hash: None, force: false, .. }) => {}
            other => panic!("unexpected {other:?}"),
        }
        match IpcMessage::parse(
            r#"{"type":"save_file","path":"a.md","content":"x","base_hash":"ab","force":true}"#,
        ) {
            Some(IpcMessage::SaveFile { base_hash: Some(h), force: true, .. }) => assert_eq!(h, "ab"),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn ignores_unknown_and_malformed_messages() {
        assert!(IpcMessage::parse(r#"{"type":"format_disk"}"#).is_none());
        assert!(IpcMessage::parse("not json").is_none());
        assert!(matches!(IpcMessage::parse(r#"{"type":"ready"}"#), Some(IpcMessage::Ready)));
    }
}
