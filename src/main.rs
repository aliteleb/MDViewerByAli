#![cfg_attr(windows, windows_subsystem = "windows")]

mod app_window;
mod bridge;
mod browser_ui;
mod dialogs;
mod documents;
mod dwm;
mod emoji;
mod file_assoc;
mod folder;
mod font_assets;
mod html_export;
mod ipc;
mod katex_assets;
mod markdown;
mod printing;
mod recent;
mod save;
mod search;
mod session;
mod single_instance;
mod watcher;
mod web_assets;

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};

use tao::{
    dpi::{LogicalSize, PhysicalPosition},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy},
    window::{Window, WindowBuilder},
};
use wry::{DragDropEvent, WebContext, WebView, WebViewBuilder};

use bridge::Page;
use documents::Documents;
use ipc::IpcMessage;

#[derive(Debug)]
pub enum UserEvent {
    Ipc(String),
    DropPaths(Vec<PathBuf>),
    PickedFiles(Vec<PathBuf>),
    PickedFolder(PathBuf),
    PickedPdfOutput {
        path: PathBuf,
        options: printing::PrintOptions,
    },
    PickedHtmlOutput {
        path: PathBuf,
        export: Box<html_export::HtmlExport>,
    },
    PickedSaveAs {
        old_path: String,
        new_path: PathBuf,
        content: String,
    },
    PdfExported {
        path: PathBuf,
        success: bool,
    },
    PrintCompleted {
        success: bool,
        message: String,
    },
    ExternalOpen(Vec<PathBuf>),
    FileChanged(PathBuf),
    DragHover(bool),
    TitleChanged(String),
    SearchDone(search::SearchResults),
    InitWebView,
    ShowWebView,
}

fn webview_data_dir() -> PathBuf {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let dir = PathBuf::from(local_app_data)
            .join("MDViewerByAli")
            .join("WebView2");
        if fs::create_dir_all(&dir).is_ok() {
            return dir;
        }
    }
    let fallback = std::env::temp_dir().join("MDViewerByAli-WebView2");
    let _ = fs::create_dir_all(&fallback);
    fallback
}

fn install_panic_log() {
    std::panic::set_hook(Box::new(|info| {
        if let Ok(dir) = std::env::var("LOCALAPPDATA") {
            let log_dir = PathBuf::from(dir).join("MDViewerByAli");
            let _ = fs::create_dir_all(&log_dir);
            let _ = fs::write(log_dir.join("last-panic.log"), info.to_string());
        }
    }));
}

/// Handles `--register` / `--unregister`. Returns true if one ran.
fn run_file_assoc_command() -> bool {
    let action: fn() -> Result<(), String> = if std::env::args_os().any(|a| a == "--register") {
        file_assoc::register_current_exe
    } else if std::env::args_os().any(|a| a == "--unregister") {
        file_assoc::unregister
    } else {
        return false;
    };
    if let Err(err) = action() {
        eprintln!("{err}");
        std::process::exit(1);
    }
    true
}

/// Shows the native splash right away and builds the WebView just after it,
/// with a safety net that reveals the page even if it never reports ready.
fn schedule_webview_startup(proxy: EventLoopProxy<UserEvent>, stop: Arc<AtomicBool>) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(20));
        if !stop.load(Ordering::Relaxed) {
            let _ = proxy.send_event(UserEvent::InitWebView);
        }
        std::thread::sleep(Duration::from_millis(3000));
        if !stop.load(Ordering::Relaxed) {
            let _ = proxy.send_event(UserEvent::ShowWebView);
        }
    });
}

struct App {
    window: Window,
    proxy: EventLoopProxy<UserEvent>,
    web_context: WebContext,
    webview: Option<WebView>,
    docs: Documents,
    /// Session as loaded at startup; restored once the page is ready.
    initial_session: session::SessionState,
    /// Session as it is now; saved on change and on exit.
    live_session: session::SessionState,
    /// Files to open once the page is ready (command line / early handoffs).
    pending_paths: Vec<PathBuf>,
    initialized: bool,
    webview_visible: bool,
    splash_stop: Arc<AtomicBool>,
    /// Bumped by each folder search so older, slower ones stop early.
    search_generation: Arc<AtomicU64>,
    /// Keeps this process the single instance for as long as it runs.
    _instance_guard: single_instance::InstanceGuard,
}

