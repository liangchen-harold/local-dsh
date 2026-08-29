use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::ErrorKind,
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::Duration,
};

use serde::Serialize;
use serde_json::{Map, Value, json};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio_util::sync::CancellationToken;

use crate::{
    control::ControlBridge,
    error::{AppError, AppResult},
    features::failsafe::{self, PluginLoadFailure},
    models::DownloadProgress,
    runtime::{InstalledRuntime, safe_join},
};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DshStatus {
    pub state: String,
    pub message: Option<String>,
    pub url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recovery: Option<PluginLoadFailure>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub startup_log: Option<String>,
}

impl DshStatus {
    pub fn new(state: &str, message: impl Into<Option<String>>) -> Self {
        Self {
            state: state.into(),
            message: message.into(),
            url: None,
            recovery: None,
            startup_log: None,
        }
    }

    pub fn with_recovery(
        state: &str,
        message: impl Into<Option<String>>,
        recovery: PluginLoadFailure,
    ) -> Self {
        Self {
            state: state.into(),
            message: message.into(),
            url: None,
            recovery: Some(recovery),
            startup_log: None,
        }
    }

    pub fn with_startup_log(
        state: &str,
        message: impl Into<Option<String>>,
        startup_log: String,
    ) -> Self {
        Self {
            state: state.into(),
            message: message.into(),
            url: None,
            recovery: None,
            startup_log: Some(startup_log),
        }
    }
}

pub struct HostState {
    pub status: Mutex<DshStatus>,
    pub runtime: Mutex<Option<InstalledRuntime>>,
    pub dsh_child: Mutex<Option<Child>>,
    pub startup_lifecycle: Mutex<()>,
    pub failsafe: Mutex<failsafe::FailsafeState>,
    pub llama_child: Mutex<Option<Child>>,
    pub llama_lifecycle: Mutex<()>,
    pub llama_lease_lock: Mutex<Option<fs::File>>,
    pub llama_owner_id: String,
    pub downloads: Mutex<HashMap<String, CancellationToken>>,
    pub download_progress: Mutex<HashMap<String, DownloadProgress>>,
    pub llama_status: Mutex<crate::models::LlamaStatus>,
    pub control_bridge: Mutex<Option<ControlBridge>>,
}

impl Default for HostState {
    fn default() -> Self {
        Self {
            status: Mutex::new(DshStatus::new("preparing", None)),
            runtime: Mutex::new(None),
            dsh_child: Mutex::new(None),
            startup_lifecycle: Mutex::new(()),
            failsafe: Mutex::new(failsafe::FailsafeState::default()),
            llama_child: Mutex::new(None),
            llama_lifecycle: Mutex::new(()),
            llama_lease_lock: Mutex::new(None),
            llama_owner_id: format!(
                "{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos()
            ),
            downloads: Mutex::new(HashMap::new()),
            download_progress: Mutex::new(HashMap::new()),
            llama_status: Mutex::new(crate::models::LlamaStatus::stopped()),
            control_bridge: Mutex::new(None),
        }
    }
}

pub fn start_in_background(app: AppHandle) {
    set_status(&app, DshStatus::new("preparing", None));
    thread::spawn(move || {
        let state = app.state::<HostState>();
        let _lifecycle = state
            .startup_lifecycle
            .lock()
            .expect("DSH startup lifecycle poisoned");
        start_and_report(&app);
    });
}

pub(crate) fn start_and_report(app: &AppHandle) {
    if let Err(error) = start(app) {
        crate::diagnostics::record(app, "DSH startup", &error.to_string());
        match error {
            StartupError::DshFailed {
                message,
                startup_log: _,
                plugin_failure: Some(failure),
            } => {
                let state = app.state::<HostState>();
                let mut pending = state.failsafe.lock().expect("failsafe state poisoned");
                if !pending.recovery_in_progress {
                    pending.pending_plugin_recovery = Some(failure.clone());
                }
                drop(pending);
                set_status(
                    app,
                    DshStatus::with_recovery("failed", Some(message), failure),
                );
            }
            StartupError::DshFailed {
                message,
                startup_log,
                plugin_failure: None,
            } => set_status(
                app,
                DshStatus::with_startup_log(
                    "failed",
                    Some(message),
                    startup_report_with_profile_context(startup_log),
                ),
            ),
            error => {
                let message = error.to_string();
                set_status(
                    app,
                    DshStatus::with_startup_log(
                        "failed",
                        Some(message.clone()),
                        startup_report_with_profile_context(message),
                    ),
                );
            }
        }
    }
}

