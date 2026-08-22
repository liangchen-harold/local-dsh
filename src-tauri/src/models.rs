use std::{
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read, Seek, SeekFrom, Write},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

use fs2::FileExt;
use reqwest::{StatusCode, blocking::Client, header::RANGE};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    dsh::HostState,
    error::{AppError, AppResult},
    runtime::safe_join,
};

const CATALOG_JSON: &str = include_str!(env!("DSH_MODEL_CATALOG_PATH"));
const DOWNLOAD_USER_AGENT: &str = concat!("Local-DSH/", env!("CARGO_PKG_VERSION"));
const LLAMA_LEASE_SCHEMA_VERSION: u32 = 1;
const LLAMA_LOCK_WAIT: Duration = Duration::from_secs(5);
const LLAMA_PROCESS_WAIT: Duration = Duration::from_secs(5);

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LlamaLease {
    schema_version: u32,
    owner_id: String,
    owner_pid: u32,
    llama_pid: u32,
    process_started_at_unix: u64,
    executable: PathBuf,
    model_id: String,
    created_at_unix: u64,
}

#[derive(Clone, Debug)]
struct ProcessIdentity {
    executable: PathBuf,
    started_at_unix: u64,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Catalog {
    schema_version: u32,
    models: Vec<ModelDefinition>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDefinition {
    pub id: String,
    pub label: String,
    pub description: String,
    pub alias: String,
    files: Vec<ModelFile>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelFile {
    role: String,
    file_name: String,
    source_file_name: String,
    url: String,
    size: u64,
    sha256: String,
}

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
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    model_id: String,
    state: String,
    file_role: Option<String>,
    downloaded_bytes: u64,
    verified_bytes: u64,
    total_bytes: u64,
    message: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelInstallation {
    schema_version: u32,
    model_id: String,
    installed_at_unix: u64,
    files: Vec<InstalledFile>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelSelection {
    schema_version: u32,
    model_id: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstalledFile {
    role: String,
    file_name: String,
    size: u64,
    sha256: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlamaStatus {
    pub state: String,
    pub model_id: Option<String>,
    pub model_alias: Option<String>,
    pub model_label: Option<String>,
    pub endpoint: Option<String>,
    pub context_window: Option<u64>,
    pub message: Option<String>,
}

impl LlamaStatus {
    pub fn stopped() -> Self {
        Self {
            state: "stopped".into(),
            model_id: None,
            model_alias: None,
            model_label: None,
            endpoint: None,
            context_window: None,
            message: None,
        }
    }
}

pub fn model_catalog(app: &AppHandle) -> AppResult<Vec<ModelStatus>> {
    let catalog = catalog()?;
    let home = dsh_home()?;
    let state = app.state::<HostState>();
    let downloading = state.downloads.lock().expect("download state poisoned");
    let progress = state
        .download_progress
        .lock()
        .expect("download progress state poisoned");
    Ok(catalog
        .models
        .into_iter()
        .map(|model| {
            let installed = installation_valid(&home, &model);
            let is_downloading = downloading.contains_key(&model.id);
            let total_size = model.files.iter().map(|file| file.size).sum();
            let current_progress = progress.get(&model.id).cloned();
            ModelStatus {
                model,
                installed,
                downloading: is_downloading,
                total_size,
                progress: current_progress,
            }
        })
        .collect())
}

pub fn start_model_download(app: &AppHandle, model_id: String) -> AppResult<()> {
    let model = find_model(&model_id)?;
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let state = app.state::<HostState>();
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
            message: None,
        },
    );
    let app = app.clone();
    thread::spawn(move || {
        let result = download_model(&app, &model, &cancel);
        app.state::<HostState>()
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
                        message: None,
                    },
                );
                if let Err(error) = ensure_llama(&app, &model.id) {
                    publish_llama_failure(&app, Some(&model), error.to_string());
                }
            }
            Err(error) => finish_download_progress(
                &app,
                &model,
                if cancel.load(Ordering::Relaxed) {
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
    let state = app.state::<HostState>();
    if let Some(cancel) = state
        .downloads
        .lock()
        .expect("download state poisoned")
        .get(model_id)
    {
        cancel.store(true, Ordering::Relaxed);
    }
}

pub fn llama_status(app: &AppHandle) -> LlamaStatus {
    app.state::<HostState>()
        .llama_status
        .lock()
        .expect("llama status poisoned")
        .clone()
}

pub fn ensure_llama(app: &AppHandle, model_id: &str) -> AppResult<LlamaStatus> {
    let state = app.state::<HostState>();
    let _lifecycle = state
        .llama_lifecycle
        .lock()
        .expect("llama lifecycle poisoned");
    initialize_llama_supervisor(app)?;
    ensure_llama_inner(app, model_id, 0)
}

pub fn ensure_preferred_llama(app: &AppHandle) -> AppResult<Option<LlamaStatus>> {
    let home = dsh_home()?;
    let catalog = catalog()?;
    let selected = read_model_selection(&home).and_then(|selection| {
        catalog
            .models
            .iter()
            .find(|model| model.id == selection.model_id && installation_valid(&home, model))
    });
    let model = selected.or_else(|| {
        catalog
            .models
            .iter()
            .find(|model| installation_valid(&home, model))
    });
    match model {
        Some(model) => ensure_llama(app, &model.id).map(Some),
        None => {
            let state = app.state::<HostState>();
            let _lifecycle = state
                .llama_lifecycle
                .lock()
                .expect("llama lifecycle poisoned");
            initialize_llama_supervisor(app)?;
            Ok(None)
        }
    }
}

pub fn publish_startup_failure(app: &AppHandle, message: String) {
    publish_llama_failure(app, None, message);
}

pub fn shutdown_llama(app: &AppHandle) {
    let state = app.state::<HostState>();
    let _lifecycle = state
        .llama_lifecycle
        .lock()
        .expect("llama lifecycle poisoned");
    stop_llama_inner(app);
    let status = LlamaStatus::stopped();
    *state.llama_status.lock().expect("llama status poisoned") = status.clone();
    let _ = app.emit("llama-status", &status);
}

fn publish_download_progress(app: &AppHandle, progress: DownloadProgress) {
    app.state::<HostState>()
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
        .state::<HostState>()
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
            message,
        },
    );
}

fn catalog() -> AppResult<Catalog> {
    let catalog: Catalog = serde_json::from_str(CATALOG_JSON)?;
    if catalog.schema_version != 1 {
        return Err(AppError::Message(format!(
            "unsupported model catalog schema {}",
            catalog.schema_version
        )));
    }
    Ok(catalog)
}

fn find_model(id: &str) -> AppResult<ModelDefinition> {
    catalog()?
        .models
        .into_iter()
        .find(|model| model.id == id)
        .ok_or_else(|| AppError::Message(format!("unknown model: {id}")))
}

pub(crate) fn dsh_home() -> AppResult<PathBuf> {
    if let Some(value) = std::env::var_os("DSH_HOME").filter(|value| !value.is_empty()) {
        return Ok(PathBuf::from(value));
    }
    dirs::home_dir()
        .map(|home| home.join(".dsh"))
        .ok_or_else(|| AppError::Message("cannot resolve standard DSH home".into()))
}

fn model_dir(home: &Path, id: &str) -> PathBuf {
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

fn write_model_selection(home: &Path, model_id: &str) -> AppResult<()> {
    let models = home.join("models");
    fs::create_dir_all(&models)
        .map_err(|error| AppError::io("create model selection directory", &models, error))?;
    let path = selection_path(home);
    let temporary = models.join(format!(".local-dsh-selection-{}.part", std::process::id()));
    let selection = ModelSelection {
        schema_version: 1,
        model_id: model_id.to_owned(),
    };
    fs::write(&temporary, serde_json::to_vec_pretty(&selection)?)
        .map_err(|error| AppError::io("write model selection", &temporary, error))?;
    #[cfg(windows)]
    if path.exists() {
        fs::remove_file(&path)
            .map_err(|error| AppError::io("replace model selection", &path, error))?;
    }
    fs::rename(&temporary, &path)
        .map_err(|error| AppError::io("install model selection", &path, error))?;
    Ok(())
}

fn installation_valid(home: &Path, model: &ModelDefinition) -> bool {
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

fn download_model(app: &AppHandle, model: &ModelDefinition, cancel: &AtomicBool) -> AppResult<()> {
    let home = dsh_home()?;
    let directory = model_dir(&home, &model.id);
    let partials = home.join("models").join(".downloads").join(&model.id);
    fs::create_dir_all(&directory)
        .map_err(|error| AppError::io("create model directory", &directory, error))?;
    fs::create_dir_all(&partials)
        .map_err(|error| AppError::io("create model download directory", &partials, error))?;
    let client = Client::builder()
        .user_agent(DOWNLOAD_USER_AGENT)
        .connect_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(12 * 60 * 60))
        .build()?;
    let total_bytes = model.files.iter().map(|file| file.size).sum();
    let mut downloaded_bytes = 0;
    let mut verified_bytes = 0;
    for file in &model.files {
        if cancel.load(Ordering::Relaxed) {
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
        )? {
            downloaded_bytes += file.size;
            verified_bytes += file.size;
            continue;
        }
        let part = partials.join(format!("{}.part", file.file_name));
        if fs::metadata(&part)
            .map(|metadata| metadata.len())
            .unwrap_or(0)
            != file.size
        {
            download_file(
                app,
                &client,
                model,
                file,
                &part,
                cancel,
                downloaded_bytes,
                verified_bytes,
                total_bytes,
            )?;
        }
        downloaded_bytes += file.size;
        if fs::metadata(&part)
            .map(|metadata| metadata.len())
            .unwrap_or(0)
            != file.size
        {
            return Err(AppError::Message(format!(
                "{} 下载大小不符",
                file.source_file_name
            )));
        }
        let actual = sha256_file(
            app,
            model,
            file,
            &part,
            cancel,
            downloaded_bytes,
            verified_bytes,
            total_bytes,
        )?;
        if actual != file.sha256 {
            let _ = fs::remove_file(&part);
            return Err(AppError::Message(format!(
                "{} SHA-256 校验失败",
                file.source_file_name
            )));
        }
        verified_bytes += file.size;
        if destination.exists() {
            fs::remove_file(&destination)
                .map_err(|error| AppError::io("replace model file", &destination, error))?;
        }
        fs::rename(&part, &destination)
            .map_err(|error| AppError::io("install model file", &destination, error))?;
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
    fs::write(&temporary, serde_json::to_vec_pretty(&installation)?)
        .map_err(|error| AppError::io("write model installation marker", &temporary, error))?;
    fs::rename(&temporary, &marker)
        .map_err(|error| AppError::io("install model marker", &marker, error))?;
    Ok(())
}

fn download_file(
    app: &AppHandle,
    client: &Client,
    model: &ModelDefinition,
    file: &ModelFile,
    part: &Path,
    cancel: &AtomicBool,
    downloaded_before: u64,
    verified_bytes: u64,
    total_bytes: u64,
) -> AppResult<()> {
    let mut received = fs::metadata(part)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    if received > file.size {
        fs::remove_file(part)
            .map_err(|error| AppError::io("reset invalid partial model", part, error))?;
        received = 0;
    }
    let mut request = client.get(&file.url);
    if received > 0 {
        request = request.header(RANGE, format!("bytes={received}-"));
    }
    let mut response = request.send()?;
    let append = received > 0 && response.status() == StatusCode::PARTIAL_CONTENT;
    if !response.status().is_success() {
        return Err(AppError::Message(format!(
            "下载 {} 失败: HTTP {}",
            file.source_file_name,
            response.status()
        )));
    }
    if !append {
        received = 0;
    }
    let mut output = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(false)
        .open(part)
        .map_err(|error| AppError::io("open partial model file", part, error))?;
    if append {
        output
            .seek(SeekFrom::End(0))
            .map_err(|error| AppError::io("seek partial model file", part, error))?;
    } else {
        output
            .set_len(0)
            .map_err(|error| AppError::io("reset partial model file", part, error))?;
    }
    publish_download_progress(
        app,
        DownloadProgress {
            model_id: model.id.clone(),
            state: "downloading".into(),
            file_role: Some(file.role.clone()),
            downloaded_bytes: downloaded_before + received,
            verified_bytes,
            total_bytes,
            message: None,
        },
    );
    let mut buffer = vec![0_u8; 1024 * 1024];
    let mut last_update = Instant::now();
    loop {
        if cancel.load(Ordering::Relaxed) {
            output
                .flush()
                .map_err(|error| AppError::io("flush partial model file", part, error))?;
            return Err(AppError::Message("模型下载已取消".into()));
        }
        let count = response
            .read(&mut buffer)
            .map_err(|error| AppError::Message(format!("读取模型下载响应: {error}")))?;
        if count == 0 {
            break;
        }
        output
            .write_all(&buffer[..count])
            .map_err(|error| AppError::io("write partial model file", part, error))?;
        received += count as u64;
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
                    message: None,
                },
            );
            last_update = Instant::now();
        }
    }
    output
        .flush()
        .map_err(|error| AppError::io("flush partial model file", part, error))?;
    Ok(())
}

fn file_matches(
    app: &AppHandle,
    model: &ModelDefinition,
    file: &ModelFile,
    path: &Path,
    cancel: &AtomicBool,
    downloaded_bytes: u64,
    verified_before: u64,
    total_bytes: u64,
) -> AppResult<bool> {
    if !path
        .metadata()
        .is_ok_and(|metadata| metadata.is_file() && metadata.len() == file.size)
    {
        return Ok(false);
    }
    Ok(sha256_file(
        app,
        model,
        file,
        path,
        cancel,
        downloaded_bytes,
        verified_before,
        total_bytes,
    )? == file.sha256)
}

fn sha256_file(
    app: &AppHandle,
    model: &ModelDefinition,
    file: &ModelFile,
    path: &Path,
    cancel: &AtomicBool,
    downloaded_bytes: u64,
    verified_before: u64,
    total_bytes: u64,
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
            message: None,
        },
    );
    loop {
        if cancel.load(Ordering::Relaxed) {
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
                    message: None,
                },
            );
            last_update = Instant::now();
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

fn ensure_llama_inner(
    app: &AppHandle,
    model_id: &str,
    requested_port: u16,
) -> AppResult<LlamaStatus> {
    let model = find_model(model_id)?;
    let home = dsh_home()?;
    if !installation_valid(&home, &model) {
        return Err(AppError::Message(format!(
            "模型 {} 尚未完整安装",
            model.label
        )));
    }
    write_model_selection(&home, &model.id)?;
    let state = app.state::<HostState>();
    let current_status = state
        .llama_status
        .lock()
        .expect("llama status poisoned")
        .clone();
    let child_is_running = {
        let mut child = state
            .llama_child
            .lock()
            .expect("llama child state poisoned");
        match child.as_mut() {
            Some(child) => child
                .try_wait()
                .map_err(|error| AppError::Message(format!("检查 llama-server 进程失败: {error}")))?
                .is_none(),
            None => false,
        }
    };
    if can_reuse_llama(&current_status, &model.id, child_is_running) {
        return Ok(current_status);
    }

    let runtime = state
        .runtime
        .lock()
        .expect("runtime state poisoned")
        .clone()
        .ok_or_else(|| AppError::Message("内置 runtime 尚未就绪".into()))?;
    let api_key = state
        .control_bridge
        .lock()
        .expect("control bridge state poisoned")
        .as_ref()
        .map(|bridge| bridge.llama_api_key.clone())
        .ok_or_else(|| AppError::Message("本机模型凭据尚未就绪".into()))?;
    let executable = safe_join(&runtime.root, &runtime.manifest.entries.llama_server)?;
    let directory = model_dir(&home, &model.id);
    let model_file = model
        .files
        .iter()
        .find(|file| file.role == "model")
        .ok_or_else(|| AppError::Message("model catalog has no main model file".into()))?;
    let port = if requested_port == 0 {
        reserve_port()?
    } else {
        requested_port
    };
    let logs = app
        .path()
        .app_local_data_dir()
        .map_err(|error| AppError::Message(format!("resolve app local data directory: {error}")))?
        .join("logs");
    fs::create_dir_all(&logs)
        .map_err(|error| AppError::io("create log directory", &logs, error))?;
    let client = Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(1))
        .build()?;

