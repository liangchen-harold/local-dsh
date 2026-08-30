use std::{
    fs::{self, File},
    io::{ErrorKind, Read},
    path::Path,
    time::{Duration, Instant},
};

use reqwest::{StatusCode, header::RANGE};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use crate::error::{AppError, AppResult};

use super::{
    catalog::find_model,
    state::LocalModelsState,
    store::{self, InstalledFile, ModelInstallation},
    types::{ModelDefinition, ModelFile},
};
use crate::platform::dsh::home::dsh_home;

const DOWNLOAD_USER_AGENT: &str = concat!("Local-DSH/", env!("CARGO_PKG_VERSION"));
const PRIMARY_SPEED_WINDOW: Duration = Duration::from_secs(20);
const PRIMARY_MIN_BYTES_PER_SECOND: u64 = 20 * 1024;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum DownloadSource {
    HuggingFace,
    ModelScope,
}

impl DownloadSource {
    fn id(self) -> &'static str {
        match self {
            Self::HuggingFace => "hugging-face",
            Self::ModelScope => "modelscope",
        }
    }

    fn url(self, file: &ModelFile) -> &str {
        match self {
            Self::HuggingFace => &file.sources.hugging_face,
            Self::ModelScope => &file.sources.model_scope,
        }
    }
}

#[derive(Debug)]
enum DownloadAttemptError {
    Cancelled,
    Slow,
    Source(AppError),
    Local(AppError),
}