#[derive(Debug)]
enum StartupError {
    Other(AppError),
    DshFailed {
        message: String,
        startup_log: String,
        plugin_failure: Option<PluginLoadFailure>,
    },
}

impl From<AppError> for StartupError {
    fn from(error: AppError) -> Self {
        Self::Other(error)
    }
}

impl std::fmt::Display for StartupError {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Other(error) => error.fmt(formatter),
            Self::DshFailed { message, .. } => formatter.write_str(message),
        }
    }
}

fn start(app: &AppHandle) -> Result<(), StartupError> {
    failsafe::clear(&app.state::<HostState>().failsafe);
    stop_dsh(app);
    let app_data = app
        .path()
        .app_local_data_dir()
        .map_err(|error| AppError::Message(format!("resolve app local data directory: {error}")))?;
    let runtime = crate::runtime::install(&app_data, || {
        set_status(app, DshStatus::new("installing", None));
    })?;
    let bridge = crate::control::ensure_started(app)?;
    *app.state::<HostState>()
        .runtime
        .lock()
        .expect("runtime state poisoned") = Some(runtime.clone());
    ensure_desktop_profile(&runtime)?;
    set_status(app, DshStatus::new("starting", None));

    let port = reserve_port()?;
    let node = safe_join(&runtime.root, &runtime.manifest.entries.node)?;
    let dsh = safe_join(&runtime.root, &runtime.manifest.entries.dsh)?;
    let workspace = app_data.join("launch-workspace");
    let logs = app_data.join("logs");
    fs::create_dir_all(&workspace)
        .map_err(|error| AppError::io("create launch workspace", &workspace, error))?;
    fs::create_dir_all(&logs)
        .map_err(|error| AppError::io("create log directory", &logs, error))?;
    let log_path = logs.join("dsh.log");
    let log_offset = match fs::metadata(&log_path) {
        Ok(metadata) => metadata.len(),
        Err(error) if error.kind() == ErrorKind::NotFound => 0,
        Err(error) => return Err(AppError::io("inspect DSH log", &log_path, error).into()),
    };
    let stdout = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&log_path)
        .map_err(|error| AppError::io("open DSH log", &log_path, error))?;
    let stderr = stdout
        .try_clone()
        .map_err(|error| AppError::io("clone DSH log", &log_path, error))?;

    let mut command = Command::new(&node);
    let runtime_path = prepend_path(runtime.root.join("bin"))?;
    command.arg(&dsh).arg("--profile").arg("local-dsh");
    #[cfg(debug_assertions)]
    if let Some(patch) = std::env::var_os("LOCAL_DSH_DEV_PATCH_PATH") {
        command.arg("--patch").arg(patch);
    }
    command
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(port.to_string())
        .arg("--trusted-host")
        .arg("127.0.0.1")
        .arg("--no-open")
        .current_dir(&workspace)
        .stdin(Stdio::null())
        .stdout(Stdio::from(stdout))
        .stderr(Stdio::from(stderr));
    command.env("PATH", runtime_path);
    command.env("LOCAL_DSH_CONTROL_URL", &bridge.url);
    command.env("LOCAL_DSH_CONTROL_TOKEN", &bridge.token);
    command.env("LOCAL_DSH_LLAMA_API_KEY", &bridge.llama_api_key);
    hide_console(&mut command);
    let child = command
        .spawn()
        .map_err(|error| AppError::io("start DSH", &node, error))?;

    let state = app.state::<HostState>();
    *state.dsh_child.lock().expect("DSH child state poisoned") = Some(child);

    let url = format!("http://127.0.0.1:{port}");
    let ready_wait = wait_until_ready(app, &url, &log_path)?;
    match ready_wait {
        ReadyWait::Ready => {}
        outcome @ (ReadyWait::Exited | ReadyWait::TimedOut) => {
            let startup_log = truncate_startup_log(read_log_since(&log_path, log_offset)?);
            let exited = matches!(outcome, ReadyWait::Exited);
            let message = if exited {
                format!(
                    "DSH exited before becoming ready; see {}",
                    log_path.display()
                )
            } else {
                format!(
                    "DSH did not become ready within 60 seconds; see {}",
                    log_path.display()
                )
            };
            return Err(StartupError::DshFailed {
                message,
                plugin_failure: exited
                    .then(|| failsafe::detect_plugin_load_failure(&startup_log))
                    .flatten(),
                startup_log,
            });
        }
    }
    let ready = DshStatus {
        state: "ready".into(),
        message: None,
        url: Some(url.clone()),
        recovery: None,
        startup_log: None,
    };
    set_status(app, ready);
    navigate(app.get_webview_window("main"), &url)?;
    Ok(())
}

