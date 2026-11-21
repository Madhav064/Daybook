//! Keeps the widget window "on the wallpaper".
//!
//! - It never covers other apps: whenever another window becomes active,
//!   the widget is pushed to the bottom of the window stack.
//! - It survives "Show desktop" (Win+D / the taskbar corner): when the desktop
//!   itself becomes the active window, the widget is restored and lifted just
//!   above it.
//! - It has no taskbar button and doesn't appear in Alt+Tab.

#[cfg(windows)]
mod imp {
    use std::sync::atomic::{AtomicIsize, Ordering};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, GetClassNameW, GetForegroundWindow, GetMessageW, GetWindowLongPtrW, IsIconic,
        IsWindowVisible, SetWindowLongPtrW, WS_EX_TOPMOST,
        SetWindowPos, ShowWindow, TranslateMessage, EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, GWL_EXSTYLE, HWND_BOTTOM,
        HWND_NOTOPMOST, HWND_TOPMOST, MSG, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_SHOWNOACTIVATE,
        WINEVENT_OUTOFCONTEXT, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    static WIDGET: AtomicIsize = AtomicIsize::new(0);

    fn widget() -> Option<HWND> {
        let raw = WIDGET.load(Ordering::SeqCst);
        (raw != 0).then(|| HWND(raw as *mut _))
    }

    const FLAGS: windows::Win32::UI::WindowsAndMessaging::SET_WINDOW_POS_FLAGS =
        windows::Win32::UI::WindowsAndMessaging::SET_WINDOW_POS_FLAGS(
            SWP_NOMOVE.0 | SWP_NOSIZE.0 | SWP_NOACTIVATE.0,
        );

    unsafe fn send_to_bottom(w: HWND) {
        let _ = SetWindowPos(w, Some(HWND_NOTOPMOST), 0, 0, 0, 0, FLAGS);
        let _ = SetWindowPos(w, Some(HWND_BOTTOM), 0, 0, 0, 0, FLAGS);
    }

    unsafe fn lift_above_desktop(w: HWND) {
        if IsIconic(w).as_bool() {
            let _ = ShowWindow(w, SW_SHOWNOACTIVATE);
        }
        let _ = SetWindowPos(w, Some(HWND_TOPMOST), 0, 0, 0, 0, FLAGS);
    }

    unsafe fn is_desktop(h: HWND) -> bool {
        let mut buf = [0u16; 64];
        let n = GetClassNameW(h, &mut buf);
        let class = String::from_utf16_lossy(&buf[..n.max(0) as usize]);
        class == "WorkerW" || class == "Progman"
    }

    unsafe extern "system" fn on_event(
        _hook: HWINEVENTHOOK,
        event: u32,
        hwnd: HWND,
        _obj: i32,
        _child: i32,
        _thread: u32,
        _time: u32,
    ) {
        let Some(w) = widget() else { return };
        if hwnd == w {
            if event == EVENT_SYSTEM_FOREGROUND {
                // Clicking the widget: stop pinning it above everything, but don't
                // push it under the desktop either. It drops back as soon as
                // another app is used or windows are restored.
                let _ = SetWindowPos(w, Some(HWND_NOTOPMOST), 0, 0, 0, 0, FLAGS);
            }
            return;
        }
        if event == EVENT_SYSTEM_MINIMIZEEND {
            // A window came back (e.g. "Show desktop" toggled off): get out of its way,
            // unless the desktop is still what's showing.
            if !is_desktop(GetForegroundWindow()) {
                send_to_bottom(w);
            }
        } else if is_desktop(hwnd) {
            lift_above_desktop(w);
        } else {
            send_to_bottom(w);
        }
    }

    pub fn pin(window: &tauri::WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else { return };
        WIDGET.store(hwnd.0 as isize, Ordering::SeqCst);
        unsafe {
            // Tool window = no taskbar button, not in Alt+Tab.
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let ex = (ex | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
            // Created hidden; show without stealing focus, straight to the bottom.
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            send_to_bottom(hwnd);
        }
        // Startup can shuffle windows for a moment (other windows appearing, saved
        // positions being restored). Settle the widget at the bottom again afterwards.
        std::thread::spawn(|| {
            for ms in [400, 1500] {
                std::thread::sleep(std::time::Duration::from_millis(ms));
                reset();
            }
        });
        // Safety net: whenever the desktop is showing, the widget must be on top of it.
        std::thread::spawn(|| loop {
            std::thread::sleep(std::time::Duration::from_millis(800));
            let Some(w) = widget() else { continue };
            unsafe {
                if !IsWindowVisible(w).as_bool() {
                    continue; // hidden from the tray menu
                }
                let topmost = (GetWindowLongPtrW(w, GWL_EXSTYLE) & WS_EX_TOPMOST.0 as isize) != 0;
                if !topmost && is_desktop(GetForegroundWindow()) {
                    lift_above_desktop(w);
                }
            }
        });
        // The hook needs a thread with a message loop.
        std::thread::spawn(|| unsafe {
            for event in [EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND] {
                let _hook = SetWinEventHook(event, event, None, Some(on_event), 0, 0, WINEVENT_OUTOFCONTEXT);
            }
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }

    /// Call after showing the widget again so it goes straight to the bottom.
    pub fn reset() {
        if let Some(w) = widget() {
            unsafe { send_to_bottom(w) }
        }
    }
}

#[cfg(windows)]
pub use imp::{pin, reset};

#[cfg(not(windows))]
pub fn pin(_window: &tauri::WebviewWindow) {}
#[cfg(not(windows))]
pub fn reset() {}
