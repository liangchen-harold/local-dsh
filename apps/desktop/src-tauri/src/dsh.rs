use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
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
    models::DownloadProgress,
    runtime::{InstalledRuntime, safe_join},
};

#[derive(Clone, Debug, Serialize)]
pub struct DshStatus {
    pub state: String,
    pub message: Option<String>,
    pub url: Option<String>,
}

impl DshStatus {
    pub fn new(state: &str, message: impl Into<Option<String>>) -> Self {
        Self {
            state: state.into(),
            message: message.into(),
            url: None,
        }
    }
}

pub struct HostState {
    pub status: Mutex<DshStatus>,
    pub runtime: Mutex<Option<InstalledRuntime>>,
    pub dsh_child: Mutex<Option<Child>>,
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
        if let Err(error) = start(&app) {
            set_status(&app, DshStatus::new("failed", Some(error.to_string())));
        }
    });
}

pub fn start(app: &AppHandle) -> AppResult<()> {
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
    if let Err(error) = crate::models::ensure_preferred_llama(app) {
        crate::models::publish_startup_failure(app, error.to_string());
    }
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
    command.arg(&dsh).arg("--profile").arg(DESKTOP_PROFILE);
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
    command.env("DSH_PROFILE", DESKTOP_PROFILE);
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
    wait_until_ready(app, &url, &log_path)?;
    let ready = DshStatus {
        state: "ready".into(),
        message: None,
        url: Some(url.clone()),
    };
    set_status(app, ready);
    navigate(app.get_webview_window("main"), &url)?;
    Ok(())
}

const DESKTOP_PROFILE: &str = "local-dsh";
const MANAGED_PLUGIN_SPEC: &str = "file:./.managed/@local-dsh/local-dsh";
const MANAGED_HUB_SPEC: &str = "file:./.managed/@dsh-fish/hub";
const HUB_PLUGIN: &str = "@dsh-fish/hub";

fn ensure_desktop_profile(runtime: &InstalledRuntime) -> AppResult<()> {
    const LEGACY_BUNDLE: &str = "@local-dsh/dsh-local-model";
    const REQUIRED_BUNDLES: [&str; 4] = [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@local-dsh/local-dsh",
        HUB_PLUGIN,
    ];

    let directory = crate::models::dsh_home()?
        .join("profiles")
        .join(DESKTOP_PROFILE);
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
    dependencies.insert(
        "@local-dsh/local-dsh".to_owned(),
        Value::String(MANAGED_PLUGIN_SPEC.into()),
    );
    dependencies.insert(
        HUB_PLUGIN.to_owned(),
        Value::String(MANAGED_HUB_SPEC.into()),
    );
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
    if !patch.exists() {
        fs::write(&patch, "[]\n")
            .map_err(|error| AppError::io("create Local DSH profile patch", &patch, error))?;
    }
    let workspace = directory.join("pnpm-workspace.yaml");
    if !workspace.exists() {
        fs::write(
            &workspace,
            "packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n",
        )
        .map_err(|error| AppError::io("create Local DSH profile workspace", &workspace, error))?;
    }
    install_profile_plugin(&directory, runtime)?;
    mirror_managed_plugin(&directory, runtime)?;
    // The file: snapshot under .managed must stay a regular runtime copy.
    // Debug lib overlay is only for the node_modules load path, and only after mirroring.
    overlay_development_plugin_lib(&directory)?;
    install_hub_plugin(&directory, runtime)?;
    mirror_managed_hub_plugin(&directory, runtime)?;
    Ok(())
}

fn install_profile_plugin(profile: &Path, runtime: &InstalledRuntime) -> AppResult<()> {
    let source = safe_join(&runtime.root, &runtime.manifest.entries.local_dsh_plugin)?;
    let scope = profile.join("node_modules").join("@local-dsh");
    let destination = scope.join("local-dsh");
    fs::create_dir_all(&scope)
        .map_err(|error| AppError::io("create Local DSH plugin scope", &scope, error))?;
    for legacy_name in ["dsh-local-model", ".ignored_dsh-local-model"] {
        let legacy = scope.join(legacy_name);
        if legacy.exists() {
            fs::remove_dir_all(&legacy).map_err(|error| {
                AppError::io("remove legacy Local DSH profile plugin", &legacy, error)
            })?;
        }
    }
    let marker = destination.join(".local-dsh-runtime");
    let development_marker = destination.join(".local-dsh-dev");
    let lib_is_link = fs::symlink_metadata(destination.join("lib"))
        .is_ok_and(|metadata| metadata.file_type().is_symlink());
    if marker.is_file()
        && fs::read_to_string(&marker)
            .is_ok_and(|value| value.trim() == runtime.manifest.runtime_id)
        && destination.join("package.json").is_file()
        && destination.join("lib/index.js").is_file()
        && destination.join("lib/client.js").is_file()
        && (development_plugin_source().is_some() || (!development_marker.exists() && !lib_is_link))
    {
        return Ok(());
    }

    let partial = scope.join(format!(".local-dsh.part-{}", std::process::id()));
    if partial.exists() {
        fs::remove_dir_all(&partial)
            .map_err(|error| AppError::io("remove partial Local DSH plugin", &partial, error))?;
    }
    copy_directory(&source, &partial)?;
    fs::write(
        partial.join(".local-dsh-runtime"),
        &runtime.manifest.runtime_id,
    )
    .map_err(|error| AppError::io("write Local DSH plugin marker", &partial, error))?;
    if destination.exists() {
        fs::remove_dir_all(&destination).map_err(|error| {
            AppError::io("replace Local DSH profile plugin", &destination, error)
        })?;
    }
    fs::rename(&partial, &destination)
        .map_err(|error| AppError::io("install Local DSH profile plugin", &destination, error))?;
    Ok(())
}