    stop_llama_inner(app);
    let log_path = logs.join("llama-server.log");
    let stdout = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&log_path)
        .map_err(|error| AppError::io("open llama-server log", &log_path, error))?;
    let stderr = stdout
        .try_clone()
        .map_err(|error| AppError::io("clone llama-server log", &log_path, error))?;
    let mut command = Command::new(&executable);
    command
        .arg("-m")
        .arg(directory.join(&model_file.file_name))
        .arg("--alias")
        .arg(&model.alias)
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(port.to_string())
        // Keep ctx-size unset so llama.cpp starts from the GGUF value; fit may lower it.
        .arg("--fit")
        .arg("on")
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr));
    command.env("LLAMA_API_KEY", &api_key);
    hide_console(&mut command);
    let child = command
        .spawn()
        .map_err(|error| AppError::io("start llama-server", &executable, error))?;
    let mut child = child;
    let llama_pid = child.id();
    let created_at_unix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let mut lease = LlamaLease {
        schema_version: LLAMA_LEASE_SCHEMA_VERSION,
        owner_id: state.llama_owner_id.clone(),
        owner_pid: std::process::id(),
        llama_pid,
        process_started_at_unix: 0,
        executable: normalized_path(&executable),
        model_id: model.id.clone(),
        created_at_unix,
    };
    if let Err(error) = write_llama_lease(app, &lease) {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    let identity = match wait_for_spawn_identity(&mut child, &executable) {
        Ok(identity) => identity,
        Err(error) => {
            let _ = child.kill();
            let _ = child.wait();
            remove_llama_lease(app);
            return Err(error);
        }
    };
    lease.process_started_at_unix = identity.started_at_unix;
    if let Err(error) = write_llama_lease(app, &lease) {
        let _ = child.kill();
        let _ = child.wait();
        remove_llama_lease(app);
        return Err(error);
    }
    *state
        .llama_child
        .lock()
        .expect("llama child state poisoned") = Some(child);
    let starting = LlamaStatus {
        state: "starting".into(),
        model_id: Some(model.id.clone()),
        model_alias: Some(model.alias.clone()),
        model_label: Some(model.label.clone()),
        endpoint: None,
        context_window: None,
        message: None,
    };
    *state.llama_status.lock().expect("llama status poisoned") = starting.clone();
    let _ = app.emit("llama-status", &starting);
    let endpoint = format!("http://127.0.0.1:{port}");
    for _ in 0..120 {
        let exited = {
            let mut child = state
                .llama_child
                .lock()
                .expect("llama child state poisoned");
            match child.as_mut() {
                Some(child) => child
                    .try_wait()
                    .map_err(|error| AppError::io("check llama-server", &executable, error))?
                    .is_some(),
                None => true,
            }
        };
        if exited {
            break;
        }
        let ready_context_window = client
            .get(format!("{endpoint}/props"))
            .bearer_auth(&api_key)
            .send()
            .ok()
            .filter(|response| response.status().is_success())
            .and_then(|response| response.json::<serde_json::Value>().ok())
            .and_then(|props| {
                props
                    .pointer("/default_generation_settings/n_ctx")
                    .and_then(serde_json::Value::as_u64)
                    .filter(|value| *value > 0)
            });
        if let Some(context_window) = ready_context_window {
            let ready = LlamaStatus {
                state: "ready".into(),
                model_id: Some(model.id.clone()),
                model_alias: Some(model.alias.clone()),
                model_label: Some(model.label.clone()),
                endpoint: Some(endpoint),
                context_window: Some(context_window),
                message: None,
            };
            *state.llama_status.lock().expect("llama status poisoned") = ready.clone();
            let _ = app.emit("llama-status", &ready);
            return Ok(ready);
        }
        thread::sleep(Duration::from_millis(500));
    }
    stop_llama_inner(app);
    let failed = LlamaStatus {
        state: "failed".into(),
        model_id: Some(model.id),
        model_alias: Some(model.alias),
        model_label: Some(model.label),
        endpoint: None,
        context_window: None,
        message: Some(format!(
            "llama-server 未能在 60 秒内启动；日志：{}",
            log_path.display()
        )),
    };
    *state.llama_status.lock().expect("llama status poisoned") = failed.clone();
    let _ = app.emit("llama-status", &failed);
    Ok(failed)
}

