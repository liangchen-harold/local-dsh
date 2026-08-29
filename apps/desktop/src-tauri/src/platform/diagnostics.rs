use std::{
    fs::{self, OpenOptions},
    io::Write,
    time::{SystemTime, UNIX_EPOCH},
};

use tauri::{AppHandle, Manager};

/// Records desktop-host diagnostics separately from DSH and llama-server output.
///
/// Logging must never affect the application flow: callers intentionally ignore
/// any failure here, since storage may itself be unavailable while reporting an
/// error.
pub fn record(app: &AppHandle, source: &str, detail: &str) {
    let Ok(app_data) = app.path().app_local_data_dir() else {
        return;
    };
    let logs = app_data.join("logs");
    if fs::create_dir_all(&logs).is_err() {
        return;
    }
    let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(logs.join("desktop.log"))
    else {
        return;
    };
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default();
    let detail = detail.replace(['\r', '\n'], " ");
    let _ = writeln!(file, "[{timestamp}] {source}: {detail}");
}
