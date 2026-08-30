mod app;
mod error;
mod features;
mod platform;

use std::{process::Command, sync::Mutex};

#[cfg(not(target_os = "windows"))]
use tauri::{
    AppHandle, Runtime as TauriRuntime,
    menu::{AboutMetadata, HELP_SUBMENU_ID, Menu, MenuBuilder, SubmenuBuilder, WINDOW_SUBMENU_ID},
};
use tauri::{Manager, RunEvent, State, WindowEvent};

use crate::app::control_bridge::ControlBridgeState;
use crate::features::failsafe::FailsafeState;
use crate::features::local_models::LocalModelsState;
use crate::platform::dsh::{state::DshState, types::DshStatus};
#[cfg(not(target_os = "windows"))]
use crate::platform::runtime;
use crate::platform::runtime::RuntimeState;

#[tauri::command]
fn dsh_status(state: State<'_, DshState>) -> DshStatus {
    state.status.lock().expect("DSH status poisoned").clone()
}

#[tauri::command]
fn restart_dsh(app: tauri::AppHandle) -> DshStatus {
    app::startup::start_in_background(app.clone());
    dsh_status(app.state::<DshState>())
}

#[tauri::command]
fn recover_failed_plugin(app: tauri::AppHandle) -> Result<DshStatus, String> {
    app::startup::recover_failed_plugin(app).map_err(|error| error.to_string())
}

#[tauri::command]
fn startup_locale() -> Option<crate::platform::locale::StartupLocale> {
    crate::platform::locale::read_dsh_locale()
}

#[tauri::command]
fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let result = open_external_url_inner(&url);
    if let Err(error) = &result {
        crate::platform::diagnostics::record(&app, "external link", error);
    }
    result
}

fn open_external_url_inner(value: &str) -> Result<(), String> {
    let url = url::Url::parse(value).map_err(|error| format!("invalid external URL: {error}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("only HTTP and HTTPS links can be opened externally".into());
    }
    let mut command = external_browser_command(url.as_str());
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("open external URL: {error}"))
}

#[tauri::command]
fn record_client_error(app: tauri::AppHandle, message: String) {
    const MAX_MESSAGE_LEN: usize = 8 * 1024;
    let message = message.chars().take(MAX_MESSAGE_LEN).collect::<String>();
    crate::platform::diagnostics::record(&app, "webview", &message);
}

#[cfg(target_os = "macos")]
fn external_browser_command(url: &str) -> Command {
    let mut command = Command::new("open");
    command.arg(url);
    command
}

#[cfg(target_os = "windows")]
fn external_browser_command(url: &str) -> Command {
    let mut command = Command::new("rundll32.exe");
    command.arg("url.dll,FileProtocolHandler").arg(url);
    command
}

#[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
fn external_browser_command(url: &str) -> Command {
    let mut command = Command::new("xdg-open");
    command.arg(url);
    command
}

#[cfg(not(target_os = "windows"))]
fn application_menu<R: TauriRuntime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let config = app.config();
    let product_name = config.product_name.as_deref().unwrap_or("Local DSH");
    let about = AboutMetadata {
        name: Some(product_name.to_owned()),
        version: Some(runtime::APP_BUILD_VERSION.to_owned()),
        copyright: config.bundle.copyright.clone(),
        authors: config
            .bundle
            .publisher
            .clone()
            .map(|publisher| vec![publisher]),
        icon: app.default_window_icon().cloned(),
        ..Default::default()
    };

    #[cfg(target_os = "macos")]
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()?;
    #[cfg(not(target_os = "macos"))]
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "Window")
        .minimize()
        .maximize()
        .close_window()
        .build()?;

    #[cfg(target_os = "macos")]
    let help = SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, "Help").build()?;
    #[cfg(not(target_os = "macos"))]
    let help = SubmenuBuilder::with_id(app, HELP_SUBMENU_ID, "Help")
        .about_with_text(format!("About {product_name}"), Some(about.clone()))
        .build()?;

    let mut menu = MenuBuilder::new(app);
    #[cfg(target_os = "macos")]
    {
        let application = SubmenuBuilder::new(app, product_name)
            .about_with_text(format!("About {product_name}"), Some(about))
            .separator()
            .services()
            .separator()
            .hide_with_text(format!("Hide {product_name}"))
            .hide_others()
            .separator()
            .quit_with_text(format!("Quit {product_name}"))
            .build()?;
        menu = menu.item(&application);
    }
    #[cfg(not(any(
        target_os = "linux",
        target_os = "dragonfly",
        target_os = "freebsd",
        target_os = "netbsd",
        target_os = "openbsd"
    )))]
    {
        #[cfg(target_os = "macos")]
        let file = SubmenuBuilder::new(app, "File").close_window().build()?;
        #[cfg(not(target_os = "macos"))]
        let file = SubmenuBuilder::new(app, "File")
            .close_window()
            .quit()
            .build()?;
        menu = menu.item(&file);
    }
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    menu = menu.item(&edit);
    #[cfg(target_os = "macos")]
    {
        let view = SubmenuBuilder::new(app, "View").fullscreen().build()?;
        menu = menu.item(&view);
    }
    menu.item(&window).item(&help).build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(DshState::default())
        .manage(RuntimeState::default())
        .manage(LocalModelsState::default())
        .manage(ControlBridgeState::default())
        .manage(Mutex::new(FailsafeState::default()))
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, WindowEvent::CloseRequested { .. }) {
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            dsh_status,
            restart_dsh,
            recover_failed_plugin,
            startup_locale,
            open_external_url,
            record_client_error,
        ])
        .setup(|app| {
            crate::platform::diagnostics::record(app.handle(), "desktop", "Local DSH started");
            #[cfg(not(target_os = "windows"))]
            {
                let menu = application_menu(app.handle())?;
                app.set_menu(menu)?;
            }
            app::startup::start_in_background(app.handle().clone());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build Local DSH");

    app.run(|app, event| {
        if matches!(event, RunEvent::Exit | RunEvent::ExitRequested { .. }) {
            app::lifecycle::stop_all(app);
        }
    });
}
