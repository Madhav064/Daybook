//! Running as a Microsoft Store (MSIX) package.
//!
//! The Store build is the same exe in an MSIX package (see scripts/msix.ps1).
//! Two things work differently there:
//!
//! - **Start with Windows.** A packaged app's registry writes go to its own
//!   private copy of the registry, so the usual "Run" entry would do nothing.
//!   The package declares a startup task instead (`DaybookStartup` in
//!   msix/AppxManifest.xml), switched on and off here.
//! - **Notifications.** Windows shows a packaged app's notifications only
//!   under the package's own app ID, not under "app.daybook.desktop".
//!
//! Outside a package (the GitHub installer, dev builds) nothing here applies.

use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

/// Must match `TaskId` in msix/AppxManifest.xml.
#[cfg(windows)]
const STARTUP_TASK_ID: &str = "DaybookStartup";

/// The package's app ID ("<package family name>!Daybook"), or None when
/// Daybook isn't running from a package.
#[cfg(windows)]
pub fn app_user_model_id() -> Option<String> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::Storage::Packaging::Appx::GetCurrentApplicationUserModelId;

    let mut len = 0u32;
    // Fails with "insufficient buffer" and sets `len` when packaged, or with
    // "no package" and leaves it 0 when not.
    unsafe {
        let _ = GetCurrentApplicationUserModelId(&mut len, None);
    }
    if len == 0 {
        return None;
    }
    let mut buf = vec![0u16; len as usize];
    let result = unsafe { GetCurrentApplicationUserModelId(&mut len, Some(PWSTR(buf.as_mut_ptr()))) };
    if result != ERROR_SUCCESS {
        return None;
    }
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16(&buf[..end]).ok()
}

#[cfg(not(windows))]
pub fn app_user_model_id() -> Option<String> {
    None
}

pub fn is_packaged() -> bool {
    app_user_model_id().is_some()
}

/// Whether the package's startup task is on.
#[cfg(windows)]
pub fn startup_enabled() -> bool {
    use windows::ApplicationModel::{StartupTask, StartupTaskState};
    let state = StartupTask::GetAsync(&STARTUP_TASK_ID.into()).and_then(|op| op.join()).and_then(|t| t.State());
    matches!(state, Ok(StartupTaskState::Enabled | StartupTaskState::EnabledByPolicy))
}

/// Turns the startup task on or off and returns whether it's on now. It stays
/// off if the user turned Daybook off in Windows' Startup apps settings: only
/// they can turn it back on there.
#[cfg(windows)]
pub fn set_startup(on: bool) -> bool {
    use windows::ApplicationModel::StartupTask;
    if let Ok(task) = StartupTask::GetAsync(&STARTUP_TASK_ID.into()).and_then(|op| op.join()) {
        let _ = if on { task.RequestEnableAsync().and_then(|op| op.join()).map(|_| ()) } else { task.Disable() };
    }
    startup_enabled()
}

#[cfg(not(windows))]
pub fn startup_enabled() -> bool {
    false
}

#[cfg(not(windows))]
pub fn set_startup(_on: bool) -> bool {
    false
}

/// Shows a notification (reminders). In the Store package it's sent under
/// the package's app ID; otherwise through the notification plugin, as before.
#[tauri::command]
pub fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    #[cfg(windows)]
    if let Some(id) = app_user_model_id() {
        return tauri_winrt_notification::Toast::new(&id)
            .title(&title)
            .text1(&body)
            .sound(None) // silent, like the plugin's notifications
            .show()
            .map_err(|e| e.to_string());
    }
    app.notification().builder().title(title).body(body).show().map_err(|e| e.to_string())
}
