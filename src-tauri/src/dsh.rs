use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    net::TcpListener,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, atomic::AtomicBool},
    thread,
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::{
    error::{AppError, AppResult},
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
    pub downloads: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub llama_status: Mutex<crate::models::LlamaStatus>,
}

impl Default for HostState {
    fn default() -> Self {
        Self {
            status: Mutex::new(DshStatus::new("installing", None)),
            runtime: Mutex::new(None),
            dsh_child: Mutex::new(None),
            llama_child: Mutex::new(None),
            downloads: Mutex::new(HashMap::new()),
            llama_status: Mutex::new(crate::models::LlamaStatus::stopped()),
        }
    }
}

pub fn start_in_background(app: AppHandle) {
    thread::spawn(move || {
        if let Err(error) = start(&app) {
            set_status(&app, DshStatus::new("failed", Some(error.to_string())));
        }
    });
}

pub fn start(app: &AppHandle) -> AppResult<()> {
    set_status(app, DshStatus::new("installing", None));
    stop_dsh(app);
    let app_data = app
        .path()
        .app_local_data_dir()
        .map_err(|error| AppError::Message(format!("resolve app local data directory: {error}")))?;
    let runtime = crate::runtime::install(&app_data)?;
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
    command
        .arg(&dsh)
        .arg("web")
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
    hide_console(&mut command);
    let child = command
        .spawn()
        .map_err(|error| AppError::io("start DSH", &node, error))?;

    let state = app.state::<HostState>();
    *state.runtime.lock().expect("runtime state poisoned") = Some(runtime);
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
    stop_dsh(app);
    let state = app.state::<HostState>();
    if let Some(mut child) = state
        .llama_child
        .lock()
        .expect("llama child state poisoned")
        .take()
    {
        let _ = child.kill();
        let _ = child.wait();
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
