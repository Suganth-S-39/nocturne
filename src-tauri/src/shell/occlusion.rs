//! Drawing pauses while the main window is completely covered (PROMPT.md §12:
//! "rendering must pause when a window is minimized or fully occluded").
//! Windows doesn't say when a window is covered, so once a second this checks
//! a 4×4 grid of points over it: if none of them shows this window, it's
//! covered (or on another virtual desktop) and the page is told, so it stops
//! animating until it's seen again. Minimized and hidden windows are handled
//! by the page itself.

use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager};
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::UI::WindowsAndMessaging::{
    GA_ROOT, GetAncestor, GetWindowRect, IsIconic, IsWindowVisible, WindowFromPoint,
};

use super::MAIN;

const CHECK_EVERY: Duration = Duration::from_secs(1);
const GRID: i32 = 4;

pub fn start(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut last = false;
        loop {
            tokio::time::sleep(CHECK_EVERY).await;
            let Some(window) = handle.get_webview_window(MAIN) else {
                continue;
            };
            let Ok(hwnd) = window.hwnd() else {
                continue;
            };
            let covered = is_covered(hwnd);
            if covered != last {
                last = covered;
                let _ = handle.emit_to(MAIN, "window://covered", covered);
            }
        }
    });
}

fn is_covered(hwnd: HWND) -> bool {
    // SAFETY: read-only queries on a window handle owned by this process.
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return false;
        }
        let mut rect = RECT::default();
        if GetWindowRect(hwnd, &mut rect).is_err() {
            return false;
        }
        let (width, height) = (rect.right - rect.left, rect.bottom - rect.top);
        if width <= 0 || height <= 0 {
            return false;
        }
        for i in 0..GRID {
            for j in 0..GRID {
                let point = POINT {
                    x: rect.left + width * (2 * i + 1) / (2 * GRID),
                    y: rect.top + height * (2 * j + 1) / (2 * GRID),
                };
                let hit = WindowFromPoint(point);
                if !hit.is_invalid() && GetAncestor(hit, GA_ROOT) == hwnd {
                    return false;
                }
            }
        }
        true
    }
}
