pub mod state;
pub mod types;

pub use state::RuntimeState;
pub use types::{
    InstalledRuntime, LocalInferenceRuntime, OuterManifest, RuntimeEdition, RuntimeManifest,
};

use std::{
    fs::{self, File, OpenOptions},
    io::Cursor,
    path::{Component, Path, PathBuf},
};

use flate2::read::GzDecoder;
use fs2::FileExt;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};

use types::InstalledMarker;

const ARCHIVE: &[u8] = include_bytes!(env!("DSH_RUNTIME_ARCHIVE_PATH"));
const OUTER_MANIFEST: &str = include_str!(env!("DSH_RUNTIME_MANIFEST_PATH"));
pub const APP_BUILD_VERSION: &str = env!("LOCAL_DSH_BUILD_VERSION");

/// 为应用安装内置 runtime 并写入 [`RuntimeState`]（runtime 平台能力）。
///
/// `on_install` 由调用方（`app` 层）提供，用于安装期间的状态上报。
pub fn install_for_app(app: &AppHandle, on_install: impl FnOnce()) -> AppResult<InstalledRuntime> {
    let app_data = app
        .path()
        .app_local_data_dir()
        .map_err(|error| AppError::Message(format!("resolve app local data directory: {error}")))?;
    let runtime = install(&app_data, on_install)?;
    *app.state::<RuntimeState>()
        .runtime
        .lock()
        .expect("runtime state poisoned") = Some(runtime.clone());
    Ok(runtime)
}

struct InstallLock(File);

impl Drop for InstallLock {
    fn drop(&mut self) {
        let _ = FileExt::unlock(&self.0);
    }
}

pub fn install(app_local_data: &Path, on_install: impl FnOnce()) -> AppResult<InstalledRuntime> {
    let outer: OuterManifest = serde_json::from_str(OUTER_MANIFEST)?;
    if outer.schema_version != 2 {
        return Err(AppError::Message(format!(
            "unsupported runtime archive schema {}",
            outer.schema_version
        )));
    }
    if ARCHIVE.len() as u64 != outer.archive_size {
        return Err(AppError::Message(
            "embedded runtime archive size does not match manifest".into(),
        ));
    }
    let runtimes = app_local_data.join("runtime");
    fs::create_dir_all(&runtimes)
        .map_err(|error| AppError::io("create runtime directory", &runtimes, error))?;
    let lock_path = runtimes.join("install.lock");
    let lock_file = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(|error| AppError::io("open runtime install lock", &lock_path, error))?;
    lock_file
        .lock_exclusive()
        .map_err(|error| AppError::io("lock runtime installation", &lock_path, error))?;
    let _lock = InstallLock(lock_file);

    let destination = runtimes.join(&outer.runtime_id);
    if is_complete(&destination, &outer)? {
        if let Ok(installed) = load_installed(destination.clone(), &outer) {
            return Ok(installed);
        }
    }

    on_install();
    let actual_sha = format!("{:x}", Sha256::digest(ARCHIVE));
    if actual_sha != outer.archive_sha256 {
        return Err(AppError::Message(
            "embedded runtime archive checksum does not match manifest".into(),
        ));
    }

    let partial = runtimes.join(format!(
        ".partial-{}-{}",
        outer.runtime_id,
        std::process::id()
    ));
    if partial.exists() {
        fs::remove_dir_all(&partial)
            .map_err(|error| AppError::io("remove stale partial runtime", &partial, error))?;
    }
    fs::create_dir_all(&partial)
        .map_err(|error| AppError::io("create partial runtime", &partial, error))?;
    if let Err(error) = unpack_safely(ARCHIVE, &partial) {
        let _ = fs::remove_dir_all(&partial);
        return Err(error);
    }

    let manifest: RuntimeManifest = read_json(&partial.join("manifest.json"))?;
    validate_manifest(&manifest, &outer, &partial)?;
    let marker = InstalledMarker {
        app_version: APP_BUILD_VERSION.to_owned(),
        runtime_id: outer.runtime_id.clone(),
        archive_sha256: outer.archive_sha256.clone(),
    };
    let marker_path = partial.join(".installed.json");
    fs::write(&marker_path, serde_json::to_vec_pretty(&marker)?)
        .map_err(|error| AppError::io("write runtime install marker", &marker_path, error))?;

    if destination.exists() {
        fs::remove_dir_all(&destination)
            .map_err(|error| AppError::io("replace invalid runtime", &destination, error))?;
    }
    fs::rename(&partial, &destination)
        .map_err(|error| AppError::io("install runtime atomically", &destination, error))?;
    Ok(InstalledRuntime {
        root: destination,
        manifest,
    })
}

