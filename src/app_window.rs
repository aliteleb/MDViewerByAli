//! Main window geometry: restoring size/position and keeping the WebView
//! sized to the window.

use tao::{
    event_loop::EventLoop,
    window::Window,
};

use crate::{UserEvent, session::WindowState};

pub const MIN_WIDTH: f64 = 680.0;
pub const MIN_HEIGHT: f64 = 440.0;

/// Background behind the page while it loads, matching the theme.
pub fn background_rgba(dark: bool) -> (u8, u8, u8, u8) {
    if dark {
        (0x0D, 0x10, 0x17, 0xFF)
    } else {
        (0xFF, 0xFF, 0xFF, 0xFF)
    }
}

pub fn full_webview_bounds(window: &Window) -> wry::Rect {
    let sz = window.inner_size();
    wry::Rect {
        position: wry::dpi::PhysicalPosition::new(0, 0).into(),
        size: wry::dpi::PhysicalSize::new(sz.width.max(1), sz.height.max(1)).into(),
    }
}

/// True if a window placed at (x, y) would be reachable on some monitor
/// (so a saved position from an unplugged screen is ignored).
pub fn is_position_on_any_monitor(event_loop: &EventLoop<UserEvent>, x: i32, y: i32) -> bool {
    event_loop.available_monitors().any(|m| {
        let pos = m.position();
        let sz = m.size();
        x >= pos.x - 60
            && x < pos.x + sz.width as i32 - 60
            && y >= pos.y - 20
            && y < pos.y + sz.height as i32 - 60
    })
}

/// Records the window's current size, position and maximized state.
pub fn sync_window_state(window: &Window, state: &mut WindowState) {
    if window.is_minimized() {
        return;
    }
    let is_max = window.is_maximized();
    state.maximized = is_max;
    if !is_max {
        let size = window.inner_size().to_logical::<f64>(window.scale_factor());
        if size.width >= MIN_WIDTH && size.height >= MIN_HEIGHT {
            state.width = size.width;
            state.height = size.height;
        }
        if let Ok(pos) = window.outer_position()
            && pos.x > -10000
            && pos.y > -10000
        {
            state.x = Some(pos.x);
            state.y = Some(pos.y);
        }
    }
}