fn publish_llama_failure(app: &AppHandle, model: Option<&ModelDefinition>, message: String) {
    let failed = LlamaStatus {
        state: "failed".into(),
        model_id: model.map(|value| value.id.clone()),
        model_alias: model.map(|value| value.alias.clone()),
        model_label: model.map(|value| value.label.clone()),
        endpoint: None,
        context_window: None,
        message: Some(message),
    };
    *app.state::<HostState>()
        .llama_status
        .lock()
        .expect("llama status poisoned") = failed.clone();
    let _ = app.emit("llama-status", &failed);
}

fn stop_llama_inner(app: &AppHandle) {
    if let Some(mut child) = app
        .state::<HostState>()
        .llama_child
        .lock()
        .expect("llama child state poisoned")
        .take()
    {
        let _ = child.kill();
        let _ = child.wait();
    }
    remove_llama_lease(app);
}

fn initialize_llama_supervisor(app: &AppHandle) -> AppResult<()> {
    let state = app.state::<HostState>();
    let mut lock_slot = state
        .llama_lease_lock
        .lock()
        .expect("llama lease lock state poisoned");
    if lock_slot.is_some() {
        return Ok(());
    }

    let (service_dir, lock_path, lease_path) = llama_service_paths(app)?;
    fs::create_dir_all(&service_dir)
        .map_err(|error| AppError::io("create llama service directory", &service_dir, error))?;
    let lock_file = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .open(&lock_path)
        .map_err(|error| AppError::io("open llama service lock", &lock_path, error))?;
    let deadline = Instant::now() + LLAMA_LOCK_WAIT;
    loop {
        match FileExt::try_lock_exclusive(&lock_file) {
            Ok(()) => break,
            Err(error) if error.kind() == ErrorKind::WouldBlock && Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(50));
            }
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                return Err(AppError::Message(
                    "另一个 Local DSH 实例仍在管理 llama.cpp".into(),
                ));
            }
            Err(error) => {
                return Err(AppError::io(
                    "lock llama service ownership",
                    &lock_path,
                    error,
                ));
            }
        }
    }
    reconcile_llama_lease(&lease_path, &state.llama_owner_id)?;
    *lock_slot = Some(lock_file);
    Ok(())
}

