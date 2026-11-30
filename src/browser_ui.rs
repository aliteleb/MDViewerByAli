//! Keeps the WebView feeling like part of a native app rather than a browser:
//! no permission prompts, no browser shortcuts (reload, dev tools, browser
//! find/print/zoom), no autofill pop-ups, no navigating away or opening new
//! browser windows, and a right-click menu trimmed to editing commands.

use wry::{NewWindowResponse, PermissionResponse, WebView, WebViewBuilder};

use crate::dwm;

/// The only origin the window may show.
const APP_ORIGIN: &str = "http://mdviewer.localhost/";

/// Right-click menu entries that make sense in a document app. Everything
/// else (Back, Reload, Save as, Print, Inspect, …) is removed.
#[cfg(windows)]
const CONTEXT_MENU_KEEP: &[&str] = &["undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "selectAll", "copyImage"];

pub fn is_app_url(url: &str) -> bool {
    url.starts_with(APP_ORIGIN) || url == "about:blank"
}

pub fn configure(builder: WebViewBuilder<'_>) -> WebViewBuilder<'_> {
    let builder = builder
        // Decide every permission silently: the app needs none, and a
        // browser-style "… wants to" prompt must never appear.
        .with_permission_handler(|_| PermissionResponse::Deny)
        .with_general_autofill_enabled(false)
        .with_hotkeys_zoom(false)
        .with_back_forward_navigation_gestures(false)
        // The page never leaves the app; web links open in the user's browser.
        .with_navigation_handler(|url| {
            if is_app_url(&url) {
                true
            } else {
                dwm::open_external_url(&url);
                false
            }
        })
        .with_new_window_req_handler(|url, _| {
            dwm::open_external_url(&url);
            NewWindowResponse::Deny
        });
    #[cfg(windows)]
    let builder = {
        use wry::WebViewBuilderExtWindows;
        // Reload (F5/Ctrl+R), dev tools, browser find/print/zoom keys. The
        // page's own shortcuts and text editing keys keep working.
        builder.with_browser_accelerator_keys(false)
    };
    builder
}

/// Trims the native right-click menu to editing commands; when nothing is
/// left (e.g. right-clicking plain page chrome), no menu is shown at all.
#[cfg(windows)]
pub fn trim_context_menu(webview: &WebView) {
    use webview2_com::{
        ContextMenuRequestedEventHandler, Microsoft::Web::WebView2::Win32::ICoreWebView2_11,
        take_pwstr,
    };
    use windows::core::{Interface, PWSTR};
    use wry::WebViewExtWindows;

    let Ok(wv11) = webview.webview().cast::<ICoreWebView2_11>() else {
        return;
    };
    let handler = ContextMenuRequestedEventHandler::create(Box::new(|_, args| {
        let Some(args) = args else { return Ok(()) };
        unsafe {
            let items = args.MenuItems()?;
            let mut count = 0u32;
            items.Count(&mut count)?;
            for i in (0..count).rev() {
                let item = items.GetValueAtIndex(i)?;
                let mut name = PWSTR::null();
                item.Name(&mut name)?;
                if !CONTEXT_MENU_KEEP.contains(&take_pwstr(name).as_str()) {
                    items.RemoveValueAtIndex(i)?;
                }
            }
            items.Count(&mut count)?;
            if count == 0 {
                args.SetHandled(true)?;
            }
        }
        Ok(())
    }));
    let mut token = 0i64;
    unsafe {
        let _ = wv11.add_ContextMenuRequested(&handler, &mut token);
    }
}

#[cfg(not(windows))]
pub fn trim_context_menu(_webview: &WebView) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_app_origin_may_be_shown() {
        assert!(is_app_url("http://mdviewer.localhost/index.html"));
        assert!(is_app_url("about:blank"));
        assert!(!is_app_url("https://example.com/"));
        assert!(!is_app_url("http://mdviewer.localhost.evil.com/"));
        assert!(!is_app_url("file:///C:/x.html"));
    }
}