impl App {
    fn handle_event(&mut self, event: Event<UserEvent>, control_flow: &mut ControlFlow) {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent { event, .. } => self.on_window_event(event, control_flow),
            Event::RedrawRequested(_) if !self.webview_visible => {
                dwm::paint_loading_splash(self.live_session.dark);
            }
            Event::UserEvent(user_event) => {
                self.on_user_event(user_event);
                self.sync_recent();
            }
            _ => {}
        }
    }

    fn on_window_event(&mut self, event: WindowEvent, control_flow: &mut ControlFlow) {
        match event {
            WindowEvent::CloseRequested => {
                self.splash_stop.store(true, Ordering::Relaxed);
                app_window::sync_window_state(&self.window, &mut self.live_session.window);
                session::save(&self.live_session);
                *control_flow = ControlFlow::Exit;
            }
            WindowEvent::Resized(_) => {
                app_window::sync_window_state(&self.window, &mut self.live_session.window);
                if self.webview_visible {
                    if let Some(wv) = self.webview.as_ref() {
                        let _ = wv.set_bounds(app_window::full_webview_bounds(&self.window));
                    }
                } else {
                    dwm::paint_loading_splash(self.live_session.dark);
                }
            }
            WindowEvent::Moved(_) => {
                app_window::sync_window_state(&self.window, &mut self.live_session.window);
                if !self.webview_visible {
                    dwm::paint_loading_splash(self.live_session.dark);
                }
            }
            _ => {}
        }
    }

    fn on_user_event(&mut self, event: UserEvent) {
        match event {
            UserEvent::InitWebView => self.build_webview(),
            UserEvent::ShowWebView => self.reveal_webview(),
            UserEvent::Ipc(raw) => {
                if let Some(msg) = IpcMessage::parse(&raw) {
                    self.on_ipc(msg);
                }
            }
            UserEvent::TitleChanged(title) => {
                if !title.is_empty() {
                    self.window.set_title(&title);
                }
            }
            UserEvent::ExternalOpen(paths) => {
                self.window.set_minimized(false);
                self.window.set_focus();
                dwm::bring_window_to_front();
                if !paths.is_empty() {
                    if self.initialized && let Some(wv) = self.webview.as_ref() {
                        self.docs.open_paths(&paths, &Page(wv));
                    } else {
                        self.pending_paths.extend(paths);
                    }
                }
            }
            other => {
                // Everything else talks to the page, which may not exist yet.
                let Some(wv) = self.webview.as_ref() else { return };
                let page = Page(wv);
                match other {
                    UserEvent::DragHover(active) => page.drag_hover(active),
                    UserEvent::DropPaths(paths) | UserEvent::PickedFiles(paths) => {
                        self.docs.open_paths(&paths, &page);
                    }
                    UserEvent::PickedFolder(dir) => {
                        if let Some(tree) = self.docs.open_folder(&dir) {
                            page.set_folder(&tree);
                        }
                    }
                    UserEvent::PickedPdfOutput { path, options } => {
                        if let Err(err) = printing::export_to_pdf(wv, path, &options, self.proxy.clone()) {
                            page.print_done(false, &err);
                        }
                    }
                    UserEvent::PickedHtmlOutput { path, export } => {
                        let html = html_export::build_html(&export, &self.docs.allowed_dirs());
                        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                        match save::write_atomic(&path, &html) {
                            Ok(()) => page.toast(&format!("Exported HTML: {name}"), false),
                            Err(err) => page.toast(&format!("Failed to export HTML: {err}"), true),
                        }
                    }
                    UserEvent::PickedSaveAs {
                        old_path,
                        new_path,
                        content,
                    } => match self.docs.save_as(&new_path, &content) {
                        Ok(doc) => page.file_saved(&old_path, &doc),
                        Err(err) => page.file_save_failed(&old_path, &err, false),
                    },
                    UserEvent::PdfExported { path, success } => {
                        let name = path
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("document.pdf");
                        let msg = if success {
                            format!("Exported PDF: {name}")
                        } else {
                            format!("Failed to export PDF: {name}")
                        };
                        page.print_done(success, &msg);
                    }
                    UserEvent::PrintCompleted { success, message } => {
                        page.print_done(success, &message);
                    }
                    UserEvent::SearchDone(results) => page.search_results(&results),
                    UserEvent::FileChanged(path) => {
                        if let Some(doc) = self.docs.reload_changed(&path) {
                            page.update_doc(&doc);
                        }
                    }
                    _ => {}
                }
            }
        }
    }

    fn on_ipc(&mut self, msg: IpcMessage) {
        // Messages that do not need the page.
        match msg {
            IpcMessage::OpenDialog => return dialogs::pick_files(self.proxy.clone()),
            IpcMessage::OpenFolderDialog => return dialogs::pick_folder(self.proxy.clone()),
            IpcMessage::ExportPdf {
                suggested_name,
                current_path,
                options,
            } => {
                return dialogs::save_pdf(self.proxy.clone(), suggested_name, current_path, options);
            }
            IpcMessage::ExportHtml {
                suggested_name,
                current_path,
                export,
            } => {
                return dialogs::save_html(self.proxy.clone(), suggested_name, current_path, export);
            }
            IpcMessage::CloseTab { path } => return self.docs.unwatch(Path::new(&path)),
            IpcMessage::SetTheme { dark } => return dwm::apply_titlebar_theme(dark),
            IpcMessage::OpenExternal { url } => return dwm::open_external_url(&url),
            IpcMessage::SaveSession { mut session } => {
                app_window::sync_window_state(&self.window, &mut self.live_session.window);
                session.window = self.live_session.window.clone();
                self.live_session = session;
                session::save(&self.live_session);
                return;
            }
            IpcMessage::Ready => return self.on_page_ready(),
            IpcMessage::RemoveRecent { path } => return self.docs.remove_recent(&path),
            IpcMessage::ClearRecent => return self.docs.clear_recent(),
            IpcMessage::SearchFolder { id, root, query } => {
                // Only folders the user opened; anything else is ignored.
                if let Some(dir) = self.docs.known_folder(&root) {
                    search::spawn_search(
                        self.proxy.clone(),
                        Arc::clone(&self.search_generation),
                        id,
                        dir,
                        query,
                    );
                }
                return;
            }
            _ => {}
        }

        let Some(wv) = self.webview.as_ref() else { return };
        let page = Page(wv);
        match msg {
            IpcMessage::OpenRecent { path } => self.docs.open_recent(&path, &page),
            IpcMessage::OpenFilePath { path } => self.docs.open_from_folder(&path, &page),
            IpcMessage::RefreshFolder { path } => {
                if let Some(dir) = self.docs.known_folder(&path)
                    && let Some(tree) = folder::scan_folder(&dir)
                {
                    page.set_folder(&tree);
                }
            }
            IpcMessage::OpenDemo => page.open_doc(&documents::demo_doc()),
            IpcMessage::GetPrinters => page.set_printers(&printing::list_printers()),
            IpcMessage::RenderLivePreview { path, content } => {
                page.live_preview(&markdown::render_document(&content, Path::new(&path)));
            }
            IpcMessage::SaveFile {
                path,
                content,
                base_hash,
                force,
            } => {
                if path.is_empty() || path == documents::DEMO_PATH {
                    dialogs::save_as(self.proxy.clone(), path, content);
                } else {
                    match self
                        .docs
                        .save_in_place(&path, &content, base_hash.as_deref(), force)
                    {
                        Ok(doc) => page.file_saved(&path, &doc),
                        Err(err) => page.file_save_failed(
                            &path,
                            &err.message(),
                            matches!(err, save::SaveError::Conflict),
                        ),
                    }
                }
            }
            IpcMessage::PrintDocument { options } => {
                if let Err(err) = printing::print_silently(wv, &options, self.proxy.clone()) {
                    page.print_done(false, &err);
                }
            }
            IpcMessage::OpenRelativeLink { current_path, href } => {
                let Some(resolved) = documents::resolve_link(&current_path, &href) else {
                    return;
                };
                if resolved.is_dir() {
                    if let Some(tree) = self.docs.open_folder(&resolved) {
                        page.set_folder(&tree);
                    }
                } else if resolved.is_file() && markdown::is_supported_file(&resolved) {
                    self.docs.open_paths(&[resolved], &page);
                }
            }
            _ => {}
        }
    }

    /// The page finished loading: restore the session once, open any pending
    /// files, then swap the splash for the page.
    fn on_page_ready(&mut self) {
        let Some(wv) = self.webview.as_ref() else { return };
        let page = Page(wv);
        if !self.initialized {
            self.initialized = true;
            page.restore_session(&self.docs.restore(&self.initial_session));
            let pending = std::mem::take(&mut self.pending_paths);
            if !pending.is_empty() {
                self.docs.open_paths(&pending, &page);
            }
        }
        page.set_recent(&self.docs.recent_items());
        page.hide_loader();
        self.reveal_webview();
    }

    /// Pushes the Recent list to the page after anything changed it.
    fn sync_recent(&mut self) {
        if self.initialized
            && self.docs.take_recent_changed()
            && let Some(wv) = self.webview.as_ref()
        {
            Page(wv).set_recent(&self.docs.recent_items());
        }
    }

    fn reveal_webview(&mut self) {
        if self.webview_visible {
            return;
        }
        self.webview_visible = true;
        self.splash_stop.store(true, Ordering::Relaxed);
        if let Some(wv) = self.webview.as_ref() {
            let _ = wv.set_bounds(app_window::full_webview_bounds(&self.window));
            let _ = wv.focus();
        }
    }

    fn build_webview(&mut self) {
        if self.webview.is_some() {
            return;
        }
        let allowed_dirs = self.docs.allowed_dirs();
        let ipc_proxy = self.proxy.clone();
        let drop_proxy = self.proxy.clone();
        let title_proxy = self.proxy.clone();

        let builder = browser_ui::configure(WebViewBuilder::new_with_web_context(&mut self.web_context));
        let built = builder
            .with_visible(true)
            // Starts 1×1 behind the native splash; resized when revealed.
            .with_bounds(wry::Rect {
                position: wry::dpi::PhysicalPosition::new(0, 0).into(),
                size: wry::dpi::PhysicalSize::new(1, 1).into(),
            })
            .with_background_color(app_window::background_rgba(self.initial_session.dark))
            .with_custom_protocol("mdviewer".into(), move |_webview_id, request| {
                web_assets::handle_request(&request, &allowed_dirs)
            })
            .with_url(web_assets::START_URL)
            .with_document_title_changed_handler(move |title| {
                let _ = title_proxy.send_event(UserEvent::TitleChanged(title));
            })
            .with_ipc_handler(move |req| {
                let _ = ipc_proxy.send_event(UserEvent::Ipc(req.body().to_string()));
            })
            .with_drag_drop_handler(move |event| match event {
                DragDropEvent::Enter { .. } | DragDropEvent::Over { .. } => {
                    let _ = drop_proxy.send_event(UserEvent::DragHover(true));
                    true
                }
                DragDropEvent::Leave => {
                    let _ = drop_proxy.send_event(UserEvent::DragHover(false));
                    true
                }
                DragDropEvent::Drop { paths, .. } => {
                    let _ = drop_proxy.send_event(UserEvent::DragHover(false));
                    let _ = drop_proxy.send_event(UserEvent::DropPaths(paths));
                    true
                }
                _ => false,
            })
            .build_as_child(&self.window)
            .expect("failed to build WebView2");

        browser_ui::trim_context_menu(&built);
        self.webview = Some(built);
    }
}

