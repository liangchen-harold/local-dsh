use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// 模型 catalog 及其硬件矩阵的共享类型。
///
/// 这些类型被 catalog / hardware / store / download / llama 各子模块共同使用，
/// 属于 `features/local_models` 领域的公共词汇表。
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub(crate) schema_version: u32,
    pub(crate) models: Vec<ModelDefinition>,
    pub(crate) hardware_matrix: HardwareMatrix,
}

#[derive(Clone, Debug, Deserialize)]
pub struct HardwareMatrix {
    pub(crate) macos: BTreeMap<String, HardwareProfile>,
    pub(crate) windows: BTreeMap<String, HardwareProfile>,
    pub(crate) linux: BTreeMap<String, HardwareProfile>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareProfile {
    pub(crate) capacity_metric: CapacityMetric,
    pub(crate) tiers: Vec<HardwareTier>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub enum CapacityMetric {
    #[serde(rename = "unifiedMemoryGiB")]
    UnifiedMemoryGiB,
    #[serde(rename = "dedicatedVramGiB")]
    DedicatedVramGiB,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareTier {
    #[serde(rename = "minCapacityGiB")]
    pub(crate) min_capacity_gib: u64,
    pub(crate) recommended_model_id: String,
    pub(crate) models: BTreeMap<String, ModelRuntimeProfile>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRuntimeProfile {
    pub(crate) context_window: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDefinition {
    pub id: String,
    pub label: String,
    pub description: String,
    pub alias: String,
    pub(crate) files: Vec<ModelFile>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFile {
    pub(crate) role: String,
    pub(crate) file_name: String,
    pub(crate) source_file_name: String,
    pub(crate) sources: ModelFileSources,
    pub(crate) size: u64,
    pub(crate) sha256: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFileSources {
    pub(crate) hugging_face: String,
    pub(crate) model_scope: String,
}
