use std::{
    collections::{BTreeMap, BTreeSet},
    fs::{self, File, OpenOptions},
    io::{ErrorKind, Read},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::OnceLock,
    thread,
    time::{Duration, Instant},
};

use fs2::FileExt;
use reqwest::{StatusCode, blocking::Client, header::RANGE};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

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
const PRIMARY_SPEED_WINDOW: Duration = Duration::from_secs(20);
const PRIMARY_MIN_BYTES_PER_SECOND: u64 = 20 * 1024;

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
    hardware_matrix: HardwareMatrix,
}

#[derive(Clone, Debug, Deserialize)]
struct HardwareMatrix {
    macos: BTreeMap<String, HardwareProfile>,
    windows: BTreeMap<String, HardwareProfile>,
    linux: BTreeMap<String, HardwareProfile>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HardwareProfile {
    capacity_metric: CapacityMetric,
    tiers: Vec<HardwareTier>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
enum CapacityMetric {
    #[serde(rename = "unifiedMemoryGiB")]
    UnifiedMemoryGiB,
    #[serde(rename = "dedicatedVramGiB")]
    DedicatedVramGiB,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HardwareTier {
    #[serde(rename = "minCapacityGiB")]
    min_capacity_gib: u64,
    recommended_model_id: String,
    models: BTreeMap<String, ModelRuntimeProfile>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelRuntimeProfile {
    context_window: u64,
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
    sources: ModelFileSources,
    size: u64,
    sha256: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelFileSources {
    hugging_face: String,
    model_scope: String,
}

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
    platform: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    backend: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    capacity_metric: Option<CapacityMetric>,
    #[serde(rename = "capacityGiB")]
    #[serde(skip_serializing_if = "Option::is_none")]
    capacity_gib: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    recommended_model_id: Option<String>,
}

pub struct ModelCatalogState {
    pub models: Vec<ModelStatus>,
    pub hardware: HardwareRecommendation,
}

#[derive(Clone, Debug)]
struct HardwareResolution {
    recommendation: HardwareRecommendation,
    known: bool,
    recommended_model_id: Option<String>,
    model_profiles: BTreeMap<String, ModelRuntimeProfile>,
    minimum_capacity_by_model: BTreeMap<String, u64>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fallback_reason: Option<String>,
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

impl HardwareMatrix {
    fn profile(&self, platform: &str, backend: &str) -> Option<&HardwareProfile> {
        match platform {
            "macos" => self.macos.get(backend),
            "windows" => self.windows.get(backend),
            "linux" => self.linux.get(backend),
            _ => None,
        }
    }

    fn profiles(&self) -> impl Iterator<Item = (&str, &str, &HardwareProfile)> {
        self.macos
            .iter()
            .map(|(backend, profile)| ("macos", backend.as_str(), profile))
            .chain(
                self.windows
                    .iter()
                    .map(|(backend, profile)| ("windows", backend.as_str(), profile)),
            )
            .chain(
                self.linux
                    .iter()
                    .map(|(backend, profile)| ("linux", backend.as_str(), profile)),
            )
    }
}

fn current_hardware() -> (&'static str, Option<&'static str>, Option<u64>) {
    #[cfg(target_os = "macos")]
    {
        static CAPACITY_GIB: OnceLock<u64> = OnceLock::new();
        const GIB: u64 = 1024 * 1024 * 1024;
        let capacity_gib = *CAPACITY_GIB.get_or_init(|| {
            let mut system = System::new();
            system.refresh_memory();
            system.total_memory().saturating_add(GIB / 2) / GIB
        });
        return ("macos", Some("metal"), Some(capacity_gib));
    }

    #[cfg(target_os = "windows")]
    {
        return ("windows", None, None);
    }

    #[cfg(target_os = "linux")]
    {
        return ("linux", None, None);
    }

    #[allow(unreachable_code)]
    (std::env::consts::OS, None, None)
}

fn resolve_hardware(catalog: &Catalog) -> HardwareResolution {
    let (platform, backend, capacity_gib) = current_hardware();
    resolve_hardware_for(catalog, platform, backend, capacity_gib)
}

fn resolve_hardware_for(
    catalog: &Catalog,
    platform: &str,
    backend: Option<&str>,
    capacity_gib: Option<u64>,
) -> HardwareResolution {
    let profile = backend.and_then(|backend| catalog.hardware_matrix.profile(platform, backend));
    let selected_tier = profile.and_then(|profile| {
        capacity_gib.and_then(|capacity| {
            profile
                .tiers
                .iter()
                .filter(|tier| tier.min_capacity_gib <= capacity)
                .max_by_key(|tier| tier.min_capacity_gib)
        })
    });
    let minimum_capacity_by_model = profile
        .into_iter()
        .flat_map(|profile| &profile.tiers)
        .flat_map(|tier| {
            tier.models
                .keys()
                .map(move |model_id| (model_id.clone(), tier.min_capacity_gib))
        })
        .fold(
            BTreeMap::<String, u64>::new(),
            |mut result, (model_id, capacity)| {
                result
                    .entry(model_id)
                    .and_modify(|current| *current = (*current).min(capacity))
                    .or_insert(capacity);
                result
            },
        );
    let recommended_model_id = selected_tier.map(|tier| tier.recommended_model_id.clone());
    let model_profiles = selected_tier
        .map(|tier| tier.models.clone())
        .unwrap_or_default();
    HardwareResolution {
        recommendation: HardwareRecommendation {
            platform: platform.into(),
            backend: backend.map(str::to_owned),
            capacity_metric: profile.map(|profile| profile.capacity_metric),
            capacity_gib,
            recommended_model_id: recommended_model_id.clone(),
        },
        known: profile.is_some_and(|profile| !profile.tiers.is_empty()) && capacity_gib.is_some(),
        recommended_model_id,
        model_profiles,
        minimum_capacity_by_model,
    }
}

pub fn model_catalog(app: &AppHandle) -> AppResult<ModelCatalogState> {
    let catalog = catalog()?;
    let hardware = resolve_hardware(&catalog);
    let home = dsh_home()?;
    let state = app.state::<HostState>();
    let downloading = state.downloads.lock().expect("download state poisoned");
    let progress = state
        .download_progress
        .lock()
        .expect("download progress state poisoned");
    let models = catalog
        .models
        .into_iter()
        .map(|model| {
            let installed = installation_valid(&home, &model);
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

pub fn start_model_download(app: &AppHandle, model_id: String) -> AppResult<()> {
    let model = find_model(&model_id)?;
    let cancel = CancellationToken::new();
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
            source: Some(DownloadSource::HuggingFace.id().into()),
            fallback_reason: None,
            message: None,
        },
    );
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = download_model(&app, &model, &cancel).await;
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
                        source: None,
                        fallback_reason: None,
                        message: None,
                    },
                );
                let llama_app = app.clone();
                let llama_model_id = model.id.clone();
                let llama_result =
                    tokio::task::spawn_blocking(move || ensure_llama(&llama_app, &llama_model_id))
                        .await;
                match llama_result {
                    Ok(Ok(_)) => {}
                    Ok(Err(error)) => {
                        publish_llama_failure(&app, Some(&model), error.to_string());
                    }
                    Err(error) => publish_llama_failure(
                        &app,
                        Some(&model),
                        format!("等待 Local DSH 服务启动任务失败: {error}"),
                    ),
                }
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
    let state = app.state::<HostState>();
    if let Some(cancel) = state
        .downloads
        .lock()
        .expect("download state poisoned")
        .get(model_id)
    {
        cancel.cancel();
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
            source: previous.as_ref().and_then(|value| value.source.clone()),
            fallback_reason: previous
                .as_ref()
                .and_then(|value| value.fallback_reason.clone()),
            message,
        },
    );
}

fn catalog() -> AppResult<Catalog> {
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

async fn download_model(
    app: &AppHandle,
    model: &ModelDefinition,
    cancel: &CancellationToken,
) -> AppResult<()> {
    let home = dsh_home()?;
    let directory = model_dir(&home, &model.id);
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

fn ensure_llama_inner(
    app: &AppHandle,
    model_id: &str,
    requested_port: u16,
) -> AppResult<LlamaStatus> {
    let catalog = catalog()?;
    let hardware = resolve_hardware(&catalog);
    let context_window = hardware
        .model_profiles
        .get(model_id)
        .map(|profile| profile.context_window);
    let model = catalog
        .models
        .into_iter()
        .find(|model| model.id == model_id)
        .ok_or_else(|| AppError::Message(format!("unknown model: {model_id}")))?;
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
        .arg("--parallel")
        .arg("1");
    if let Some(context_window) = context_window {
        command.arg("--ctx-size").arg(context_window.to_string());
    }
    command
        // Unsupported or unknown hardware keeps ctx-size unset and falls back to llama.cpp fit.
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
        .truncate(false)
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

    #[test]
    fn macos_hardware_matrix_selects_model_specific_profiles() {
        let catalog = catalog().expect("parse embedded model catalog");

        let eight = resolve_hardware_for(&catalog, "macos", Some("metal"), Some(8));
        assert!(eight.known);
        assert_eq!(
            eight.recommended_model_id.as_deref(),
            Some("qwen3.5-4b-q4-k-m")
        );
        assert_eq!(
            eight
                .model_profiles
                .get("qwen3.5-4b-q4-k-m")
                .map(|profile| profile.context_window),
            Some(65_536)
        );
        assert!(!eight.model_profiles.contains_key("qwen3.5-9b-q4-k-m"));

        let sixteen = resolve_hardware_for(&catalog, "macos", Some("metal"), Some(16));
        assert_eq!(
            sixteen.recommended_model_id.as_deref(),
            Some("qwen3.5-9b-q4-k-m")
        );
        assert_eq!(
            sixteen
                .model_profiles
                .get("qwen3.5-9b-q4-k-m")
                .map(|profile| profile.context_window),
            Some(131_072)
        );
        assert_eq!(
            sixteen
                .minimum_capacity_by_model
                .get("qwen3.8-27b-ud-q4-k-m"),
            Some(&32)
        );

        let thirty_two = resolve_hardware_for(&catalog, "macos", Some("metal"), Some(32));
        assert_eq!(
            thirty_two
                .model_profiles
                .get("qwen3.8-27b-ud-q4-k-m")
                .map(|profile| profile.context_window),
            Some(65_536)
        );

        let forty_eight = resolve_hardware_for(&catalog, "macos", Some("metal"), Some(48));
        assert_eq!(
            forty_eight
                .model_profiles
                .get("qwen3.8-27b-ud-q4-k-m")
                .map(|profile| profile.context_window),
            Some(262_144)
        );
    }

    #[test]
    fn unmeasured_cuda_matrix_stays_unknown() {
        let catalog = catalog().expect("parse embedded model catalog");
        for platform in ["windows", "linux"] {
            let resolution = resolve_hardware_for(&catalog, platform, Some("cuda"), Some(24));
            assert!(!resolution.known);
            assert!(resolution.recommended_model_id.is_none());
            assert!(resolution.model_profiles.is_empty());
        }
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