fn main() {
    install_panic_log();
    if run_file_assoc_command() {
        return;
    }

    let cli_paths: Vec<PathBuf> = std::env::args_os()
        .skip(1)
        .filter(|arg| !arg.to_string_lossy().starts_with("--"))
        .map(PathBuf::from)
        .collect();

    let instance_guard = match single_instance::acquire_or_handoff(&cli_paths) {
        single_instance::StartupRole::Primary(guard) => guard,
        single_instance::StartupRole::HandedOff => return,
    };

    let session = session::load();

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    single_instance::spawn_ipc_listener(proxy.clone());

    let mut builder = WindowBuilder::new()
        .with_title("MDViewerByAli")
        .with_inner_size(LogicalSize::new(session.window.width, session.window.height))
        .with_min_inner_size(LogicalSize::new(app_window::MIN_WIDTH, app_window::MIN_HEIGHT))
        .with_maximized(session.window.maximized)
        .with_visible(false);

    if let (Some(x), Some(y)) = (session.window.x, session.window.y)
        && app_window::is_position_on_any_monitor(&event_loop, x, y)
    {
        builder = builder.with_position(PhysicalPosition::new(x, y));
    }

    let window = builder
        .build(&event_loop)
        .expect("failed to build application window");

    dwm::apply_titlebar_theme(session.dark);
    dwm::apply_window_icon();
    if session.window.maximized {
        window.set_maximized(true);
    }
    window.set_visible(true);
    dwm::paint_loading_splash(session.dark);

    let splash_stop = Arc::new(AtomicBool::new(false));
    schedule_webview_startup(proxy.clone(), Arc::clone(&splash_stop));

    let mut app = App {
        window,
        docs: Documents::new(proxy.clone()),
        proxy,
        web_context: WebContext::new(Some(webview_data_dir())),
        webview: None,
        initial_session: session.clone(),
        live_session: session,
        pending_paths: cli_paths,
        initialized: false,
        webview_visible: false,
        splash_stop,
        search_generation: Arc::new(AtomicU64::new(0)),
        _instance_guard: instance_guard,
    };

    event_loop.run(move |event, _, control_flow| app.handle_event(event, control_flow));
}