fn ensure_desktop_profile(runtime: &InstalledRuntime) -> AppResult<()> {
    const LEGACY_BUNDLE: &str = "@local-dsh/dsh-local-model";
    const LOCAL_DSH_BUNDLE: &str = "@local-dsh/local-dsh";
    const RUNTIME_PROFILE_MODULES: [&str; 2] = ["@dsh-fish/hub", "dshmarket"];
    const REQUIRED_BUNDLES: [&str; 5] = [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@dsh-fish/hub",
        "dshmarket",
        LOCAL_DSH_BUNDLE,
    ];

    let directory = crate::models::dsh_home()?
        .join("profiles")
        .join("local-dsh");
    fs::create_dir_all(&directory)
        .map_err(|error| AppError::io("create Local DSH profile", &directory, error))?;
    let package_path = directory.join("package.json");
    let mut package = if package_path.is_file() {
        let data = fs::read(&package_path)
            .map_err(|error| AppError::io("read Local DSH profile", &package_path, error))?;
        serde_json::from_slice::<Value>(&data)?
    } else {
        json!({
            "name": "dsh-profile-local-dsh",
            "private": true,
            "dependencies": {},
            "dsh": { "profile": { "bundles": [] } },
        })
    };
    let root = package.as_object_mut().ok_or_else(|| {
        AppError::Message("Local DSH profile package.json must be an object".into())
    })?;
    root.entry("name")
        .or_insert_with(|| Value::String("dsh-profile-local-dsh".into()));
    root.entry("private").or_insert(Value::Bool(true));
    let dependencies = root
        .entry("dependencies")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| {
            AppError::Message("Local DSH profile dependencies must be an object".into())
        })?;
    dependencies.remove(LEGACY_BUNDLE);
    dependencies.remove(LOCAL_DSH_BUNDLE);
    root.insert(
        "localDsh".to_owned(),
        json!({ "managed": true, "schemaVersion": 1 }),
    );
    let dsh = root
        .entry("dsh")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| AppError::Message("Local DSH profile dsh field must be an object".into()))?;
    let profile = dsh
        .entry("profile")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| AppError::Message("Local DSH profile manifest must be an object".into()))?;
    let existing = profile
        .get("bundles")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut bundles: Vec<Value> = REQUIRED_BUNDLES
        .iter()
        .map(|name| Value::String((*name).into()))
        .collect();
    for bundle in existing {
        if bundle
            .as_str()
            .is_some_and(|name| name != LEGACY_BUNDLE && !REQUIRED_BUNDLES.contains(&name))
        {
            bundles.push(bundle);
        }
    }
    profile.insert("bundles".to_owned(), Value::Array(bundles));
    write_json_atomically(&package_path, &package)?;

    let patch = directory.join("cordis.patch.yml");
    ensure_marketplace_patch(&patch)?;
    remove_legacy_profile_plugin(&directory)?;
    let local_plugin_source = match development_plugin_source() {
        Some(source) => source,
        None => safe_join(&runtime.root, &runtime.manifest.entries.local_dsh_plugin)?,
    };
    ensure_runtime_profile_module(runtime, LOCAL_DSH_BUNDLE, &local_plugin_source, true)?;
    for package in RUNTIME_PROFILE_MODULES {
        let source = safe_join(&runtime.root, &format!("lib/node_modules/{package}"))?;
        ensure_runtime_profile_module(runtime, package, &source, false)?;
    }
    let workspace = directory.join("pnpm-workspace.yaml");
    if !workspace.exists() {
        fs::write(
            &workspace,
            "packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n",
        )
        .map_err(|error| AppError::io("create Local DSH profile workspace", &workspace, error))?;
    }
    Ok(())
}