fn mirror_managed_plugin(profile: &Path, runtime: &InstalledRuntime) -> AppResult<()> {
    let source = safe_join(&runtime.root, &runtime.manifest.entries.local_dsh_plugin)?;
    if !source.join("package.json").is_file() {
        return Err(AppError::Message(
            "embedded Local DSH plugin is missing package.json".into(),
        ));
    }
    let scope = profile.join(".managed").join("@local-dsh");
    let destination = scope.join("local-dsh");
    fs::create_dir_all(&scope)
        .map_err(|error| AppError::io("create managed Local DSH plugin scope", &scope, error))?;
    let partial = scope.join(format!(".local-dsh.part-{}", std::process::id()));
    if partial.exists() {
        fs::remove_dir_all(&partial).map_err(|error| {
            AppError::io("remove partial managed Local DSH plugin", &partial, error)
        })?;
    }
    copy_directory(&source, &partial)?;
    if destination.exists() {
        fs::remove_dir_all(&destination).map_err(|error| {
            AppError::io("replace managed Local DSH plugin", &destination, error)
        })?;
    }
    fs::rename(&partial, &destination)
        .map_err(|error| AppError::io("install managed Local DSH plugin", &destination, error))?;
    Ok(())
}

fn install_hub_plugin(profile: &Path, runtime: &InstalledRuntime) -> AppResult<()> {
    let source = safe_join(&runtime.root, &runtime.manifest.entries.dsh_fish_hub)?;
    let destination = profile.join("node_modules").join("@dsh-fish").join("hub");
    let marker = destination.join(".local-dsh-runtime");
    if marker.is_file()
        && fs::read_to_string(&marker)
            .is_ok_and(|value| value.trim() == runtime.manifest.runtime_id)
        && plugin_tree_ready(&destination)
    {
        return Ok(());
    }
    replace_plugin_directory(
        &source,
        &destination,
        Some(&runtime.manifest.runtime_id),
        "dsh.fish hub plugin",
    )
}

fn mirror_managed_hub_plugin(profile: &Path, runtime: &InstalledRuntime) -> AppResult<()> {
    let source = safe_join(&runtime.root, &runtime.manifest.entries.dsh_fish_hub)?;
    let destination = profile.join(".managed").join("@dsh-fish").join("hub");
    replace_plugin_directory(&source, &destination, None, "managed dsh.fish hub plugin")
}

fn plugin_tree_ready(path: &Path) -> bool {
    path.join("package.json").is_file()
        && path.join("lib/index.js").is_file()
        && path.join("lib/client.js").is_file()
}

fn replace_plugin_directory(
    source: &Path,
    destination: &Path,
    runtime_id: Option<&str>,
    label: &str,
) -> AppResult<()> {
    if !plugin_tree_ready(source) {
        return Err(AppError::Message(format!(
            "embedded {label} is missing package files"
        )));
    }
    let Some(scope) = destination.parent() else {
        return Err(AppError::Message(format!(
            "{label} destination is missing a parent directory"
        )));
    };
    fs::create_dir_all(scope).map_err(|error| {
        AppError::Message(format!(
            "create {label} scope ({}): {error}",
            scope.display()
        ))
    })?;
    let partial = scope.join(format!(
        ".part-{}-{}",
        destination
            .file_name()
            .map(|name| name.to_string_lossy())
            .unwrap_or_default(),
        std::process::id()
    ));
    if partial.exists() {
        fs::remove_dir_all(&partial).map_err(|error| {
            AppError::Message(format!(
                "remove partial {label} ({}): {error}",
                partial.display()
            ))
        })?;
    }
    copy_directory(source, &partial)?;
    if let Some(runtime_id) = runtime_id {
        fs::write(partial.join(".local-dsh-runtime"), runtime_id).map_err(|error| {
            AppError::Message(format!(
                "write {label} marker ({}): {error}",
                partial.display()
            ))
        })?;
    }
    if destination.exists() {
        fs::remove_dir_all(destination).map_err(|error| {
            AppError::Message(format!(
                "replace {label} ({}): {error}",
                destination.display()
            ))
        })?;
    }
    fs::rename(&partial, destination).map_err(|error| {
        AppError::Message(format!(
            "install {label} ({}): {error}",
            destination.display()
        ))
    })?;
    Ok(())
}