fn is_complete(destination: &Path, outer: &OuterManifest) -> AppResult<bool> {
    let marker_path = destination.join(".installed.json");
    if !marker_path.is_file() {
        return Ok(false);
    }
    let Ok(marker) = read_json::<InstalledMarker>(&marker_path) else {
        return Ok(false);
    };
    Ok(marker.app_version == APP_BUILD_VERSION
        && marker.runtime_id == outer.runtime_id
        && marker.archive_sha256 == outer.archive_sha256)
}

fn load_installed(root: PathBuf, outer: &OuterManifest) -> AppResult<InstalledRuntime> {
    let manifest: RuntimeManifest = read_json(&root.join("manifest.json"))?;
    validate_manifest(&manifest, outer, &root)?;
    Ok(InstalledRuntime { root, manifest })
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> AppResult<T> {
    let data = fs::read(path).map_err(|error| AppError::io("read JSON", path, error))?;
    Ok(serde_json::from_slice(&data)?)
}

fn validate_manifest(
    manifest: &RuntimeManifest,
    outer: &OuterManifest,
    root: &Path,
) -> AppResult<()> {
    if manifest.schema_version != 2
        || manifest.runtime_id != outer.runtime_id
        || manifest.target != outer.target
        || manifest.runtime_edition != outer.runtime_edition
        || (manifest.runtime_edition == RuntimeEdition::Lite) != manifest.local_inference.is_none()
    {
        return Err(AppError::Message(
            "runtime payload manifest does not match archive manifest".into(),
        ));
    }
    for entry in [
        &manifest.entries.node,
        &manifest.entries.dsh,
        &manifest.entries.pnpm,
    ] {
        let path = safe_join(root, entry)?;
        if !path.is_file() {
            return Err(AppError::Message(format!(
                "runtime entry is missing: {entry}"
            )));
        }
    }
    if let Some(inference) = &manifest.local_inference {
        if inference.version.is_empty() {
            return Err(AppError::Message(
                "runtime local inference descriptor is invalid".into(),
            ));
        }
        let path = safe_join(root, &inference.entry)?;
        if !path.is_file() {
            return Err(AppError::Message(format!(
                "runtime entry is missing: {}",
                inference.entry
            )));
        }
    } else if root.join("tools").join("llama").exists() {
        return Err(AppError::Message(
            "lite runtime unexpectedly contains llama.cpp".into(),
        ));
    }
    let plugin = safe_join(root, &manifest.entries.local_dsh_plugin)?;
    if !plugin.is_dir()
        || !plugin.join("package.json").is_file()
        || !plugin.join("lib/index.js").is_file()
        || !plugin.join("lib/client.js").is_file()
    {
        return Err(AppError::Message(format!(
            "runtime plugin is missing: {}",
            manifest.entries.local_dsh_plugin
        )));
    }
    Ok(())
}

pub fn safe_join(root: &Path, relative: &str) -> AppResult<PathBuf> {
    let relative_path = Path::new(relative);
    if relative_path.is_absolute()
        || relative_path.components().any(|part| {
            matches!(
                part,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return Err(AppError::Message(format!(
            "unsafe runtime path: {relative}"
        )));
    }
    Ok(root.join(relative_path))
}

fn unpack_safely(bytes: &[u8], destination: &Path) -> AppResult<()> {
    let decoder = GzDecoder::new(Cursor::new(bytes));
    let mut archive = tar::Archive::new(decoder);
    let entries = archive
        .entries()
        .map_err(|error| AppError::Message(format!("read runtime archive: {error}")))?;
    for entry in entries {
        let mut entry = entry
            .map_err(|error| AppError::Message(format!("read runtime archive entry: {error}")))?;
        let path = entry
            .path()
            .map_err(|error| AppError::Message(format!("read runtime archive path: {error}")))?
            .into_owned();
        if path.components().any(|part| {
            matches!(
                part,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        }) {
            return Err(AppError::Message(format!(
                "unsafe path in runtime archive: {}",
                path.display()
            )));
        }
        let unpacked = entry.unpack_in(destination).map_err(|error| {
            AppError::Message(format!("unpack runtime entry {}: {error}", path.display()))
        })?;
        if !unpacked {
            return Err(AppError::Message(format!(
                "runtime entry escaped destination: {}",
                path.display()
            )));
        }
    }
    Ok(())
}
