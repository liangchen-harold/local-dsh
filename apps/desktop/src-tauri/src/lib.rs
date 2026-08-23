mod control;
mod dsh;
mod error;
mod locale;
mod models;
mod runtime;

use dsh::{DshStatus, HostState};
#[cfg(not(target_os = "windows"))]
use tauri::{
    AppHandle, Runtime as TauriRuntime,
    menu::{AboutMetadata, HELP_SUBMENU_ID, Menu, MenuBuilder, SubmenuBuilder, WINDOW_SUBMENU_ID},
};
use tauri::{Manager, RunEvent, WindowEvent};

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
            #[cfg(not(target_os = "windows"))]
            {
                let menu = application_menu(app.handle())?;
                app.set_menu(menu)?;
            }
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
