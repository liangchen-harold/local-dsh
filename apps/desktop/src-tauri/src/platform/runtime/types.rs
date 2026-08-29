use std::path::PathBuf;

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OuterManifest {
    pub schema_version: u32,
    pub runtime_id: String,
    pub target: String,
    pub archive_sha256: String,
    pub archive_size: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeManifest {
    pub schema_version: u32,
    pub runtime_id: String,
    pub target: String,
    pub versions: RuntimeVersions,
    pub entries: RuntimeEntries,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeVersions {
    pub node: String,
    pub pnpm: String,
    pub dsh: String,
    pub llama_cpp: String,
    pub local_dsh_plugin: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeEntries {
    pub node: String,
    pub dsh: String,
    pub pnpm: String,
    pub llama_server: String,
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
