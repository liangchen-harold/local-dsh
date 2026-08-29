mod plugin_load_failure;
mod plugin_recovery;

use std::sync::Mutex;

pub use plugin_load_failure::{PluginLoadFailure, detect_plugin_load_failure};
pub use plugin_recovery::recover_failed_plugin;

#[derive(Default)]
pub struct FailsafeState {
    pub pending_plugin_recovery: Option<PluginLoadFailure>,
    pub recovery_in_progress: bool,
}

pub fn clear(state: &Mutex<FailsafeState>) {
    let mut state = state.lock().expect("failsafe state poisoned");
    state.pending_plugin_recovery = None;
    state.recovery_in_progress = false;
}
