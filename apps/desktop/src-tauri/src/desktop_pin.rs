//! Keeps the widget window "on the wallpaper".
//!
//! The widget is made an owned window of the desktop (the shell's `Progman`
//! window). Windows always keeps an owned window directly above its owner, so:
//!
//! - It never covers other apps: every normal window sits above the desktop,
//!   and so above the widget too.
//! - It stays visible on "Show desktop" (Win+D, the taskbar corner, the
//!   three-finger swipe). Windows minimizes every window then, the widget
//!   included, so the widget un-minimizes itself straight away (without taking
//!   focus) and is left sitting on the desktop.
//! - It is never made always-on-top, so nothing (a screenshot, a focus change)
//!   can leave it floating over other windows.
//! - Nothing else can lift it either. Windows raises a window when it becomes
//!   active (a click on the widget, or a screenshot overlay or its
//!   notification handing focus back to it), so the widget refuses every
//!   change to its place in the window stack except its own move back onto the
//!   desktop. And whenever the active window changes it re-checks that it is
//!   still there.
//! - It has no taskbar button and doesn't appear in Alt+Tab.

#[cfg(windows)]
mod imp {
    use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
    use windows::core::{w, PCWSTR};
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::UI::Accessibility::{SetWinEventHook, HWINEVENTHOOK};
    use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        DispatchMessageW, FindWindowW, GetMessageW, GetWindow, GetWindowLongPtrW, IsIconic, IsWindowVisible,
        SetWindowLongPtrW, SetWindowPos, ShowWindow, TranslateMessage, EVENT_SYSTEM_FOREGROUND,
        EVENT_SYSTEM_MINIMIZESTART, GWLP_HWNDPARENT, GWL_EXSTYLE, GW_HWNDPREV, MSG, OBJID_WINDOW,
        SET_WINDOW_POS_FLAGS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SW_SHOWNOACTIVATE,
        WINDOWPOS, WINEVENT_OUTOFCONTEXT, WM_WINDOWPOSCHANGING, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
    };

    static WIDGET: AtomicIsize = AtomicIsize::new(0);
    /// Set while `attach` moves the widget, so `keep_down` lets that one move through.
    static ATTACHING: AtomicBool = AtomicBool::new(false);

    const FLAGS: SET_WINDOW_POS_FLAGS = SET_WINDOW_POS_FLAGS(SWP_NOMOVE.0 | SWP_NOSIZE.0 | SWP_NOACTIVATE.0);

    fn widget() -> Option<HWND> {
        let raw = WIDGET.load(Ordering::SeqCst);
        (raw != 0).then(|| HWND(raw as *mut _))
    }

    fn desktop() -> Option<HWND> {
        unsafe { FindWindowW(w!("Progman"), PCWSTR::null()).ok() }.filter(|h| !h.is_invalid())
    }

    /// Make `w` owned by the desktop (if it isn't already) and slot it in just above it.
    unsafe fn attach(w: HWND) {
        let Some(desk) = desktop() else { return };
        if GetWindowLongPtrW(w, GWLP_HWNDPARENT) != desk.0 as isize {
            SetWindowLongPtrW(w, GWLP_HWNDPARENT, desk.0 as isize);
        }
        // Inserting "after" the window right above the desktop puts the widget
        // between the two: above the wallpaper, below every app.
        if let Ok(above) = GetWindow(desk, GW_HWNDPREV) {
            if above != w {
                ATTACHING.store(true, Ordering::SeqCst);
                let _ = SetWindowPos(w, Some(above), 0, 0, 0, 0, FLAGS);
                ATTACHING.store(false, Ordering::SeqCst);
            }
        }
    }

    /// Runs before every move of the widget window. Any change to its place in the
    /// window stack that isn't ours (activation, a screenshot overlay or its
    /// notification handing focus back, a restore) is dropped, so nothing can
    /// lift the widget above other apps. Moving and resizing still work.
    unsafe extern "system" fn keep_down(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        if msg == WM_WINDOWPOSCHANGING && !ATTACHING.load(Ordering::SeqCst) && lparam.0 != 0 {
            let pos = &mut *(lparam.0 as *mut WINDOWPOS);
            pos.flags |= SWP_NOZORDER;
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    /// Un-minimize the widget without activating it, and put it back on the desktop.
    unsafe fn unminimize(w: HWND) {
        let _ = ShowWindow(w, SW_SHOWNOACTIVATE);
        attach(w);
    }

    unsafe extern "system" fn on_minimize(
        _hook: HWINEVENTHOOK,
        _event: u32,
        hwnd: HWND,
        object: i32,
        _child: i32,
        _thread: u32,
        _time: u32,
    ) {
        if object == OBJID_WINDOW.0 && Some(hwnd) == widget() {
            unminimize(hwnd);
        }
    }

    /// The active window changed: make sure the widget is still sitting on the
    /// desktop (a safety net behind `keep_down`).
    unsafe extern "system" fn on_foreground(
        _hook: HWINEVENTHOOK,
        _event: u32,
        _hwnd: HWND,
        _object: i32,
        _child: i32,
        _thread: u32,
        _time: u32,
    ) {
        let Some(w) = widget() else { return };
        if IsWindowVisible(w).as_bool() && !IsIconic(w).as_bool() {
            attach(w);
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
            // Refuse every z-order change but our own. (Must run on the window's
            // own thread; setup runs there.)
            let _ = SetWindowSubclass(hwnd, Some(keep_down), 1, 0);
            attach(hwnd);
            // Created hidden; show without stealing focus.
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            attach(hwnd);
        }
        // "Show desktop" minimizes the widget along with everything else: undo that
        // as soon as it happens. And whenever another window becomes active, drop
        // the widget back onto the desktop. (The hooks need a thread with a message loop.)
        std::thread::spawn(|| unsafe {
            let _minimize = SetWinEventHook(
                EVENT_SYSTEM_MINIMIZESTART,
                EVENT_SYSTEM_MINIMIZESTART,
                None,
                Some(on_minimize),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
            let _foreground = SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND,
                EVENT_SYSTEM_FOREGROUND,
                None,
                Some(on_foreground),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            );
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
        // Safety net. At sign-in Daybook can start before the shell has finished
        // building the desktop, and Explorer can restart later on: re-attach
        // whenever the desktop window changes. And if a minimize slipped past the
        // hook, undo it here.
        std::thread::spawn(|| loop {
            std::thread::sleep(std::time::Duration::from_secs(2));
            let Some(w) = widget() else { continue };
            unsafe {
                if !IsWindowVisible(w).as_bool() {
                    continue; // hidden from the tray menu
                }
                if IsIconic(w).as_bool() {
                    unminimize(w);
                } else if desktop().is_some_and(|d| GetWindowLongPtrW(w, GWLP_HWNDPARENT) != d.0 as isize) {
                    attach(w);
                }
            }
        });
    }

    /// Call after showing the widget again so it goes straight back onto the desktop.
    pub fn reset() {
        if let Some(w) = widget() {
            unsafe { attach(w) }
        }
    }
}

#[cfg(windows)]
pub use imp::{pin, reset};

#[cfg(not(windows))]
pub fn pin(_window: &tauri::WebviewWindow) {}
#[cfg(not(windows))]
pub fn reset() {}
