use std::sync::Mutex;

use super::types::InstalledRuntime;

/// 已安装 runtime 的可变状态，由 `lib.rs` 注册。
pub struct RuntimeState {
    pub runtime: Mutex<Option<InstalledRuntime>>,
}

impl Default for RuntimeState {
    fn default() -> Self {
        Self {
            runtime: Mutex::new(None),
        }
    }
}
