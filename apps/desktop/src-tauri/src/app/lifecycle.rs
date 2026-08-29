use tauri::{AppHandle, Manager};

use crate::{
    app::control_bridge::ControlBridgeState,
    features::local_models::{LocalModelsState, shutdown_llama},
    platform::dsh::process,
};

/// 应用退出时的跨领域清理，按明确顺序执行：
/// 取消下载 → 停止 DSH → 停止 llama.cpp → 停止 Control Bridge。
pub fn stop_all(app: &AppHandle) {
    for cancel in app
        .state::<LocalModelsState>()
        .downloads
        .lock()
        .expect("download state poisoned")
        .values()
    {
        cancel.cancel();
    }
    process::stop_dsh(app);
    shutdown_llama(app);
    if let Some(bridge) = app
        .state::<ControlBridgeState>()
        .control_bridge
        .lock()
        .expect("control bridge state poisoned")
        .take()
    {
        bridge.stop();
    }
}