fn llama_service_paths(app: &AppHandle) -> AppResult<(PathBuf, PathBuf, PathBuf)> {
    let service_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|error| AppError::Message(format!("resolve app local data directory: {error}")))?
        .join("services")
        .join("llama");
    Ok((
        service_dir.clone(),
        service_dir.join("owner.lock"),
        service_dir.join("process.json"),
    ))
}

fn reconcile_llama_lease(lease_path: &Path, current_owner_id: &str) -> AppResult<()> {
    let data = match fs::read(lease_path) {
        Ok(data) => data,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(AppError::io("read llama process lease", lease_path, error)),
    };
    let lease = match serde_json::from_slice::<LlamaLease>(&data) {
        Ok(lease) if lease.schema_version == LLAMA_LEASE_SCHEMA_VERSION => lease,
        _ => {
            remove_file_if_present(lease_path);
            return Ok(());
        }
    };
    if lease.owner_id == current_owner_id {
        return Ok(());
    }
    let Some(identity) = inspect_process(lease.llama_pid) else {
        remove_file_if_present(lease_path);
        return Ok(());
    };
    if !lease_matches_identity(&lease, &identity) {
        remove_file_if_present(lease_path);
        return Ok(());
    }

    let pid = Pid::from_u32(lease.llama_pid);
    let system = system_for_pid(pid);
    let Some(process) = system.process(pid) else {
        remove_file_if_present(lease_path);
        return Ok(());
    };
    if !process.kill() {
        return Err(AppError::Message(format!(
            "无法停止旧的 llama.cpp 进程 {}",
            lease.llama_pid
        )));
    }
    let deadline = Instant::now() + LLAMA_PROCESS_WAIT;
    while Instant::now() < deadline {
        match inspect_process(lease.llama_pid) {
            None => {
                remove_file_if_present(lease_path);
                return Ok(());
            }
            Some(current) if !lease_matches_identity(&lease, &current) => {
                remove_file_if_present(lease_path);
                return Ok(());
            }
            Some(_) => thread::sleep(Duration::from_millis(50)),
        }
    }
    Err(AppError::Message(format!(
        "旧的 llama.cpp 进程 {} 未在限定时间内退出",
        lease.llama_pid
    )))
}

