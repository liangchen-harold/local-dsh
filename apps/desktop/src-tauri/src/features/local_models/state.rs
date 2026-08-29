use std::{collections::HashMap, fs::File, sync::Mutex};

use tokio_util::sync::CancellationToken;

use super::{download::DownloadProgress, llama::LlamaStatus};

/// Local Models 领域的可变状态。
///
/// 由 `lib.rs` 通过 Tauri `manage` 注册；下载任务、llama 进程、租约与状态全部归属
/// 本领域，不再依赖任何全局 `HostState`。
pub struct LocalModelsState {
    pub llama_child: Mutex<Option<std::process::Child>>,
    pub llama_lifecycle: Mutex<()>,
    pub llama_lease_lock: Mutex<Option<File>>,
    pub llama_owner_id: String,
    /// 单次桌面 Host 生命周期内生成一次，同时供 llama-server 与 DSH 启动流程使用。
    pub llama_api_key: String,
    pub downloads: Mutex<HashMap<String, CancellationToken>>,
    pub download_progress: Mutex<HashMap<String, DownloadProgress>>,
    pub llama_status: Mutex<LlamaStatus>,
}

impl Default for LocalModelsState {
    fn default() -> Self {
        Self {
            llama_child: Mutex::new(None),
            llama_lifecycle: Mutex::new(()),
            llama_lease_lock: Mutex::new(None),
            llama_owner_id: format!(
                "{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos()
            ),
            llama_api_key: crate::platform::rand::random_token("llama.cpp API")
                .expect("generate local models token"),
            downloads: Mutex::new(HashMap::new()),
            download_progress: Mutex::new(HashMap::new()),
            llama_status: Mutex::new(LlamaStatus::stopped()),
        }
    }
}
