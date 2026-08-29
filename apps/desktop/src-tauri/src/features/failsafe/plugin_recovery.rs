use std::process::Command;

use tauri::{AppHandle, Manager};

use crate::{
    error::{AppError, AppResult},
    platform::dsh::{home::dsh_home, process},
    platform::runtime::{RuntimeState, safe_join},
};

use super::PluginLoadFailure;

/// 移除一个已失败的插件（failsafe 的纯领域能力）。
///
/// 用户确认后的完整恢复编排（状态上报、线程、重启 DSH）由 `app` 层驱动。
pub fn remove_failed_plugin(app: &AppHandle, failure: &PluginLoadFailure) -> AppResult<()> {
    let runtime = app
        .state::<RuntimeState>()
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
        .env("DSH_HOME", dsh_home()?)
        .env("PATH", process::prepend_path(runtime.root.join("bin"))?);
    process::hide_console(&mut command);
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