fn write_llama_lease(app: &AppHandle, lease: &LlamaLease) -> AppResult<()> {
    let (service_dir, _, lease_path) = llama_service_paths(app)?;
    fs::create_dir_all(&service_dir)
        .map_err(|error| AppError::io("create llama service directory", &service_dir, error))?;
    let temporary = service_dir.join(format!(".process-{}.part", std::process::id()));
    fs::write(&temporary, serde_json::to_vec_pretty(lease)?)
        .map_err(|error| AppError::io("write llama process lease", &temporary, error))?;
    #[cfg(windows)]
    if lease_path.exists() {
        fs::remove_file(&lease_path)
            .map_err(|error| AppError::io("replace llama process lease", &lease_path, error))?;
    }
    fs::rename(&temporary, &lease_path)
        .map_err(|error| AppError::io("install llama process lease", &lease_path, error))?;
    Ok(())
}

fn remove_llama_lease(app: &AppHandle) {
    if let Ok((_, _, lease_path)) = llama_service_paths(app) {
        remove_file_if_present(&lease_path);
    }
}

fn remove_file_if_present(path: &Path) {
    if let Err(error) = fs::remove_file(path)
        && error.kind() != ErrorKind::NotFound
    {
        eprintln!("failed to remove {}: {error}", path.display());
    }
}

