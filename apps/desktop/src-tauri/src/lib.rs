mod db;
mod desktop_pin;
mod packaged;

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_window_state::StateFlags;

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Whether Daybook starts when you sign in to Windows.
fn autostart_enabled(app: &AppHandle) -> bool {
    if packaged::is_packaged() {
        packaged::startup_enabled()
    } else {
        app.autolaunch().is_enabled().unwrap_or(false)
    }
}

/// Turns "start with Windows" on or off and returns whether it's on now.
fn set_autostart(app: &AppHandle, on: bool) -> bool {
    if packaged::is_packaged() {
        return packaged::set_startup(on);
    }
    let al = app.autolaunch();
    let _ = if on { al.enable() } else { al.disable() };
    al.is_enabled().unwrap_or(on)
}

fn create_widget(app: &AppHandle) -> tauri::Result<()> {
    // Default spot: top-right of the main screen. Saved position/size win after that.
    let (x, y) = app
        .primary_monitor()?
        .map(|m| {
            let s = m.scale_factor();
            let size = m.size().to_logical::<f64>(s);
            (size.width - 360.0, 48.0)
        })
        .unwrap_or((100.0, 100.0));

    let widget = WebviewWindowBuilder::new(app, "widget", WebviewUrl::App("index.html?widget".into()))
        .title("Daybook widget")
        .inner_size(320.0, 440.0)
        .min_inner_size(200.0, 96.0)
        .position(x, y)
        .visible(false) // shown by desktop_pin, already at the bottom
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(true)
        .maximizable(false)
        .minimizable(false)
        .build()?;
    desktop_pin::pin(&widget);
    Ok(())
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Daybook", true, None::<&str>)?;
    let widget = CheckMenuItem::with_id(app, "widget", "Show desktop widget", true, true, None::<&str>)?;
    let autostart_on = autostart_enabled(app);
    let autostart =
        CheckMenuItem::with_id(app, "autostart", "Start with Windows", true, autostart_on, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Daybook", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &widget, &autostart, &sep, &quit])?;

    let widget_item = widget.clone();
    let autostart_item = autostart.clone();
    TrayIconBuilder::with_id("daybook")
        .icon(app.default_window_icon().cloned().expect("app icon"))
        .tooltip("Daybook")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "widget" => {
                if let Some(w) = app.get_webview_window("widget") {
                    let visible = w.is_visible().unwrap_or(false);
                    if visible {
                        let _ = w.hide();
                    } else {
                        let _ = w.show();
                        desktop_pin::reset();
                    }
                    let _ = widget_item.set_checked(!visible);
                }
            }
            "autostart" => {
                let on = set_autostart(app, !autostart_enabled(app));
                let _ = autostart_item.set_checked(on);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

/// Turn "start with Windows" on the first time a release build runs, and on
/// every later start re-point it at this exe, so moving or reinstalling Daybook
/// never leaves a startup entry aimed at a file that isn't there. (That rewrite
/// also replaces older entries that still pass `--background`.)
/// (Not in dev builds: those need the dev server running. Not in the Store
/// package either: its startup task is on from the first launch, see
/// msix/AppxManifest.xml.)
fn sync_autostart(app: &AppHandle) {
    if cfg!(debug_assertions) || packaged::is_packaged() {
        return;
    }
    let al = app.autolaunch();
    let Ok(dir) = app.path().app_config_dir() else { return };
    let marker = dir.join("autostart-initialised");
    if !marker.exists() {
        let _ = al.enable();
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(marker, b"1");
    } else if al.is_enabled().unwrap_or(false) {
        let _ = al.enable();
    }
}

/// Dev builds (`tauri dev`) get their own identifier, so they keep their own
/// daybook.db, WebView storage (sync key included) and single-instance lock.
/// With the same identifier a dev build opened the installed app's database
/// and sync settings: two apps writing one file, and a sync position left over
/// from whichever account the other one used.
fn dev_identity(context: &mut tauri::Context<tauri::Wry>) {
    if !cfg!(debug_assertions) {
        return;
    }
    let config = context.config_mut();
    config.identifier = format!("{}.dev", config.identifier);
    for window in &mut config.app.windows {
        window.title = format!("{} (dev)", window.title);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    dev_identity(&mut context);
    tauri::Builder::default()
        // Opening Daybook again just brings the existing window forward.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        // The windows don't open daybook.db themselves: `db::open_db` opens it
        // once, checks it, and registers that one connection with the plugin.
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![db::open_db, packaged::notify])
        .plugin(tauri_plugin_notification::init())
        // The startup entry has no arguments: signing in opens Daybook like a normal launch.
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        // Remember window sizes/positions (but not whether they were hidden).
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::all() & !StateFlags::VISIBLE)
                .build(),
        )
        .setup(|app| {
            let handle = app.handle();
            create_widget(handle)?;
            build_tray(handle)?;
            sync_autostart(handle);
            show_main(handle);
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the main window keeps Daybook running in the tray,
            // so the widget and reminders keep working.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .run(context)
        .expect("error while running Daybook");
}
