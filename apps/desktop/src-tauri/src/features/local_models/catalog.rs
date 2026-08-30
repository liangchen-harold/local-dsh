use std::collections::BTreeSet;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};

use super::{
    download::DownloadProgress,
    hardware,
    state::LocalModelsState,
    store,
    types::{Catalog, ModelDefinition},
};
use crate::platform::dsh::home::dsh_home;

const CATALOG_JSON: &str = include_str!(env!("DSH_MODEL_CATALOG_PATH"));

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    #[serde(flatten)]
    model: ModelDefinition,
    installed: bool,
    downloading: bool,
    total_size: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    progress: Option<DownloadProgress>,
    hardware_status: ModelHardwareStatus,
    #[serde(rename = "minimumCapacityGiB")]
    #[serde(skip_serializing_if = "Option::is_none")]
    minimum_capacity_gib: Option<u64>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ModelHardwareStatus {
    Recommended,
    Available,
    Discouraged,
    Unknown,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareRecommendation {
    pub(crate) platform: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) backend: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) capacity_metric: Option<super::types::CapacityMetric>,
    #[serde(rename = "capacityGiB")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) capacity_gib: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) recommended_model_id: Option<String>,
}

impl HardwareRecommendation {
    pub(crate) fn unavailable() -> Self {
        Self {
            platform: "unavailable".into(),
            backend: None,
            capacity_metric: None,
            capacity_gib: None,
            recommended_model_id: None,
        }
    }
}

pub struct ModelCatalogState {
    pub models: Vec<ModelStatus>,
    pub hardware: HardwareRecommendation,
}

pub(crate) fn catalog() -> AppResult<Catalog> {
    let catalog: Catalog = serde_json::from_str(CATALOG_JSON)?;
    if catalog.schema_version != 2 {
        return Err(AppError::Message(format!(
            "unsupported model catalog schema {}",
            catalog.schema_version
        )));
    }
    validate_catalog(&catalog)?;
    Ok(catalog)
}

fn validate_catalog(catalog: &Catalog) -> AppResult<()> {
    let model_ids = catalog
        .models
        .iter()
        .map(|model| model.id.as_str())
        .collect::<BTreeSet<_>>();
    if model_ids.len() != catalog.models.len() {
        return Err(AppError::Message(
            "model catalog contains duplicate model IDs".into(),
        ));
    }
    for (platform, backend, profile) in catalog.hardware_matrix.profiles() {
        let mut capacities = BTreeSet::new();
        for tier in &profile.tiers {
            if tier.min_capacity_gib == 0 || !capacities.insert(tier.min_capacity_gib) {
                return Err(AppError::Message(format!(
                    "invalid or duplicate {platform}/{backend} hardware capacity {}",
                    tier.min_capacity_gib
                )));
            }
            if !tier.models.contains_key(&tier.recommended_model_id) {
                return Err(AppError::Message(format!(
                    "recommended model {} is unavailable in {platform}/{backend} {} GiB tier",
                    tier.recommended_model_id, tier.min_capacity_gib
                )));
            }
            for (model_id, model_profile) in &tier.models {
                if !model_ids.contains(model_id.as_str()) {
                    return Err(AppError::Message(format!(
                        "unknown model {model_id} in {platform}/{backend} hardware matrix"
                    )));
                }
                if model_profile.context_window == 0 {
                    return Err(AppError::Message(format!(
                        "model {model_id} has an empty context window in {platform}/{backend} {} GiB tier",
                        tier.min_capacity_gib
                    )));
                }
            }
        }
    }
    Ok(())
}

pub(crate) fn find_model(id: &str) -> AppResult<ModelDefinition> {
    catalog()?
        .models
        .into_iter()
        .find(|model| model.id == id)
        .ok_or_else(|| AppError::Message(format!("unknown model: {id}")))
}

pub fn model_catalog(app: &AppHandle) -> AppResult<ModelCatalogState> {
    super::require_local_inference(app)?;
    let catalog = catalog()?;
    let hardware = hardware::resolve_hardware(&catalog);
    let home = dsh_home()?;
    let state = app.state::<LocalModelsState>();
    let downloading = state.downloads.lock().expect("download state poisoned");
    let progress = state
        .download_progress
        .lock()
        .expect("download progress state poisoned");
    let models = catalog
        .models
        .into_iter()
        .map(|model| {
            let installed = store::installation_valid(&home, &model);
            let is_downloading = downloading.contains_key(&model.id);
            let total_size = model.files.iter().map(|file| file.size).sum();
            let current_progress = progress.get(&model.id).cloned();
            let hardware_status = if !hardware.known {
                ModelHardwareStatus::Unknown
            } else if hardware.recommended_model_id.as_deref() == Some(&model.id) {
                ModelHardwareStatus::Recommended
            } else if hardware.model_profiles.contains_key(&model.id) {
                ModelHardwareStatus::Available
            } else {
                ModelHardwareStatus::Discouraged
            };
            let minimum_capacity_gib = hardware.minimum_capacity_by_model.get(&model.id).copied();
            ModelStatus {
                model,
                installed,
                downloading: is_downloading,
                total_size,
                progress: current_progress,
                hardware_status,
                minimum_capacity_gib,
            }
        })
        .collect();
    Ok(ModelCatalogState {
        models,
        hardware: hardware.recommendation,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_has_hugging_face_and_modelscope_sources() {
        let catalog = catalog().expect("parse embedded model catalog");
        assert!(!catalog.models.is_empty());
        for model in catalog.models {
            for file in model.files {
                assert!(
                    file.sources
                        .hugging_face
                        .starts_with("https://huggingface.co/")
                );
                assert!(
                    file.sources
                        .model_scope
                        .starts_with("https://modelscope.cn/")
                );
            }
        }
    }
}