fn wait_for_spawn_identity(child: &mut Child, expected: &Path) -> AppResult<ProcessIdentity> {
    let pid = child.id();
    let deadline = Instant::now() + LLAMA_PROCESS_WAIT;
    while Instant::now() < deadline {
        if child
            .try_wait()
            .map_err(|error| AppError::Message(format!("检查 llama-server 进程失败: {error}")))?
            .is_some()
        {
            return Err(AppError::Message(
                "llama-server 在登记进程租约前退出".into(),
            ));
        }
        if let Some(identity) = inspect_process(pid) {
            if !paths_match(&identity.executable, expected) {
                return Err(AppError::Message(format!(
                    "llama-server 进程路径不匹配：{}",
                    identity.executable.display()
                )));
            }
            return Ok(identity);
        }
        thread::sleep(Duration::from_millis(25));
    }
    Err(AppError::Message(format!(
        "无法在限定时间内确认 llama-server 进程 {pid}"
    )))
}

fn inspect_process(pid: u32) -> Option<ProcessIdentity> {
    let pid = Pid::from_u32(pid);
    let system = system_for_pid(pid);
    let process = system.process(pid)?;
    Some(ProcessIdentity {
        executable: process.exe()?.to_path_buf(),
        started_at_unix: process.start_time(),
    })
}