fn ensure_runtime_profile_module(
    runtime: &InstalledRuntime,
    package: &str,
    source: &Path,
    replace_non_runtime_link: bool,
) -> AppResult<()> {
    if !source.join("package.json").is_file() {
        return Err(AppError::Message(format!(
            "embedded runtime module is missing its package.json: {}",
            source.display()
        )));
    }
    let modules = crate::models::dsh_home()?
        .join("profiles")
        .join("node_modules");
    let destination = modules.join(package);
    let parent = destination.parent().ok_or_else(|| {
        AppError::Message(format!(
            "resolve profile module parent for package {package}"
        ))
    })?;
    fs::create_dir_all(parent)
        .map_err(|error| AppError::io("create Local DSH module fallback", parent, error))?;

    match fs::symlink_metadata(&destination) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            let target = fs::read_link(&destination).map_err(|error| {
                AppError::io("read Local DSH module fallback", &destination, error)
            })?;
            if target == source {
                return Ok(());
            }
            let runtime_directory = runtime.root.parent().ok_or_else(|| {
                AppError::Message(format!(
                    "resolve embedded runtime directory for module {package}"
                ))
            })?;
            if !replace_non_runtime_link && !target.starts_with(runtime_directory) {
                return Ok(());
            }
        }
        Ok(_) => return Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            return Err(AppError::io(
                "inspect Local DSH module fallback",
                &destination,
                error,
            ));
        }
    }

    let temporary = destination.with_extension(format!("link-{}", std::process::id()));
    if temporary.exists() {
        return Err(AppError::Message(format!(
            "Local DSH module fallback temporary path already exists: {}",
            temporary.display()
        )));
    }
    create_directory_link(&source, &temporary)
        .map_err(|error| AppError::io("create Local DSH module fallback", &temporary, error))?;
    #[cfg(windows)]
    if fs::symlink_metadata(&destination).is_ok() {
        fs::remove_file(&destination).map_err(|error| {
            AppError::io("replace Local DSH module fallback", &destination, error)
        })?;
    }
    fs::rename(&temporary, &destination)
        .map_err(|error| AppError::io("install Local DSH module fallback", &destination, error))?;
    Ok(())
}

fn remove_legacy_profile_plugin(profile: &Path) -> AppResult<()> {
    let scope = profile.join("node_modules").join("@local-dsh");
    for legacy_name in ["dsh-local-model", ".ignored_dsh-local-model"] {
        let legacy = scope.join(legacy_name);
        remove_directory_entry(&legacy).map_err(|error| {
            AppError::io("remove legacy Local DSH profile plugin", &legacy, error)
        })?;
    }

    let destination = scope.join("local-dsh");
    match fs::symlink_metadata(&destination) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(AppError::io(
            "inspect legacy Local DSH profile plugin",
            &destination,
            error,
        )),
        Ok(_) if destination.join(".local-dsh-runtime").is_file() => {
            remove_directory_entry(&destination).map_err(|error| {
                AppError::io(
                    "remove legacy Local DSH profile plugin",
                    &destination,
                    error,
                )
            })
        }
        Ok(_) => Err(AppError::Message(format!(
            "refusing to replace unmanaged Local DSH profile plugin: {}",
            destination.display()
        ))),
    }
}