fn overlay_development_plugin_lib(profile: &Path) -> AppResult<()> {
    let Some(source) = development_plugin_source() else {
        return Ok(());
    };
    let destination = profile
        .join("node_modules")
        .join("@local-dsh")
        .join("local-dsh");
    if !destination.join("package.json").is_file() {
        return Err(AppError::Message(
            "Local DSH profile plugin is missing after install".into(),
        ));
    }
    install_development_plugin_lib(&destination, &source)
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

fn install_development_plugin_lib(destination: &Path, source: &Path) -> AppResult<()> {
    let source = source.join("lib");
    for filename in ["index.js", "client.js"] {
        let entry = source.join(filename);
        if !entry.is_file() {
            return Err(AppError::Message(format!(
                "development plugin bundle is missing: {}",
                entry.display()
            )));
        }
    }

    let link = destination.join("lib");
    let temporary = destination.join(format!(".lib.dev-{}", std::process::id()));
    remove_directory_entry(&temporary).map_err(|error| {
        AppError::io(
            "remove partial Local DSH development link",
            &temporary,
            error,
        )
    })?;
    create_development_directory_link(&source, &temporary).map_err(|error| {
        AppError::io(
            "create Local DSH development link (enable Windows Developer Mode if required)",
            &temporary,
            error,
        )
    })?;
    remove_directory_entry(&link)
        .map_err(|error| AppError::io("replace Local DSH plugin lib", &link, error))?;
    fs::rename(&temporary, &link)
        .map_err(|error| AppError::io("install Local DSH development link", &link, error))?;
    fs::write(
        destination.join(".local-dsh-dev"),
        source.to_string_lossy().as_bytes(),
    )
    .map_err(|error| AppError::io("write Local DSH development marker", destination, error))?;
    Ok(())
}

fn remove_directory_entry(path: &Path) -> std::io::Result<()> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    if metadata.is_dir() || path.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

#[cfg(unix)]
fn create_development_directory_link(source: &Path, destination: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(source, destination)
}

#[cfg(windows)]
fn create_development_directory_link(source: &Path, destination: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_dir(source, destination)
}

fn copy_directory(source: &Path, destination: &Path) -> AppResult<()> {
    fs::create_dir_all(destination)
        .map_err(|error| AppError::io("create plugin directory", destination, error))?;
    let entries = fs::read_dir(source)
        .map_err(|error| AppError::io("read embedded plugin", source, error))?;
    for entry in entries {
        let entry =
            entry.map_err(|error| AppError::io("read embedded plugin entry", source, error))?;
        let source_path = entry.path();
        let destination_path = destination.join(entry.file_name());
        let file_type = entry
            .file_type()
            .map_err(|error| AppError::io("inspect embedded plugin", &source_path, error))?;
        if file_type.is_dir() {
            copy_directory(&source_path, &destination_path)?;
        } else if file_type.is_file() {
            fs::copy(&source_path, &destination_path)
                .map_err(|error| AppError::io("copy embedded plugin", &destination_path, error))?;
        } else {
            return Err(AppError::Message(format!(
                "unsupported file in embedded plugin: {}",
                source_path.display()
            )));
        }
    }
    Ok(())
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

fn wait_until_ready(app: &AppHandle, url: &str, log_path: &Path) -> AppResult<()> {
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
            return Err(AppError::Message(format!(
                "DSH exited before becoming ready; see {}",
                log_path.display()
            )));
        }
        if client
            .get(url)
            .send()
            .is_ok_and(|response| response.status().is_success())
        {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(500));
    }
    Err(AppError::Message(format!(
        "DSH did not become ready within 60 seconds; see {}",
        log_path.display()
    )))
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

fn prepend_path(directory: PathBuf) -> AppResult<std::ffi::OsString> {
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

fn set_status(app: &AppHandle, status: DshStatus) {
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
fn hide_console(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000);
}

#[cfg(not(windows))]
fn hide_console(_command: &mut Command) {}

#[cfg(test)]
mod tests {
    #[test]
    fn managed_plugin_spec_is_a_local_file_dependency() {
        assert_eq!(
            super::MANAGED_PLUGIN_SPEC,
            "file:./.managed/@local-dsh/local-dsh"
        );
        assert_eq!(super::MANAGED_HUB_SPEC, "file:./.managed/@dsh-fish/hub");
        assert_eq!(super::HUB_PLUGIN, "@dsh-fish/hub");
    }

    #[test]
    fn desktop_profile_matches_dsh_profile_env() {
        assert_eq!(super::DESKTOP_PROFILE, "local-dsh");
    }
}