impl DownloadAttemptError {
    fn into_app_error(self) -> AppError {
        match self {
            Self::Cancelled => AppError::Message("模型下载已取消".into()),
            Self::Slow => AppError::Message("Hugging Face 下载速度过慢".into()),
            Self::Source(error) | Self::Local(error) => error,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    model_id: String,
    state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_role: Option<String>,
    downloaded_bytes: u64,
    verified_bytes: u64,
    total_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fallback_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

pub fn start_model_download(app: &AppHandle, model_id: String) -> AppResult<()> {
    let model = find_model(&model_id)?;
    let cancel = CancellationToken::new();
    {
        let state = app.state::<LocalModelsState>();
        let mut downloads = state.downloads.lock().expect("download state poisoned");
        if downloads.contains_key(&model_id) {
            return Err(AppError::Message(format!("模型 {model_id} 已在下载")));
        }
        downloads.insert(model_id.clone(), cancel.clone());
    }
    publish_download_progress(
        app,
        DownloadProgress {
            model_id: model_id.clone(),
            state: "queued".into(),
            file_role: None,
            downloaded_bytes: 0,
            verified_bytes: 0,
            total_bytes: model.files.iter().map(|file| file.size).sum(),
            source: Some(DownloadSource::HuggingFace.id().into()),
            fallback_reason: None,
            message: None,
        },
    );
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = download_model(&app, &model, &cancel).await;
        app.state::<LocalModelsState>()
            .downloads
            .lock()
            .expect("download state poisoned")
            .remove(&model.id);
        match result {
            Ok(()) => {
                publish_download_progress(
                    &app,
                    DownloadProgress {
                        model_id: model.id.clone(),
                        state: "completed".into(),
                        file_role: None,
                        downloaded_bytes: model.files.iter().map(|file| file.size).sum(),
                        verified_bytes: model.files.iter().map(|file| file.size).sum(),
                        total_bytes: model.files.iter().map(|file| file.size).sum(),
                        source: None,
                        fallback_reason: None,
                        message: None,
                    },
                );
            }
            Err(error) => finish_download_progress(
                &app,
                &model,
                if cancel.is_cancelled() {
                    "cancelled"
                } else {
                    "failed"
                },
                Some(error.to_string()),
            ),
        }
    });
    Ok(())
}

pub fn cancel_model_download(app: &AppHandle, model_id: &str) {
    let state = app.state::<LocalModelsState>();
    if let Some(cancel) = state
        .downloads
        .lock()
        .expect("download state poisoned")
        .get(model_id)
    {
        cancel.cancel();
    }
}

fn publish_download_progress(app: &AppHandle, progress: DownloadProgress) {
    app.state::<LocalModelsState>()
        .download_progress
        .lock()
        .expect("download progress state poisoned")
        .insert(progress.model_id.clone(), progress.clone());
    let _ = app.emit("model-download-progress", &progress);
}

fn finish_download_progress(
    app: &AppHandle,
    model: &ModelDefinition,
    status: &str,
    message: Option<String>,
) {
    let total_bytes = model.files.iter().map(|file| file.size).sum();
    let previous = app
        .state::<LocalModelsState>()
        .download_progress
        .lock()
        .expect("download progress state poisoned")
        .get(&model.id)
        .cloned();
    publish_download_progress(
        app,
        DownloadProgress {
            model_id: model.id.clone(),
            state: status.into(),
            file_role: previous.as_ref().and_then(|value| value.file_role.clone()),
            downloaded_bytes: previous.as_ref().map_or(0, |value| value.downloaded_bytes),
            verified_bytes: previous.as_ref().map_or(0, |value| value.verified_bytes),
            total_bytes,
            source: previous.as_ref().and_then(|value| value.source.clone()),
            fallback_reason: previous
                .as_ref()
                .and_then(|value| value.fallback_reason.clone()),
            message,
        },
    );
}

async fn download_model(
    app: &AppHandle,
    model: &ModelDefinition,
    cancel: &CancellationToken,
) -> AppResult<()> {
    let home = dsh_home()?;
    let directory = store::model_dir(&home, &model.id);
    let partials = home.join("models").join(".downloads").join(&model.id);
    tokio::fs::create_dir_all(&directory)
        .await
        .map_err(|error| AppError::io("create model directory", &directory, error))?;
    tokio::fs::create_dir_all(&partials)
        .await
        .map_err(|error| AppError::io("create model download directory", &partials, error))?;
    let client = reqwest::Client::builder()
        .user_agent(DOWNLOAD_USER_AGENT)
        .connect_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(12 * 60 * 60))
        .build()?;
    let total_bytes = model.files.iter().map(|file| file.size).sum();
    let mut downloaded_bytes = 0;
    let mut verified_bytes = 0;
    let mut active_source = None;
    let mut active_fallback_reason: Option<String> = None;
    for file in &model.files {
        if cancel.is_cancelled() {
            return Err(AppError::Message("模型下载已取消".into()));
        }
        let destination = directory.join(&file.file_name);
        if file_matches(
            app,
            model,
            file,
            &destination,
            cancel,
            downloaded_bytes + file.size,
            verified_bytes,
            total_bytes,
            active_source,
            active_fallback_reason.as_deref(),
        )
        .await?
        {
            downloaded_bytes += file.size;
            verified_bytes += file.size;
            continue;
        }
        let part = partials.join(format!("{}.part", file.file_name));
        let source_marker = partials.join(format!("{}.part.source", file.file_name));
        let source = *active_source.get_or_insert_with(|| resumable_source(&part, &source_marker));
        let result = download_and_verify_file(
            app,
            &client,
            model,
            file,
            &part,
            &source_marker,
            source,
            cancel,
            downloaded_bytes,
            verified_bytes,
            total_bytes,
            active_fallback_reason.as_deref(),
        )
        .await;
        match result {
            Ok(()) => {}
            Err(DownloadAttemptError::Cancelled) => {
                return Err(AppError::Message("模型下载已取消".into()));
            }
            Err(DownloadAttemptError::Local(error)) => return Err(error),
            Err(error) if source == DownloadSource::HuggingFace => {
                let fallback_reason = match error {
                    DownloadAttemptError::Slow => "slow-primary",
                    DownloadAttemptError::Source(_) => "primary-failed",
                    DownloadAttemptError::Cancelled | DownloadAttemptError::Local(_) => {
                        unreachable!()
                    }
                };
                reset_partial(&part, &source_marker)
                    .await
                    .map_err(DownloadAttemptError::into_app_error)?;
                active_source = Some(DownloadSource::ModelScope);
                active_fallback_reason = Some(fallback_reason.into());
                publish_download_progress(
                    app,
                    DownloadProgress {
                        model_id: model.id.clone(),
                        state: "switching".into(),
                        file_role: Some(file.role.clone()),
                        downloaded_bytes,
                        verified_bytes,
                        total_bytes,
                        source: Some(DownloadSource::ModelScope.id().into()),
                        fallback_reason: active_fallback_reason.clone(),
                        message: None,
                    },
                );
                download_and_verify_file(
                    app,
                    &client,
                    model,
                    file,
                    &part,
                    &source_marker,
                    DownloadSource::ModelScope,
                    cancel,
                    downloaded_bytes,
                    verified_bytes,
                    total_bytes,
                    active_fallback_reason.as_deref(),
                )
                .await
                .map_err(DownloadAttemptError::into_app_error)?;
            }
            Err(error) => return Err(error.into_app_error()),
        }
        downloaded_bytes += file.size;
        verified_bytes += file.size;
        if destination.exists() {
            tokio::fs::remove_file(&destination)
                .await
                .map_err(|error| AppError::io("replace model file", &destination, error))?;
        }
        tokio::fs::rename(&part, &destination)
            .await
            .map_err(|error| AppError::io("install model file", &destination, error))?;
        remove_file_if_present_async(&source_marker, "remove model download source marker").await?;
    }
    let installation = ModelInstallation {
        schema_version: 1,
        model_id: model.id.clone(),
        installed_at_unix: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
        files: model
            .files
            .iter()
            .map(|file| InstalledFile {
                role: file.role.clone(),
                file_name: file.file_name.clone(),
                size: file.size,
                sha256: file.sha256.clone(),
            })
            .collect(),
    };
    let marker = directory.join("installation.json");
    let temporary = directory.join("installation.json.part");
    tokio::fs::write(&temporary, serde_json::to_vec_pretty(&installation)?)
        .await
        .map_err(|error| AppError::io("write model installation marker", &temporary, error))?;
    #[cfg(windows)]
    if marker.exists() {
        tokio::fs::remove_file(&marker)
            .await
            .map_err(|error| AppError::io("replace model installation marker", &marker, error))?;
    }
    tokio::fs::rename(&temporary, &marker)
        .await
        .map_err(|error| AppError::io("install model marker", &marker, error))?;
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn download_and_verify_file(
    app: &AppHandle,
    client: &reqwest::Client,
    model: &ModelDefinition,
    file: &ModelFile,
    part: &Path,
    source_marker: &Path,
    source: DownloadSource,
    cancel: &CancellationToken,
    downloaded_before: u64,
    verified_before: u64,
    total_bytes: u64,
    fallback_reason: Option<&str>,
) -> Result<(), DownloadAttemptError> {
    prepare_partial(part, source_marker, file.size, source).await?;
    let size = tokio::fs::metadata(part)
        .await
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    if size != file.size {
        download_file(
            app,
            client,
            model,
            file,
            part,
            source,
            cancel,
            downloaded_before,
            verified_before,
            total_bytes,
            fallback_reason,
        )
        .await?;
    }
    let size = tokio::fs::metadata(part)
        .await
        .map_err(|error| {
            DownloadAttemptError::Local(AppError::io("inspect downloaded model", part, error))
        })?
        .len();
    if size != file.size {
        return Err(DownloadAttemptError::Source(AppError::Message(format!(
            "{} 下载大小不符",
            file.source_file_name
        ))));
    }
    let actual = sha256_file_async(
        app,
        model,
        file,
        part,
        cancel,
        downloaded_before + file.size,
        verified_before,
        total_bytes,
        Some(source),
        fallback_reason,
    )
    .await
    .map_err(|error| {
        if cancel.is_cancelled() {
            DownloadAttemptError::Cancelled
        } else {
            DownloadAttemptError::Local(error)
        }
    })?;
    if actual != file.sha256 {
        reset_partial(part, source_marker).await?;
        return Err(DownloadAttemptError::Source(AppError::Message(format!(
            "{} SHA-256 校验失败",
            file.source_file_name
        ))));
    }
    Ok(())
}

fn resumable_source(part: &Path, source_marker: &Path) -> DownloadSource {
    let has_partial =
        fs::metadata(part).is_ok_and(|metadata| metadata.is_file() && metadata.len() > 0);
    if has_partial
        && fs::read_to_string(source_marker)
            .is_ok_and(|value| value.trim() == DownloadSource::ModelScope.id())
    {
        DownloadSource::ModelScope
    } else {
        DownloadSource::HuggingFace
    }
}

async fn prepare_partial(
    part: &Path,
    source_marker: &Path,
    expected_size: u64,
    source: DownloadSource,
) -> Result<(), DownloadAttemptError> {
    let existing_size = tokio::fs::metadata(part)
        .await
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    let marker_matches = tokio::fs::read_to_string(source_marker)
        .await
        .is_ok_and(|value| value.trim() == source.id());
    if existing_size > expected_size || (existing_size > 0 && !marker_matches) {
        reset_partial(part, source_marker).await?;
    } else if existing_size == 0 {
        remove_file_if_present_async(source_marker, "remove stale model source marker")
            .await
            .map_err(DownloadAttemptError::Local)?;
    }
    tokio::fs::write(source_marker, source.id())
        .await
        .map_err(|error| {
            DownloadAttemptError::Local(AppError::io(
                "write model download source marker",
                source_marker,
                error,
            ))
        })?;
    Ok(())
}

async fn reset_partial(part: &Path, source_marker: &Path) -> Result<(), DownloadAttemptError> {
    remove_file_if_present_async(part, "reset partial model file")
        .await
        .map_err(DownloadAttemptError::Local)?;
    remove_file_if_present_async(source_marker, "reset model download source marker")
        .await
        .map_err(DownloadAttemptError::Local)?;
    Ok(())
}

async fn remove_file_if_present_async(path: &Path, action: &'static str) -> AppResult<()> {
    match tokio::fs::remove_file(path).await {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(AppError::io(action, path, error)),
    }
}

#[allow(clippy::too_many_arguments)]
async fn download_file(
    app: &AppHandle,
    client: &reqwest::Client,
    model: &ModelDefinition,
    file: &ModelFile,
    part: &Path,
    source: DownloadSource,
    cancel: &CancellationToken,
    downloaded_before: u64,
    verified_bytes: u64,
    total_bytes: u64,
    fallback_reason: Option<&str>,
) -> Result<(), DownloadAttemptError> {
    let mut retried_without_range = false;
    loop {
        let mut received = tokio::fs::metadata(part)
            .await
            .map(|metadata| metadata.len())
            .unwrap_or(0);
        let initial_received = received;
        let mut request = client.get(source.url(file));
        if received > 0 {
            request = request.header(RANGE, format!("bytes={received}-"));
        }
        let started = Instant::now();
        let speed_deadline = tokio::time::sleep(PRIMARY_SPEED_WINDOW);
        tokio::pin!(speed_deadline);
        let mut monitor_primary_speed = source == DownloadSource::HuggingFace;
        let response = tokio::select! {
            _ = cancel.cancelled() => return Err(DownloadAttemptError::Cancelled),
            _ = &mut speed_deadline, if monitor_primary_speed => {
                return Err(DownloadAttemptError::Slow);
            }
            result = request.send() => result.map_err(|error| {
                DownloadAttemptError::Source(AppError::Message(format!(
                    "下载 {} 失败: {error}", file.source_file_name
                )))
            })?,
        };
        if response.status() == StatusCode::RANGE_NOT_SATISFIABLE
            && initial_received > 0
            && !retried_without_range
        {
            remove_file_if_present_async(part, "reset rejected partial model file")
                .await
                .map_err(DownloadAttemptError::Local)?;
            retried_without_range = true;
            continue;
        }
        let append = initial_received > 0 && response.status() == StatusCode::PARTIAL_CONTENT;
        if !response.status().is_success() {
            return Err(DownloadAttemptError::Source(AppError::Message(format!(
                "下载 {} 失败: HTTP {}",
                file.source_file_name,
                response.status()
            ))));
        }
        if !append {
            received = 0;
        }
        let mut options = tokio::fs::OpenOptions::new();
        options.create(true).write(true);
        if append {
            options.append(true);
        } else {
            options.truncate(true);
        }
        let mut output = options.open(part).await.map_err(|error| {
            DownloadAttemptError::Local(AppError::io("open partial model file", part, error))
        })?;
        publish_download_progress(
            app,
            DownloadProgress {
                model_id: model.id.clone(),
                state: "downloading".into(),
                file_role: Some(file.role.clone()),
                downloaded_bytes: downloaded_before + received,
                verified_bytes,
                total_bytes,
                source: Some(source.id().into()),
                fallback_reason: fallback_reason.map(str::to_owned),
                message: None,
            },
        );
        let mut response = response;
        let mut newly_received = 0_u64;
        let mut last_update = Instant::now();
        loop {
            let chunk = tokio::select! {
                _ = cancel.cancelled() => return Err(DownloadAttemptError::Cancelled),
                _ = &mut speed_deadline, if monitor_primary_speed => {
                    if primary_download_is_slow(
                        newly_received,
                        started.elapsed(),
                    ) {
                        return Err(DownloadAttemptError::Slow);
                    }
                    monitor_primary_speed = false;
                    continue;
                }
                result = response.chunk() => result.map_err(|error| {
                    DownloadAttemptError::Source(AppError::Message(format!(
                        "读取 {} 下载响应失败: {error}", file.source_file_name
                    )))
                })?,
            };
            let Some(chunk) = chunk else {
                break;
            };
            output.write_all(&chunk).await.map_err(|error| {
                DownloadAttemptError::Local(AppError::io("write partial model file", part, error))
            })?;
            let chunk_size = chunk.len() as u64;
            received += chunk_size;
            newly_received += chunk_size;
            if received == file.size || last_update.elapsed() >= Duration::from_millis(100) {
                publish_download_progress(
                    app,
                    DownloadProgress {
                        model_id: model.id.clone(),
                        state: "downloading".into(),
                        file_role: Some(file.role.clone()),
                        downloaded_bytes: downloaded_before + received,
                        verified_bytes,
                        total_bytes,
                        source: Some(source.id().into()),
                        fallback_reason: fallback_reason.map(str::to_owned),
                        message: None,
                    },
                );
                last_update = Instant::now();
            }
        }
        output.flush().await.map_err(|error| {
            DownloadAttemptError::Local(AppError::io("flush partial model file", part, error))
        })?;
        return Ok(());
    }
}

fn primary_download_is_slow(received: u64, elapsed: Duration) -> bool {
    let elapsed_seconds = elapsed.as_secs_f64();
    elapsed_seconds > 0.0 && received as f64 / elapsed_seconds < PRIMARY_MIN_BYTES_PER_SECOND as f64
}

#[allow(clippy::too_many_arguments)]
async fn file_matches(
    app: &AppHandle,
    model: &ModelDefinition,
    file: &ModelFile,
    path: &Path,
    cancel: &CancellationToken,
    downloaded_bytes: u64,
    verified_before: u64,
    total_bytes: u64,
    source: Option<DownloadSource>,
    fallback_reason: Option<&str>,
) -> AppResult<bool> {
    if !tokio::fs::metadata(path)
        .await
        .is_ok_and(|metadata| metadata.is_file() && metadata.len() == file.size)
    {
        return Ok(false);
    }
    Ok(sha256_file_async(
        app,
        model,
        file,
        path,
        cancel,
        downloaded_bytes,
        verified_before,
        total_bytes,
        source,
        fallback_reason,
    )
    .await?
        == file.sha256)
}

#[allow(clippy::too_many_arguments)]
async fn sha256_file_async(
    app: &AppHandle,
    model: &ModelDefinition,
    file: &ModelFile,
    path: &Path,
    cancel: &CancellationToken,
    downloaded_bytes: u64,
    verified_before: u64,
    total_bytes: u64,
    source: Option<DownloadSource>,
    fallback_reason: Option<&str>,
) -> AppResult<String> {
    let app = app.clone();
    let model = model.clone();
    let file = file.clone();
    let path = path.to_path_buf();
    let cancel = cancel.clone();
    let fallback_reason = fallback_reason.map(str::to_owned);
    tokio::task::spawn_blocking(move || {
        sha256_file(
            &app,
            &model,
            &file,
            &path,
            &cancel,
            downloaded_bytes,
            verified_before,
            total_bytes,
            source,
            fallback_reason.as_deref(),
        )
    })
    .await
    .map_err(|error| AppError::Message(format!("等待模型校验任务失败: {error}")))?
}

#[allow(clippy::too_many_arguments)]
fn sha256_file(
    app: &AppHandle,
    model: &ModelDefinition,
    file: &ModelFile,
    path: &Path,
    cancel: &CancellationToken,
    downloaded_bytes: u64,
    verified_before: u64,
    total_bytes: u64,
    source: Option<DownloadSource>,
    fallback_reason: Option<&str>,
) -> AppResult<String> {
    let mut input =
        File::open(path).map_err(|error| AppError::io("open file for checksum", path, error))?;
    let mut hash = Sha256::new();
    let mut buffer = vec![0_u8; 1024 * 1024];
    let mut verified = 0;
    let mut last_update = Instant::now();
    publish_download_progress(
        app,
        DownloadProgress {
            model_id: model.id.clone(),
            state: "verifying".into(),
            file_role: Some(file.role.clone()),
            downloaded_bytes,
            verified_bytes: verified_before,
            total_bytes,
            source: source.map(|value| value.id().into()),
            fallback_reason: fallback_reason.map(str::to_owned),
            message: None,
        },
    );
    loop {
        if cancel.is_cancelled() {
            return Err(AppError::Message("模型校验已取消".into()));
        }
        let count = input
            .read(&mut buffer)
            .map_err(|error| AppError::io("read file for checksum", path, error))?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
        verified += count as u64;
        if verified == file.size || last_update.elapsed() >= Duration::from_millis(100) {
            publish_download_progress(
                app,
                DownloadProgress {
                    model_id: model.id.clone(),
                    state: "verifying".into(),
                    file_role: Some(file.role.clone()),
                    downloaded_bytes,
                    verified_bytes: verified_before + verified,
                    total_bytes,
                    source: source.map(|value| value.id().into()),
                    fallback_reason: fallback_reason.map(str::to_owned),
                    message: None,
                },
            );
            last_update = Instant::now();
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn primary_speed_threshold_is_twenty_kib_per_second() {
        let window = Duration::from_secs(20);
        assert!(primary_download_is_slow(
            PRIMARY_MIN_BYTES_PER_SECOND * 20 - 1,
            window
        ));
        assert!(!primary_download_is_slow(
            PRIMARY_MIN_BYTES_PER_SECOND * 20,
            window
        ));
        assert!(!primary_download_is_slow(0, Duration::ZERO));
    }

    #[test]
    fn modelscope_partial_resumes_from_the_same_source() {
        let directory = std::env::temp_dir().join(format!(
            "local-dsh-download-source-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        fs::create_dir_all(&directory).expect("create test directory");
        let part = directory.join("model.gguf.part");
        let marker = directory.join("model.gguf.part.source");
        fs::write(&part, b"partial model").expect("write partial model");
        fs::write(&marker, DownloadSource::ModelScope.id()).expect("write source marker");

        assert_eq!(resumable_source(&part, &marker), DownloadSource::ModelScope);
        fs::write(&marker, DownloadSource::HuggingFace.id()).expect("replace source marker");
        assert_eq!(
            resumable_source(&part, &marker),
            DownloadSource::HuggingFace
        );

        let _ = fs::remove_dir_all(directory);
    }
}
