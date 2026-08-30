use std::{
    fs::{self, OpenOptions},
    io::ErrorKind,
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use fs2::FileExt;
use reqwest::blocking::Client;
use serde::{Deserialize, Serialize};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tauri::{AppHandle, Emitter, Manager};

use crate::{
    error::{AppError, AppResult},
    platform::runtime::{RuntimeState, safe_join},
};

use super::{
    catalog::find_model,
    hardware::resolve_hardware,
    state::LocalModelsState,
    store::{installation_valid, model_dir},
    types::ModelDefinition,
};
use crate::platform::dsh::home::dsh_home;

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

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlamaStatus {
    pub state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_alias: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub endpoint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_window: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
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

pub fn llama_status(app: &AppHandle) -> LlamaStatus {
    app.state::<LocalModelsState>()
        .llama_status
        .lock()
        .expect("llama status poisoned")
        .clone()
}

pub fn ensure_llama(app: &AppHandle, model_id: &str) -> AppResult<LlamaStatus> {
    let state = app.state::<LocalModelsState>();
    let _lifecycle = state
        .llama_lifecycle
        .lock()
        .expect("llama lifecycle poisoned");
    initialize_llama_supervisor(app)?;
    match ensure_llama_inner(app, model_id, 0) {
        Ok(status) => Ok(status),
        Err(error) => {
            let model = find_model(model_id).ok();
            publish_llama_failure(app, model.as_ref(), error.to_string());
            Err(error)
        }
    }
}

pub fn shutdown_llama(app: &AppHandle) {
    let state = app.state::<LocalModelsState>();
    let _lifecycle = state
        .llama_lifecycle
        .lock()
        .expect("llama lifecycle poisoned");
    stop_llama_inner(app);
    *state
        .llama_lease_lock
        .lock()
        .expect("llama lease lock state poisoned") = None;
    let status = LlamaStatus::stopped();
    *state.llama_status.lock().expect("llama status poisoned") = status.clone();
    let _ = app.emit("llama-status", &status);
}

fn ensure_llama_inner(
    app: &AppHandle,
    model_id: &str,
    requested_port: u16,
) -> AppResult<LlamaStatus> {
    let catalog = super::catalog::catalog()?;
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
    let state = app.state::<LocalModelsState>();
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

    let runtime = app
        .state::<RuntimeState>()
        .runtime
        .lock()
        .expect("runtime state poisoned")
        .clone()
        .ok_or_else(|| AppError::Message("内置 runtime 尚未就绪".into()))?;
    let api_key = state.llama_api_key.clone();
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
    *app.state::<LocalModelsState>()
        .llama_status
        .lock()
        .expect("llama status poisoned") = failed.clone();
    let _ = app.emit("llama-status", &failed);
}

fn stop_llama_inner(app: &AppHandle) {
    let state = app.state::<LocalModelsState>();
    if let Some(mut child) = state
        .llama_child
        .lock()
        .expect("llama child state poisoned")
        .take()
    {
        let _ = child.kill();
        let _ = child.wait();
    }
    if state
        .llama_lease_lock
        .lock()
        .expect("llama lease lock state poisoned")
        .is_some()
    {
        remove_llama_lease(app);
    }
}

fn initialize_llama_supervisor(app: &AppHandle) -> AppResult<()> {
    let state = app.state::<LocalModelsState>();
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
                return Err(AppError::LlamaOwnerConflict);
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
