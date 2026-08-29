use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::platform::dsh::home::dsh_home;

use super::types::ModelDefinition;

pub(crate) fn model_dir(home: &Path, id: &str) -> PathBuf {
    home.join("models").join(id)
}

fn selection_path(home: &Path) -> PathBuf {
    home.join("models").join("local-dsh-selection.json")
}

fn read_model_selection(home: &Path) -> Option<ModelSelection> {
    let data = fs::read(selection_path(home)).ok()?;
    let selection = serde_json::from_slice::<ModelSelection>(&data).ok()?;
    (selection.schema_version == 1).then_some(selection)
}

pub fn legacy_selected_model_id() -> Option<String> {
    read_model_selection(&dsh_home().ok()?).map(|selection| selection.model_id)
}

pub(crate) fn installation_valid(home: &Path, model: &ModelDefinition) -> bool {
    let directory = model_dir(home, &model.id);
    let marker = directory.join("installation.json");
    let Ok(data) = fs::read(marker) else {
        return false;
    };
    let Ok(installation) = serde_json::from_slice::<ModelInstallation>(&data) else {
        return false;
    };
    installation.schema_version == 1
        && installation.model_id == model.id
        && model.files.iter().all(|file| {
            let path = directory.join(&file.file_name);
            path.metadata()
                .is_ok_and(|metadata| metadata.is_file() && metadata.len() == file.size)
                && installation.files.iter().any(|installed| {
                    installed.role == file.role
                        && installed.file_name == file.file_name
                        && installed.size == file.size
                        && installed.sha256 == file.sha256
                })
        })
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ModelInstallation {
    pub(crate) schema_version: u32,
    pub(crate) model_id: String,
    pub(crate) installed_at_unix: u64,
    pub(crate) files: Vec<InstalledFile>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelSelection {
    schema_version: u32,
    model_id: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InstalledFile {
    pub(crate) role: String,
    pub(crate) file_name: String,
    pub(crate) size: u64,
    pub(crate) sha256: String,
}
