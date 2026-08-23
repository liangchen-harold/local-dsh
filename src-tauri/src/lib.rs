mod control;
mod dsh;
mod error;
mod locale;
mod models;
mod runtime;

use dsh::{DshStatus, HostState};
use tauri::{Manager, RunEvent, WindowEvent, menu::Menu};

#[tauri::command]
fn dsh_status(state: tauri::State<'_, HostState>) -> DshStatus {
    state.status.lock().expect("DSH status poisoned").clone()
}

#[tauri::command]
fn restart_dsh(app: tauri::AppHandle) -> DshStatus {
    dsh::start_in_background(app.clone());
    dsh_status(app.state::<HostState>())
}

#[tauri::command]
fn startup_locale() -> Option<locale::StartupLocale> {
    locale::read_dsh_locale()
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
            startup_locale,
        ])
        .setup(|app| {
            let menu = Menu::default(app.handle())?;
            app.set_menu(menu)?;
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
