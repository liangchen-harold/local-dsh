use std::{process::Child, sync::Mutex};

use tauri::{AppHandle, Emitter};

use super::types::DshStatus;

pub struct DshState {
    pub status: Mutex<DshStatus>,
    pub dsh_child: Mutex<Option<Child>>,
    pub startup_lifecycle: Mutex<()>,
}

impl Default for DshState {
    fn default() -> Self {
        Self {
            status: Mutex::new(DshStatus::new("preparing", None)),
            dsh_child: Mutex::new(None),
            startup_lifecycle: Mutex::new(()),
        }
    }
}

impl DshState {
    pub fn set_status(&self, app: &AppHandle, status: DshStatus) {
        *self.status.lock().expect("DSH status poisoned") = status.clone();
        let _ = app.emit("dsh-status", &status);
    }
}