const MARKETPLACE_PATCH_START: &str = "# Local DSH marketplace selection (managed)";
const MARKETPLACE_PATCH_END: &str = "# End Local DSH marketplace selection";

fn ensure_marketplace_patch(path: &Path) -> AppResult<()> {
    let current = match fs::read_to_string(path) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => return Err(AppError::io("read Local DSH profile patch", path, error)),
    };
    if current.contains(MARKETPLACE_PATCH_START) && current.contains(MARKETPLACE_PATCH_END) {
        return Ok(());
    }
    let base = if current.trim() == "[]" {
        ""
    } else {
        current.trim_end()
    };
    let next = format!(
        "{base}{}{MARKETPLACE_PATCH_START}\n- id: hub\n  disabled: true\n- id: dsh-market\n  disabled: true\n{MARKETPLACE_PATCH_END}\n",
        if base.is_empty() { "" } else { "\n\n" },
    );
    let temporary = path.with_extension("yml.part");
    fs::write(&temporary, next)
        .map_err(|error| AppError::io("write Local DSH profile patch", &temporary, error))?;
    #[cfg(windows)]
    if path.exists() {
        fs::remove_file(path)
            .map_err(|error| AppError::io("replace Local DSH profile patch", path, error))?;
    }
    fs::rename(&temporary, path)
        .map_err(|error| AppError::io("install Local DSH profile patch", path, error))?;
    Ok(())
}

#[cfg(debug_assertions)]
fn development_plugin_source() -> Option<PathBuf> {
    std::env::var_os("LOCAL_DSH_PLUGIN_DEV_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

#[cfg(not(debug_assertions))]
fn development_plugin_source() -> Option<PathBuf> {
    None
}

fn remove_directory_entry(path: &Path) -> std::io::Result<()> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if metadata.file_type().is_symlink() || metadata.is_file() {
        fs::remove_file(path)
    } else if metadata.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

#[cfg(unix)]
fn create_directory_link(source: &Path, destination: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(source, destination)
}

#[cfg(windows)]
fn create_directory_link(source: &Path, destination: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_dir(source, destination)
}

fn write_json_atomically(path: &Path, value: &Value) -> AppResult<()> {
    let temporary = path.with_extension("json.part");
    let mut data = serde_json::to_vec_pretty(value)?;
    data.push(b'\n');
    if fs::read(path).is_ok_and(|current| current == data) {
        return Ok(());
    }
    fs::write(&temporary, data)
        .map_err(|error| AppError::io("write Local DSH profile", &temporary, error))?;
    #[cfg(windows)]
    if path.exists() {
        fs::remove_file(path)
            .map_err(|error| AppError::io("replace Local DSH profile", path, error))?;
    }
    fs::rename(&temporary, path)
        .map_err(|error| AppError::io("install Local DSH profile", path, error))?;
    Ok(())
}

enum ReadyWait {
    Ready,
    Exited,
    TimedOut,
}

fn wait_until_ready(app: &AppHandle, url: &str, log_path: &Path) -> AppResult<ReadyWait> {
    let client = reqwest::blocking::Client::builder()
        .no_proxy()
        .timeout(Duration::from_secs(1))
        .build()?;
    for _ in 0..120 {
        let exited = {
            let state = app.state::<HostState>();
            let mut child = state.dsh_child.lock().expect("DSH child state poisoned");
            match child.as_mut() {
                Some(child) => child
                    .try_wait()
                    .map_err(|error| AppError::io("check DSH process", log_path, error))?
                    .is_some(),
                None => true,
            }
        };
        if exited {
            return Ok(ReadyWait::Exited);
        }
        if client
            .get(url)
            .send()
            .is_ok_and(|response| response.status().is_success())
        {
            return Ok(ReadyWait::Ready);
        }
        thread::sleep(Duration::from_millis(500));
    }
    Ok(ReadyWait::TimedOut)
}

fn read_log_since(path: &Path, offset: u64) -> AppResult<String> {
    let contents = fs::read(path).map_err(|error| AppError::io("read DSH log", path, error))?;
    let offset = usize::try_from(offset)
        .unwrap_or(contents.len())
        .min(contents.len());
    Ok(String::from_utf8_lossy(&contents[offset..]).into_owned())
}

fn truncate_startup_log(log: String) -> String {
    const MAX_LOG_LENGTH: usize = 64 * 1024;
    if log.len() <= MAX_LOG_LENGTH {
        return log;
    }
    let mut start = log.len() - MAX_LOG_LENGTH;
    while !log.is_char_boundary(start) {
        start += 1;
    }
    format!("… earlier startup output omitted\n{}", &log[start..])
}

fn startup_report_with_profile_context(mut report: String) -> String {
    const MAX_PROFILE_FILE_LENGTH: usize = 32 * 1024;
    let profile = match crate::models::dsh_home() {
        Ok(home) => home.join("profiles").join("local-dsh"),
        Err(error) => {
            report.push_str(&format!(
                "\n\n--- Local DSH profile files ---\n<cannot resolve DSH_HOME: {error}>"
            ));
            return report;
        }
    };

    for file_name in ["cordis.yml", "cordis.patch.yml", "package.json"] {
        let path = profile.join(file_name);
        report.push_str(&format!("\n\n--- {} ---\n", path.display()));
        match fs::read(&path) {
            Ok(contents) => report.push_str(&truncate_profile_file(
                String::from_utf8_lossy(&contents).into_owned(),
                MAX_PROFILE_FILE_LENGTH,
            )),
            Err(error) if error.kind() == ErrorKind::NotFound => report.push_str("<not found>"),
            Err(error) => report.push_str(&format!("<cannot read file: {error}>")),
        }
    }
    report
}

fn truncate_profile_file(contents: String, max_length: usize) -> String {
    if contents.len() <= max_length {
        return contents;
    }
    let mut end = max_length;
    while !contents.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n… file output omitted", &contents[..end])
}

fn reserve_port() -> AppResult<u16> {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|error| AppError::Message(format!("reserve DSH port: {error}")))?;
    let port = listener
        .local_addr()
        .map_err(|error| AppError::Message(format!("read reserved DSH port: {error}")))?
        .port();
    drop(listener);
    Ok(port)
}

pub(crate) fn prepend_path(directory: PathBuf) -> AppResult<std::ffi::OsString> {
    let mut paths = vec![directory];
    if let Some(current) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&current));
    }
    std::env::join_paths(paths)
        .map_err(|error| AppError::Message(format!("construct runtime PATH: {error}")))
}

