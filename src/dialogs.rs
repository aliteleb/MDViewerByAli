//! Native file dialogs. Each runs on its own thread so the window stays
//! responsive, and reports the user's choice back as a `UserEvent`.

use std::path::Path;

use tao::event_loop::EventLoopProxy;

use crate::{UserEvent, html_export::HtmlExport, printing::PrintOptions};

pub fn pick_files(proxy: EventLoopProxy<UserEvent>) {
    std::thread::spawn(move || {
        let picked = rfd::FileDialog::new()
            .set_title("Open Markdown, Mermaid or JSON File")
            .add_filter("Supported Files", &["md", "markdown", "mmd", "mermaid", "txt", "json"])
            .add_filter("Markdown & Mermaid", &["md", "markdown", "mmd", "mermaid", "txt"])
            .add_filter("JSON", &["json"])
            .add_filter("All Files", &["*"])
            .pick_files();

        if let Some(paths) = picked {
            let _ = proxy.send_event(UserEvent::PickedFiles(paths));
        }
    });
}

pub fn pick_folder(proxy: EventLoopProxy<UserEvent>) {
    std::thread::spawn(move || {
        if let Some(dir) = rfd::FileDialog::new()
            .set_title("Open Documentation Folder")
            .pick_folder()
        {
            let _ = proxy.send_event(UserEvent::PickedFolder(dir));
        }
    });
}

pub fn save_as(proxy: EventLoopProxy<UserEvent>, old_path: String, content: String) {
    std::thread::spawn(move || {
        if let Some(new_path) = rfd::FileDialog::new()
            .set_title("Save Markdown File")
            .add_filter("Markdown & Mermaid", &["md", "markdown", "mmd", "mermaid"])
            .add_filter("JSON", &["json"])
            .set_file_name("Untitled.md")
            .save_file()
        {
            let _ = proxy.send_event(UserEvent::PickedSaveAs {
                old_path,
                new_path,
                content,
            });
        }
    });
}

pub fn save_pdf(
    proxy: EventLoopProxy<UserEvent>,
    suggested_name: String,
    current_path: Option<String>,
    options: PrintOptions,
) {
    std::thread::spawn(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("Export PDF")
            .add_filter("PDF Document", &["pdf"])
            .set_file_name(&suggested_name);
        if let Some(dir) = current_path
            .as_deref()
            .and_then(|p| Path::new(p).parent())
            .filter(|d| d.is_dir())
        {
            dialog = dialog.set_directory(dir);
        }
        if let Some(out_path) = dialog.save_file() {
            let _ = proxy.send_event(UserEvent::PickedPdfOutput {
                path: out_path,
                options,
            });
        }
    });
}

pub fn save_html(
    proxy: EventLoopProxy<UserEvent>,
    suggested_name: String,
    current_path: Option<String>,
    export: Box<HtmlExport>,
) {
    std::thread::spawn(move || {
        let mut dialog = rfd::FileDialog::new()
            .set_title("Export HTML")
            .add_filter("HTML Document", &["html", "htm"])
            .set_file_name(&suggested_name);
        if let Some(dir) = current_path
            .as_deref()
            .and_then(|p| Path::new(p).parent())
            .filter(|d| d.is_dir())
        {
            dialog = dialog.set_directory(dir);
        }
        if let Some(path) = dialog.save_file() {
            let _ = proxy.send_event(UserEvent::PickedHtmlOutput { path, export });
        }
    });
}
