use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum RuntimeEdition {
    Lite,
    Full,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalInferenceRuntime {
    pub version: String,
    pub entry: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OuterManifest {
    pub schema_version: u32,
    pub runtime_id: String,
    pub target: String,
    pub runtime_edition: RuntimeEdition,
    pub archive_sha256: String,
    pub archive_size: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeManifest {
    pub schema_version: u32,
    pub runtime_id: String,
    pub target: String,
    pub runtime_edition: RuntimeEdition,
    pub local_inference: Option<LocalInferenceRuntime>,
    pub versions: RuntimeVersions,
    pub entries: RuntimeEntries,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeVersions {
    pub node: String,
    pub pnpm: String,
    pub dsh: String,
    pub local_dsh_plugin: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeEntries {
    pub node: String,
    pub dsh: String,
    pub pnpm: String,
    pub local_dsh_plugin: String,
}

#[derive(Clone, Debug)]
pub struct InstalledRuntime {
    pub root: PathBuf,
    pub manifest: RuntimeManifest,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstalledMarker {
    pub(crate) app_version: String,
    pub(crate) runtime_id: String,
    pub(crate) archive_sha256: String,
}