fn navigate(window: Option<WebviewWindow>, url: &str) -> AppResult<()> {
    let window = window.ok_or_else(|| AppError::Message("main window does not exist".into()))?;
    let parsed = url::Url::parse(url)
        .map_err(|error| AppError::Message(format!("parse DSH URL: {error}")))?;
    window
        .navigate(parsed)
        .map_err(|error| AppError::Message(format!("open DSH: {error}")))
}

pub(crate) fn set_status(app: &AppHandle, status: DshStatus) {
    let state = app.state::<HostState>();
    *state.status.lock().expect("DSH status poisoned") = status.clone();
    let _ = app.emit("dsh-status", &status);
}

pub fn stop_all(app: &AppHandle) {
    for cancel in app
        .state::<HostState>()
        .downloads
        .lock()
        .expect("download state poisoned")
        .values()
    {
        cancel.cancel();
    }
    stop_dsh(app);
    crate::models::shutdown_llama(app);
    let state = app.state::<HostState>();
    if let Some(bridge) = state
        .control_bridge
        .lock()
        .expect("control bridge state poisoned")
        .take()
    {
        bridge.stop();
    }
}

fn stop_dsh(app: &AppHandle) {
    let state = app.state::<HostState>();
    if let Some(mut child) = state
        .dsh_child
        .lock()
        .expect("DSH child state poisoned")
        .take()
    {
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(windows)]
pub(crate) fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000);
}

#[cfg(not(windows))]
pub(crate) fn hide_console(_command: &mut Command) {}
