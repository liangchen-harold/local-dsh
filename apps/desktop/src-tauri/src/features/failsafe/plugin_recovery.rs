use std::{process::Command, thread};

use tauri::{AppHandle, Manager};

use crate::{
    dsh::{DshStatus, HostState},
    error::{AppError, AppResult},
    runtime::safe_join,
};

use super::PluginLoadFailure;

pub fn recover_failed_plugin(app: AppHandle) -> AppResult<DshStatus> {
    let failure = {
        let state = app.state::<HostState>();
        let mut failsafe = state.failsafe.lock().expect("failsafe state poisoned");
        if failsafe.recovery_in_progress {
            return Err(AppError::Message("插件恢复已在进行中。".into()));
        }
        let failure = failsafe
            .pending_plugin_recovery
            .clone()
            .ok_or_else(|| AppError::Message("没有可恢复的插件启动失败。".into()))?;
        failsafe.recovery_in_progress = true;
        failure
    };

    let status = DshStatus::new(
        "recovering",
        Some(format!("正在移除插件 {}…", failure.package_name)),
    );
    crate::dsh::set_status(&app, status.clone());

    thread::spawn(move || {
        let state = app.state::<HostState>();
        let _lifecycle = state
            .startup_lifecycle
            .lock()
            .expect("DSH startup lifecycle poisoned");
        match remove_plugin(&app, &failure) {
            Ok(()) => {
                crate::diagnostics::record(
                    &app,
                    "plugin failsafe",
                    &format!(
                        "removed {} after startup load failure",
                        failure.package_name
                    ),
                );
                super::clear(&state.failsafe);
                crate::dsh::start_and_report(&app);
            }
            Err(error) => {
                let message = format!("无法移除插件 {}：{error}", failure.package_name);
                crate::diagnostics::record(&app, "plugin failsafe", &message);
                let mut failsafe = state.failsafe.lock().expect("failsafe state poisoned");
                failsafe.recovery_in_progress = false;
                failsafe.pending_plugin_recovery = Some(failure.clone());
                drop(failsafe);
                crate::dsh::set_status(
                    &app,
                    DshStatus::with_recovery("failed", Some(message), failure),
                );
            }
        }
    });

    Ok(status)
}

fn remove_plugin(app: &AppHandle, failure: &PluginLoadFailure) -> AppResult<()> {
    let runtime = app
        .state::<HostState>()
        .runtime
        .lock()
        .expect("runtime state poisoned")
        .clone()
        .ok_or_else(|| {
            AppError::Message("DSH runtime is unavailable for plugin recovery.".into())
        })?;
    let node = safe_join(&runtime.root, &runtime.manifest.entries.node)?;
    let dsh = safe_join(&runtime.root, &runtime.manifest.entries.dsh)?;
    let mut command = Command::new(&node);
    command
        .arg(&dsh)
        .arg("plugin")
        .arg("--profile")
        .arg("local-dsh")
        .arg("remove")
        .arg("--")
        .arg(&failure.package_name)
        .env("DSH_HOME", crate::models::dsh_home()?)
        .env("PATH", crate::dsh::prepend_path(runtime.root.join("bin"))?);
    crate::dsh::hide_console(&mut command);
    let output = command
        .output()
        .map_err(|error| AppError::io("remove failed DSH plugin", &node, error))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    let detail = if !stderr.is_empty() { stderr } else { stdout };
    Err(AppError::Message(if detail.is_empty() {
        format!("命令退出码 {}", output.status)
    } else {
        truncate_detail(detail)
    }))
}

fn truncate_detail(detail: String) -> String {
    const MAX_DETAIL_LENGTH: usize = 8 * 1024;
    if detail.chars().count() <= MAX_DETAIL_LENGTH {
        return detail;
    }
    format!(
        "{}…",
        detail.chars().take(MAX_DETAIL_LENGTH).collect::<String>()
    )
}
