pub(crate) mod catalog;
pub(crate) mod download;
pub(crate) mod hardware;
pub(crate) mod llama;
pub(crate) mod state;
pub(crate) mod store;
pub mod types;

use tauri::{AppHandle, Manager};

use crate::{
    error::{AppError, AppResult},
    platform::runtime::{LocalInferenceRuntime, RuntimeState},
};

pub use catalog::{HardwareRecommendation, ModelStatus, model_catalog};
pub use download::{cancel_model_download, start_model_download};
pub use llama::{LlamaStatus, ensure_llama, llama_status, shutdown_llama};
pub use state::LocalModelsState;
pub use store::legacy_selected_model_id;

pub(crate) fn require_local_inference(app: &AppHandle) -> AppResult<LocalInferenceRuntime> {
    app.state::<RuntimeState>()
        .runtime
        .lock()
        .expect("runtime state poisoned")
        .as_ref()
        .and_then(|runtime| runtime.manifest.local_inference.clone())
        .ok_or(AppError::LocalInferenceUnavailable)
}