fn system_for_pid(pid: Pid) -> System {
    let mut system = System::new();
    let pids = [pid];
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&pids),
        true,
        ProcessRefreshKind::nothing()
            .with_exe(UpdateKind::Always)
            .without_tasks(),
    );
    system
}

fn lease_matches_identity(lease: &LlamaLease, identity: &ProcessIdentity) -> bool {
    paths_match(&lease.executable, &identity.executable)
        && (lease.process_started_at_unix == 0
            || lease.process_started_at_unix == identity.started_at_unix)
}

fn paths_match(left: &Path, right: &Path) -> bool {
    normalized_path(left) == normalized_path(right)
}

fn normalized_path(path: &Path) -> PathBuf {
    fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn can_reuse_llama(status: &LlamaStatus, model_id: &str, child_is_running: bool) -> bool {
    child_is_running
        && status.model_id.as_deref() == Some(model_id)
        && matches!(status.state.as_str(), "starting" | "ready")
}

fn reserve_port() -> AppResult<u16> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| AppError::Message(format!("reserve llama-server port: {error}")))?;
    Ok(listener
        .local_addr()
        .map_err(|error| AppError::Message(format!("read llama-server port: {error}")))?
        .port())
}

#[cfg(windows)]
fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000);
}

#[cfg(not(windows))]
fn hide_console(_command: &mut Command) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn status(state: &str, model_id: Option<&str>) -> LlamaStatus {
        LlamaStatus {
            state: state.into(),
            model_id: model_id.map(str::to_owned),
            model_alias: None,
            model_label: None,
            endpoint: None,
            context_window: None,
            message: None,
        }
    }

    #[test]
    fn ensure_reuses_only_the_same_live_model() {
        assert!(can_reuse_llama(
            &status("ready", Some("model-a")),
            "model-a",
            true
        ));
        assert!(!can_reuse_llama(
            &status("ready", Some("model-a")),
            "model-b",
            true
        ));
        assert!(!can_reuse_llama(
            &status("ready", Some("model-a")),
            "model-a",
            false
        ));
        assert!(!can_reuse_llama(
            &status("failed", Some("model-a")),
            "model-a",
            true
        ));
    }

    #[test]
    fn lease_identity_rejects_pid_reuse_metadata() {
        let lease = LlamaLease {
            schema_version: LLAMA_LEASE_SCHEMA_VERSION,
            owner_id: "old-owner".into(),
            owner_pid: 10,
            llama_pid: 20,
            process_started_at_unix: 100,
            executable: PathBuf::from("/tmp/llama-server"),
            model_id: "model-a".into(),
            created_at_unix: 90,
        };
        assert!(lease_matches_identity(
            &lease,
            &ProcessIdentity {
                executable: PathBuf::from("/tmp/llama-server"),
                started_at_unix: 100,
            }
        ));
        assert!(!lease_matches_identity(
            &lease,
            &ProcessIdentity {
                executable: PathBuf::from("/tmp/llama-server"),
                started_at_unix: 101,
            }
        ));
        assert!(!lease_matches_identity(
            &lease,
            &ProcessIdentity {
                executable: PathBuf::from("/tmp/another-process"),
                started_at_unix: 100,
            }
        ));
    }

    #[test]
    fn stale_lease_with_missing_pid_is_removed() {
        let directory = std::env::temp_dir().join(format!(
            "local-dsh-stale-lease-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        fs::create_dir_all(&directory).expect("create test directory");
        let lease_path = directory.join("process.json");
        let lease = LlamaLease {
            schema_version: LLAMA_LEASE_SCHEMA_VERSION,
            owner_id: "old-owner".into(),
            owner_pid: u32::MAX,
            llama_pid: u32::MAX,
            process_started_at_unix: 1,
            executable: PathBuf::from("/missing/llama-server"),
            model_id: "model-a".into(),
            created_at_unix: 1,
        };
        fs::write(
            &lease_path,
            serde_json::to_vec(&lease).expect("serialize lease"),
        )
        .expect("write lease");

        reconcile_llama_lease(&lease_path, "current-owner").expect("reconcile stale lease");

        assert!(!lease_path.exists());
        let _ = fs::remove_dir_all(directory);
    }
}
