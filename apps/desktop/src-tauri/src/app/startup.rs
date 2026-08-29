use std::{sync::Mutex, thread};

use tauri::{AppHandle, Manager};

use crate::{
    error::{AppError, AppResult},
    features::failsafe::{self, FailsafeState},
    features::local_models::LocalModelsState,
    platform::dsh::{
        process,
        state::DshState,
        types::{DshStartupError, DshStatus},
    },
};

/// 在后台线程启动 DSH，并把状态上报到 `DshState`。
pub fn start_in_background(app: AppHandle) {
    let state = app.state::<DshState>();
    state.set_status(&app, DshStatus::new("preparing", None));
    thread::spawn(move || {
        let state = app.state::<DshState>();
        let _lifecycle = state
            .startup_lifecycle
            .lock()
            .expect("DSH startup lifecycle poisoned");
        start_and_report(&app);
    });
}

/// 保持已确认的启动顺序：runtime → profile → Control Bridge → DSH；
/// 失败时由 `app` 把中性错误交给 `features/failsafe` 识别并上报状态。
pub(crate) fn start_and_report(app: &AppHandle) {
    // 每次启动都清空上次的可恢复目标；识别到新失败时重新写入。
    failsafe::clear(&app.state::<Mutex<FailsafeState>>());
    let llama_api_key = app.state::<LocalModelsState>().llama_api_key.clone();
    let result = (|| -> Result<(), DshStartupError> {
        // 启动前清理旧 DSH 进程（app 编排）。
        process::stop_dsh(app);
        // runtime → profile → Control Bridge → DSH
        let runtime = crate::platform::runtime::install_for_app(app, || {
            app.state::<DshState>()
                .set_status(app, DshStatus::new("installing", None));
        })?;
        crate::platform::dsh::profile::ensure_desktop_profile(&runtime)?;
        let bridge = crate::app::control_bridge::ensure_started(app)?;
        process::launch_dsh(app, &runtime, &llama_api_key, &bridge.url, &bridge.token)
    })();
    if let Err(error) = result {
        crate::platform::diagnostics::record(app, "DSH startup", &error.to_string());
        let state = app.state::<DshState>();
        match error {
            DshStartupError::Failed {
                message,
                startup_log,
                exited,
            } => {
                let failure = exited
                    .then(|| failsafe::detect_plugin_load_failure(&startup_log))
                    .flatten();
                match failure {
                    Some(failure) => {
                        let pending = app.state::<Mutex<FailsafeState>>();
                        let mut pending = pending.lock().expect("failsafe state poisoned");
                        if !pending.recovery_in_progress {
                            pending.pending_plugin_recovery = Some(failure.clone());
                        }
                        drop(pending);
                        state.set_status(
                            app,
                            DshStatus::with_recovery("failed", Some(message), failure.into()),
                        );
                    }
                    None => state.set_status(
                        app,
                        DshStatus::with_startup_log(
                            "failed",
                            Some(message),
                            process::startup_report_with_profile_context(startup_log),
                        ),
                    ),
                }
            }
            DshStartupError::Other(error) => {
                let message = error.to_string();
                state.set_status(
                    app,
                    DshStatus::with_startup_log(
                        "failed",
                        Some(message.clone()),
                        process::startup_report_with_profile_context(message),
                    ),
                );
            }
        }
    }
}

/// 用户确认后的插件失败恢复编排：移除插件、清除 failsafe 状态并重启 DSH。
pub fn recover_failed_plugin(app: AppHandle) -> AppResult<DshStatus> {
    let failure = {
        let state = app.state::<Mutex<FailsafeState>>();
        let mut failsafe = state.lock().expect("failsafe state poisoned");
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
    app.state::<DshState>().set_status(&app, status.clone());

    thread::spawn(move || {
        let state = app.state::<DshState>();
        let _lifecycle = state
            .startup_lifecycle
            .lock()
            .expect("DSH startup lifecycle poisoned");
        match failsafe::remove_failed_plugin(&app, &failure) {
            Ok(()) => {
                crate::platform::diagnostics::record(
                    &app,
                    "plugin failsafe",
                    &format!(
                        "removed {} after startup load failure",
                        failure.package_name
                    ),
                );
                failsafe::clear(&app.state::<Mutex<FailsafeState>>());
                start_and_report(&app);
            }
            Err(error) => {
                let message = format!("无法移除插件 {}：{error}", failure.package_name);
                crate::platform::diagnostics::record(&app, "plugin failsafe", &message);
                let failsafe = app.state::<Mutex<FailsafeState>>();
                let mut failsafe = failsafe.lock().expect("failsafe state poisoned");
                failsafe.recovery_in_progress = false;
                failsafe.pending_plugin_recovery = Some(failure.clone());
                drop(failsafe);
                app.state::<DshState>().set_status(
                    &app,
                    DshStatus::with_recovery("failed", Some(message), failure.into()),
                );
            }
        }
    });

    Ok(status)
}
