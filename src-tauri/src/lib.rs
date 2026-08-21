mod dsh;
mod error;
mod models;
mod runtime;

use dsh::{DshStatus, HostState};
use tauri::{
    Manager, RunEvent, WindowEvent,
    menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem},
};

#[tauri::command]
fn dsh_status(state: tauri::State<'_, HostState>) -> DshStatus {
    state.status.lock().expect("DSH status poisoned").clone()
}

#[tauri::command]
fn restart_dsh(app: tauri::AppHandle) -> DshStatus {
    dsh::start_in_background(app.clone());
    dsh_status(app.state::<HostState>())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(HostState::default())
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, WindowEvent::CloseRequested { .. }) {
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            dsh_status,
            restart_dsh,
            models::model_catalog,
            models::start_model_download,
            models::cancel_model_download,
            models::llama_status,
            models::start_llama,
            models::stop_llama,
        ])
        .setup(|app| {
            let models_item =
                MenuItem::with_id(app, "models", "本地模型…", true, Some("CmdOrCtrl+Shift+M"))?;
            let menu = Menu::default(app.handle())?;
            let app_menu = menu
                .items()?
                .into_iter()
                .find_map(|item| match item {
                    MenuItemKind::Submenu(submenu) => Some(submenu),
                    _ => None,
                })
                .ok_or_else(|| std::io::Error::other("default application menu is missing"))?;
            let separator = PredefinedMenuItem::separator(app)?;
            #[cfg(target_os = "macos")]
            app_menu.insert_items(&[&models_item, &separator], 2)?;
            #[cfg(not(target_os = "macos"))]
            app_menu.prepend_items(&[&models_item, &separator])?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| {
                if event.id() == "models" {
                    if let Some(window) = app.get_webview_window("models") {
                        let _ = window.show();
                        let _ = window.set_focus();
                    }
                }
            });
            dsh::start_in_background(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build Local DSH");

    app.run(|app, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            dsh::stop_all(app);
        }
    });
}
